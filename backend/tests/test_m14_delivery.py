import json
import subprocess

import pytest

from backend.services.studio import jobs, render, store
from backend.services.studio.models import Draft, Scene
from backend.tests.test_studio import client, root, source  # noqa: F401


@pytest.mark.parametrize('quality,size,fps,audio', [
    ('compact', (320, 180), 25, False), ('high', (180, 320), 60, True),
])
def test_delivery_settings_render_real_streams(root, source, quality, size, fps, audio):
    draft = Draft(id='delivery', title='Delivery', scenes=[Scene(id='a', start=.4, end=1.6)],
                  export_quality=quality, canvas_size=size, output_fps=fps, original_audio=audio, subtitles=False)
    render.render_draft('p1', source, draft, 'm14-delivery', lambda _: None)
    folder = root / 'output/studio'
    result = folder / 'm14-delivery.mp4'
    streams = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_streams', '-of', 'json', str(result)]))['streams']
    video = streams[0]
    assert (video['width'], video['height']) == size
    assert video['avg_frame_rate'] == f'{fps}/1'
    assert video['codec_name'] == 'h264'
    assert abs(float(video['duration']) - 1.2) <= 1/fps
    assert [stream['codec_name'] for stream in streams[1:]] == (['aac'] if audio else [])
    assert not list(folder.glob('*.part.mp4'))


def test_active_standalone_export_cancels_without_stopping_other_jobs(client, source, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    import sys

    from backend.core import project_cancellation

    ready = Event()

    def slow_render(*args, **kwargs):
        ready.set()
        project_cancellation.run([sys.executable, '-c', 'import time; time.sleep(30)'], timeout=20, capture_output=True)

    monkeypatch.setattr(jobs, 'render_draft', slow_render)
    draft = Draft(id='active-test', title='Active export', scenes=[Scene(id='s', start=0, end=1)])
    store.change('p1', lambda data: data['jobs'].extend([
        {'job_id': 'active', 'status': 'queued', 'instance': store.INSTANCE},
        {'job_id': 'other', 'status': 'queued', 'instance': store.INSTANCE},
    ]))
    with ThreadPoolExecutor(max_workers=1) as pool:
        worker = pool.submit(jobs._render, 'p1', draft, 'active')
        assert ready.wait(5)
        response = client.post('/studio/p1/exports/active/cancel')
        assert response.status_code == 204
        worker.result(timeout=12)
    states = {job['job_id']: job['status'] for job in store.read('p1')['jobs']}
    assert states == {'active': 'cancelled', 'other': 'queued'}
    assert client.get('/studio/p1/exports/active/video').status_code == 409
    assert not project_cancellation.is_stopped('p1')


def test_export_commit_rejects_late_cancel(tmp_path):
    from backend.core import project_cancellation

    ready, final = tmp_path / 'ready.mp4', tmp_path / 'final.mp4'
    ready.write_bytes(b'complete')
    ticket = project_cancellation.ExportCancellation()
    with project_cancellation.bind_export(ticket):
        project_cancellation.publish_export(ready, final)
    assert not ticket.request()
    assert final.read_bytes() == b'complete'


def test_variable_frame_rate_and_short_last_part_render(root):
    source = root / 'vfr.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2.4',
                    '-vf', r'select=lt(t\,1)+not(mod(n\,3))', '-fps_mode', 'vfr', '-pix_fmt', 'yuv420p',
                    '-c:v', 'libx264', '-y', str(source)], check=True)
    draft = Draft(id='parts', title='Last part', scenes=[Scene(id='last', start=1.65, end=1.9)],
                  output_fps=30, original_audio=False, subtitles=False)
    result = render.render_draft('p1', source, draft, 'vfr-last', lambda _: None)
    path = root / 'output/studio/vfr-last.mp4'
    frames = int(subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v',
                 '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', str(path)]).strip())
    assert 7 <= frames <= 9 and abs(result['duration'] - .25) <= 1 / 30
