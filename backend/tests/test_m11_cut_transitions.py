import subprocess

import pytest

from backend.services.studio import render
from backend.services.studio.models import Draft, Scene
from backend.tests.test_studio import root, source  # noqa: F401


@pytest.mark.parametrize('style', ['black', 'white', 'flash'])
def test_transition_preserves_cut_and_original_audio(root, source, style):
    scenes = [Scene(id='a', start=0, end=1), Scene(id='b', start=1, end=2, cut_transition_duration=.6, cut_transition=style)]
    draft = Draft(id='transition', title='Transition', scenes=scenes, subtitles=False)
    render.render_draft('p1', source, draft, 'm11-transition', lambda _: None)
    path = root / 'output' / 'studio' / 'm11-transition.mp4'

    def luminance(at):
        frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(path),
                                         '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24',
                                         '-f', 'rawvideo', '-'])
        return sum(frame) / 3

    assert luminance(.55) > 60
    if style == 'black':
        assert luminance(.9) < 65
        assert luminance(1) < 15
    else:
        assert luminance(1) > 235
    assert luminance(1.45) > 60
    streams = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,duration',
                                       '-of', 'csv=p=0', str(path)], text=True)
    assert 'video,2.000000' in streams and 'audio,2.000000' in streams


@pytest.mark.parametrize('style', ['wipe_left', 'wipe_up'])
def test_wipe_overlaps_neighboring_picture_without_shifting_audio(root, style):
    source = root / 'wipe-source.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=1',
                    '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=1',
                    '-f', 'lavfi', '-i', 'sine=440:d=2', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]',
                    '-map', '[v]', '-map', '2:a', '-pix_fmt', 'yuv420p', '-y', str(source)], check=True)
    scenes = [Scene(id='a', start=0, end=1), Scene(id='b', start=1, end=2,
                                                 cut_transition_duration=.6, cut_transition=style)]
    draft = Draft(id='wipe', title='Wipe', scenes=scenes, subtitles=False)
    render.render_draft('p1', source, draft, 'm11-wipe', lambda _: None)
    path = root / 'output' / 'studio' / 'm11-wipe.mp4'
    rgb = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '1', '-i', str(path), '-frames:v', '1',
                                   '-vf', 'scale=8:8', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
    assert sum(value > 200 for value in rgb[::3]) >= 20
    assert sum(value > 200 for value in rgb[2::3]) >= 20
    left_or_top, right_or_bottom = (24, 31) if style == 'wipe_left' else (3, 59)
    assert rgb[left_or_top * 3] > 200
    assert rgb[right_or_bottom * 3 + 2] > 200

    streams = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,duration',
                                       '-of', 'csv=p=0', str(path)], text=True)
    assert 'video,2.000000' in streams and 'audio,2.000000' in streams
