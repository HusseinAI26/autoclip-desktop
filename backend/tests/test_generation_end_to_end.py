"""Real local upload-to-MP4 workflow with isolated state."""
import json
import os
import subprocess

import pytest

from backend.services.studio import jobs
from backend.tests.test_studio import client, root, source  # noqa: F401


@pytest.mark.real_media_probe
def test_live_link_exports_mp4(client, monkeypatch, tmp_path):
    url = os.getenv('AUTOCLIP_TASK7_LIVE_URL')
    if not url:
        pytest.skip('Set AUTOCLIP_TASK7_LIVE_URL to run the live acceptance test')

    class Immediate:
        def submit(self, function, *args, **kwargs):
            kwargs.pop('_io_receipt', None)
            return function(*args, **kwargs)

    monkeypatch.setattr(jobs, 'executor', Immediate())
    monkeypatch.setattr(jobs, 'render_executor', Immediate())
    preview = client.post('/studio/inspect-url', json={'url': url})
    assert preview.status_code == 200, preview.text
    assert preview.json()['duration'] >= 3
    options = {'parts_mode': True, 'part_duration': 3, 'captions': False}
    response = client.post('/studio/import', data={
        'url': url, 'name': 'Task 7 live URL acceptance', 'auto_start': 'true',
        'platforms': 'original', 'source_window_start': '0', 'source_window_end': '3',
        'generation_options': json.dumps(options),
    })
    assert response.status_code == 200, response.text
    pid = response.json()['project_id']
    state = client.get(f'/studio/{pid}').json()
    completed = [job for job in state['jobs'] if job['status'] == 'completed']
    assert len(completed) == 1, (state.get('analysis'), state['jobs'])
    job_id = completed[0]['job_id']
    result = client.get(f'/studio/{pid}/exports/{job_id}/video')
    assert result.status_code == 200
    path = tmp_path / 'live-output.mp4'
    path.write_bytes(result.content)
    probe = subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-of', 'json', str(path)],
                           capture_output=True, text=True, check=True)
    streams = {stream['codec_type']: stream for stream in json.loads(probe.stdout)['streams']}
    for kind in ('video', 'audio'):
        assert float(streams[kind]['duration']) == pytest.approx(3, abs=1 / 30)


@pytest.mark.real_media_probe
def test_stream_upload_recovers_and_exports_synchronized_parts(client, root, source, monkeypatch, tmp_path):
    class Immediate:
        def submit(self, function, *args, **kwargs):
            kwargs.pop('_io_receipt', None)
            return function(*args, **kwargs)

    monkeypatch.setattr(jobs, 'executor', Immediate())
    monkeypatch.setattr(jobs, 'render_executor', Immediate())
    broken = client.post('/studio/inspect-file', files={'video': ('broken.mp4', b'invalid', 'video/mp4')})
    assert broken.status_code == 422
    media = source.read_bytes()
    assert client.post('/studio/inspect-file', files={'video': ('sample.mp4', media, 'video/mp4')}).status_code == 200
    options = {
        'clip_type': 'stream', 'stream_camera_region': [.75, .02, .24, .29],
        'stream_camera_share': .46, 'stream_gameplay_region': [.05, .05, .65, .9], 'parts_mode': True, 'part_duration': 1, 'part_boundaries': [.9, 2.5],
        'processing_configured': True, 'caption_style_configured': True, 'caption_font': 'figtree',
        'text_hook': False, 'caption_position': [.5, .61],
    }
    response = client.post('/studio/import', data={
        'auto_start': 'true', 'platforms': 'original', 'name': 'Task 7 local upload',
        'source_window_start': '.5', 'source_window_end': '2.7',
        'generation_options': json.dumps(options),
    }, files={
        'video': ('sample.mp4', media, 'video/mp4'),
        'subtitle': ('input.srt', b'1\n00:00:00,750 --> 00:00:01,250\nFIRST LINE\n', 'application/x-subrip'),
    })
    assert response.status_code == 200, response.text
    pid = response.json()['project_id']
    state = client.get(f'/studio/{pid}').json()
    completed = [job for job in state['jobs'] if job['status'] == 'completed']
    assert len(completed) == 3, [(job['status'], job.get('error')) for job in state['jobs']]
    starts = []
    for job in completed:
        draft = next(item for item in state['drafts'] if item['id'] == job['draft_id'])
        assert draft['generation_options']['caption_font'] == 'figtree'
        assert draft['clip_layout'] == 'stream_facecam'
        assert draft['generation_options']['stream_gameplay_region'] == [.05, .05, .65, .9]
        start, end = draft['scenes'][0]['start'], draft['scenes'][0]['end']
        starts.append((start, end))
        download = client.get(f"/studio/{pid}/exports/{job['job_id']}/video")
        assert download.status_code == 200
        file = tmp_path / f"{job['job_id']}.mp4"
        file.write_bytes(download.content)
        probe = subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-of', 'json', str(file)],
                               capture_output=True, text=True, check=True)
        video, audio = json.loads(probe.stdout)['streams']
        assert (video['width'], video['height']) == (1080, 1920)
        assert [float(video['start_time']), float(audio['start_time'])] == [0, 0]
        assert float(video['duration']) == pytest.approx(end - start, abs=1 / 30)
        assert float(audio['duration']) == pytest.approx(float(video['duration']), abs=1 / 30)
    assert sorted(starts) == [(.5, .9), (.9, 2.5), (2.5, 2.7)]
    assert source.read_bytes() == media
