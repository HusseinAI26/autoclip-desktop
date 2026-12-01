"""Plan 2: facecam box detection, exact camera/gameplay splits, and layout memory."""
import shutil
import subprocess

import pytest

from backend.services.studio import clip_layout, facecam_detect
from backend.services.studio.models import Draft, GenerationOptions

np = pytest.importorskip('numpy')


def _frames(count=12, size=(360, 640), box=(0, 153, 130, 234), seed=3):
    """Synthetic stream: a calm textured camera (fixed) over random moving gameplay."""
    rng = np.random.default_rng(seed)
    h, w = size
    left, top, right, bottom = box
    room = (rng.integers(0, 4, size=(bottom - top, right - left)) * 40 + 40).astype(np.uint8)
    room[:(bottom - top) // 2, 4::9] = 230  # static room lines inside the camera, partly hidden by the streamer
    frames = []
    for _ in range(count):
        # Moving gameplay: blocks whose grid shifts every frame, so no edge stays put.
        game = rng.integers(0, 256, size=(h // 16 + 2, w // 16 + 2), dtype=np.uint8)
        dy, dx = rng.integers(0, 16, size=2)
        game = np.kron(game, np.ones((16, 16), dtype=np.uint8))[dy:dy + h, dx:dx + w].copy()
        game[top:bottom, left:right] = room
        frames.append(game)
    return frames


@pytest.mark.parametrize('box', [(0, 153, 130, 234), (470, 20, 620, 120), (240, 250, 400, 352)])
def test_box_found_from_fixed_borders(box):
    gx, gy, _ = facecam_detect.persistence(_frames(box=box))
    left, top, right, bottom = box
    face = (left + (right - left) * .4, top + (bottom - top) * .3, 18, 24)
    found = facecam_detect.box_from_edges(gx, gy, face)
    assert found is not None
    assert all(abs(a - b) <= 2 for a, b in zip(found, box)), found


def test_no_box_without_borders():
    frames = [np.full((360, 640), 90, np.uint8) for _ in range(8)]
    gx, gy, _ = facecam_detect.persistence(frames)
    assert facecam_detect.box_from_edges(gx, gy, (300, 150, 18, 24)) is None


def test_repeated_face_needs_one_place():
    faces = [[(100, 170, 18, 24)], [(101, 171, 18, 24)], [(99, 169, 19, 25)], [(400, 50, 30, 40)]]
    assert facecam_detect.repeated_face(faces, 640, 360)[:2] == (100, 170)
    assert facecam_detect.repeated_face([[(10, 10, 20, 20)], [(300, 200, 20, 20)], [(500, 30, 20, 20)]], 640, 360) is None


@pytest.mark.parametrize('share,camera_h', [(.5, 960), (.4, 768), (.3, 576)])
def test_split_heights_are_exact(share, camera_h):
    assert clip_layout.split_heights(1920, share) == (camera_h, 1920 - camera_h)


def test_cover_rect_fills_output_shape():
    camera = (0, .426, .203, .222)
    x, y, w, h = clip_layout.cover_rect(camera, (1920, 1080), (1080, 960))
    assert w * 1920 / (h * 1080) == pytest.approx(1080 / 960)
    assert camera[0] <= x and x + w <= camera[0] + camera[2] + 1e-9
    assert camera[1] <= y and y + h <= camera[1] + camera[3] + 1e-9


@pytest.mark.parametrize('share', [.5, .4, .3])
def test_gameplay_window_leaves_camera_out(share):
    camera = (0, .426, .203, .222)
    game_h = 1920 - clip_layout.split_heights(1920, share)[0]
    game = clip_layout.gameplay_rect(camera, (1920, 1080), (1080, game_h))
    assert game[0] >= camera[0] + camera[2] - 1e-9  # starts right of the camera
    assert game[0] + game[2] <= 1 + 1e-9
    assert game[2] * 1920 / (game[3] * 1080) == pytest.approx(1080 / game_h)


def _draft(share, region=(0, .426, .203, .222), gameplay=None, clip_type='stream'):
    return Draft.model_validate({
        'id': 'd1', 'title': 'x', 'aspect': 'portrait', 'layout': 'blur',
        'scenes': [{'id': 's1', 'start': 0, 'end': 1}],
        'clip_layout': f'{clip_type}_facecam', 'facecam_region': region,
        'generation_options': GenerationOptions(clip_type=clip_type, stream_camera_share=share,
                                                stream_gameplay_region=gameplay).model_dump(),
    })


def _tool(*args):
    return subprocess.run(args, check=True, capture_output=True).stdout


@pytest.fixture
def stream_source(tmp_path):
    if not shutil.which('ffmpeg'):
        pytest.skip('FFmpeg required')
    video = tmp_path / 'stream.mp4'
    # Blue gameplay, a red camera at the left edge (the real sample's position), a green marker far right.
    _tool('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=1920x1080:r=30:d=1',
          '-vf', 'drawbox=x=0:y=460:w=390:h=240:c=red:t=fill,drawbox=x=1700:y=500:w=60:h=60:c=green:t=fill',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', str(video))
    return video


def _render(video, draft):
    graph = clip_layout.picture_filter(draft, 1080, 1920, (1920, 1080))
    return np.frombuffer(_tool('ffmpeg', '-v', 'error', '-i', str(video), '-filter_complex', graph, '-map', '[base]',
                               '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'), np.uint8).reshape(1920, 1080, 3)


@pytest.mark.real_media_probe
@pytest.mark.parametrize('share', [.5, .4, .3])
def test_split_render_has_no_bars_and_no_second_camera(stream_source, share):
    frame = _render(stream_source, _draft(share))
    camera_h = clip_layout.split_heights(1920, share)[0]
    top, bottom = frame[:camera_h].astype(int), frame[camera_h:].astype(int)
    red = (top[..., 0] > 150) & (top[..., 2] < 100)
    assert red[4:-4, 4:-4].mean() > .97  # the camera fills its whole part: no bars, no padding
    assert not ((bottom[..., 0] > 150) & (bottom[..., 2] < 100)).any()  # original camera is gone
    assert (frame.max(axis=2) < 25).mean() < .001  # no black bars anywhere


@pytest.mark.real_media_probe
def test_manual_gameplay_box_is_used(stream_source):
    frame = _render(stream_source, _draft(.5, gameplay=(.8, .3, .2, .5)))
    bottom = frame[960:].astype(int)
    assert ((bottom[..., 1] > 100) & (bottom[..., 0] < 100)).mean() > .02  # the green marker is in view


def test_layout_memory_round_trip(tmp_path, monkeypatch):
    monkeypatch.setenv('AUTOCLIP_DATA_DIR', str(tmp_path))
    key = facecam_detect.source_key(filename='Speed GTA 2026-12-03 part 2.mp4')
    assert key == facecam_detect.source_key(filename='speed_gta_2026-12-04_part_7.mkv') == 'file:speed gta part'
    assert facecam_detect.source_key(channel='UCabc', filename='x.mp4') == 'channel:ucabc'
    assert facecam_detect.remembered(key) is None
    facecam_detect.remember(key, {'camera': (0, .42, .2, .23), 'gameplay': None, 'share': .4, 'clip_type': 'stream'})
    saved = facecam_detect.remembered(key)
    assert saved['camera'] == [0, .42, .2, .23] and saved['share'] == .4
    with pytest.raises(ValueError):
        facecam_detect.remember(key, {'camera': (.9, 0, .3, .2), 'share': .5})


def test_layout_api(tmp_path, monkeypatch):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from backend.api.v1 import studio
    monkeypatch.setenv('AUTOCLIP_DATA_DIR', str(tmp_path))
    app = FastAPI()
    app.include_router(studio.router, prefix='/studio')
    client = TestClient(app)
    saved = client.put('/studio/layout-memory', json={'key': 'channel:x', 'camera': [0, .4, .2, .2], 'share': .3})
    assert saved.status_code == 200, saved.text
    assert client.get('/studio/layout-memory', params={'key': 'channel:x'}).json()['layout']['share'] == .3
    missing = client.post('/studio/layout-detect', json={'token': 'a' * 32, 'duration': 10})
    assert missing.status_code == 404
