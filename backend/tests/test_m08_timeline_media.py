import subprocess

from backend.services.studio import store
from backend.tests.test_studio import client, root, source  # noqa: F401


def test_timeline_previews_and_completed_export_audio(client, source, tmp_path):
    assert client.get('/studio/p1/timeline-preview/frame?start=0.5').content.startswith(b'\x89PNG')
    wave = client.get('/studio/p1/timeline-preview/waveform?start=0.2&duration=0.8')
    assert wave.status_code == 200, wave.text[:250]
    assert wave.content.startswith(b'\x89PNG')
    assert client.get('/studio/p1/timeline-preview/waveform?start=0&duration=1801').status_code == 422

    job_id = 'timeline_audio_test'
    folder = store.directory('p1') / 'output' / 'studio'
    folder.mkdir(parents=True, exist_ok=True)
    video = folder / f'{job_id}.mp4'
    video.write_bytes(source.read_bytes())
    assert client.get(f'/studio/p1/exports/{job_id}/audio').status_code == 404
    store.change('p1', lambda data: data['jobs'].append({
        'job_id': job_id, 'status': 'completed', 'draft_id': 'd', 'revision': 1,
        'title': 'Audio check', 'percent': 100, 'created_at': store.now(), 'instance': store.INSTANCE,
    }))
    audio = client.get(f'/studio/p1/exports/{job_id}/audio')
    assert audio.status_code == 200, audio.text[:250]
    assert f'{job_id}.m4a' in audio.headers['content-disposition']
    path = tmp_path / 'downloaded.m4a'
    path.write_bytes(audio.content)
    kinds = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type',
                                     '-of', 'csv=p=0', str(path)], text=True).strip()
    assert kinds == 'audio'
    assert video.read_bytes() == source.read_bytes()


def test_freeze_holds_last_frame_and_adds_silence(root, source):
    import array
    from backend.services.studio import render
    from backend.services.studio.models import Draft, Scene

    scene = Scene(id='a', start=0.2, end=0.8, freeze_frames=15)
    draft = Draft(id='frozen', title='Freeze proof', subtitles=False, original_audio=True, scenes=[scene])
    render.render_draft('p1', source, draft, 'm08-freeze', lambda _: None)
    path = root / 'output' / 'studio' / 'm08-freeze.mp4'
    def decode(at, kind):
        args = ['-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24'] if kind == 'video' \
            else ['-vn', '-t', '0.1', '-f', 's16le']
        return subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(path), *args, '-'])
    early, late = decode(.7, 'video'), decode(1.0, 'video')
    assert early and len(early) == len(late)
    assert sum(abs(a - b) for a, b in zip(early, late)) / len(early) < 2
    sound = array.array('h', decode(.9, 'audio'))
    assert sound and max(map(abs, sound)) < 120
    duration = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                        '-show_entries', 'stream=duration', '-of', 'csv=p=0', str(path)], text=True)
    assert abs(float(duration) - 1.1) <= 1 / 30


def test_three_edits_retime_output_and_keep_non_ripple_gap(root, source):
    import array
    import json
    from backend.services.studio import render
    from backend.services.studio.models import Draft, Scene

    original = Draft(id='timed', title='Timeline acceptance', subtitles=False, original_audio=True,
                     scenes=[Scene(id='first', start=0.2, end=1.2), Scene(id='last', start=1.2, end=2.2)])
    render.render_draft('p1', source, original, 'm08-before', lambda _: None)
    trimmed = original.scenes[0].model_copy(update={'end': .8, 'gap_after_frames': 12})
    sped = original.scenes[1].model_copy(update={'speed': 2})
    after = original.model_copy(update={'scenes': [sped, trimmed]})
    render.render_draft('p1', source, after, 'm08-after', lambda _: None)
    folder = root / 'output' / 'studio'
    for name, expected in [('m08-before', 2), ('m08-after', 1.5)]:
        path = folder / f'{name}.mp4'
        probe = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries',
                                         'stream=codec_type,duration', '-of', 'json', str(path)])
        assert {s['codec_type'] for s in json.loads(probe)['streams']} == {'audio', 'video'}
        assert all(abs(float(s['duration']) - expected) <= 1 / 30 for s in json.loads(probe)['streams'])
    path = folder / 'm08-after.mp4'
    pcm = array.array('h', subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '1.3',
        '-i', str(path), '-vn', '-t', '0.1', '-f', 's16le', '-']))
    assert pcm and max(map(abs, pcm)) < 120
    frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '1.3', '-i', str(path),
                                    '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    assert frame and max(frame) < 8


def test_caption_window_is_retimed_with_picture(root, source):
    from backend.services.studio import render
    from backend.services.studio.models import Draft, Scene

    scene = Scene(id='a', start=.2, end=1.2, speed=2, gap_before_frames=3)
    bare = Draft(id='captions', title='Caption timing', subtitles=False, scenes=[scene])
    subtitled = bare.model_copy(update={'subtitles': True})
    from backend.services.studio.models import DraftCaption
    subtitled.caption_cues = [DraftCaption(start=.4, end=.6, text='Timing proof')]
    for draft, name in [(bare, 'm08-no-caption'), (subtitled, 'm08-caption')]:
        render.render_draft('p1', source, draft, name, lambda _: None)
    def frame(at, name):
        path = root / 'output' / 'studio' / f'{name}.mp4'
        return subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(path),
                                        '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    def changed(at):
        a, b = frame(at, 'm08-no-caption'), frame(at, 'm08-caption')
        assert a and len(a) == len(b)
        return sum(abs(x - y) > 40 for x, y in zip(a, b))
    # Media starts at .1s. The source caption translates to [.2s, .3s].
    assert changed(.24) > changed(.38) + 50


def test_stream_panels_share_retimed_source_frames(root, source):
    from backend.services.studio import render
    from backend.services.studio.models import Draft, GenerationOptions, Scene

    scene = Scene(id='a', start=0, end=1.2)
    base = Draft(id='stream', title='Stream clock', aspect='portrait', clip_layout='stream_facecam',
                 facecam_region=(.02, .02, .37, .42), subtitles=False, original_audio=False,
                 generation_options=GenerationOptions(clip_type='stream', stream_camera_share=.46,
                                                       stream_gameplay_region=(.4, 0, .6, 1)),
                 scenes=[scene])
    fast = base.model_copy(update={'scenes': [scene.model_copy(update={'speed': 2})]})
    for draft, name in [(base, 'm08-stream-base'), (fast, 'm08-stream-fast')]:
        render.render_draft('p1', source, draft, name, lambda _: None)
    def sample(name, at, crop):
        video = root / 'output' / 'studio' / f'{name}.mp4'
        return subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(video),
                                        '-frames:v', '1', '-vf', crop + ',scale=20:20',
                                        '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    for crop in ['crop=1080:880:0:0', 'crop=1080:1040:0:880']:
        a = sample('m08-stream-base', .4, crop)
        b = sample('m08-stream-fast', .2, crop)
        assert len(a) == len(b) == 1200
        assert sum(abs(x - y) for x, y in zip(a, b)) / len(a) < 6

