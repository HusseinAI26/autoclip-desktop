"""Source previews use real media probes but never call a model or start production."""
import io
import subprocess
import pytest
from backend.services.studio import source_preview
from backend.tests.test_studio import root, source, client  # noqa: F401


@pytest.mark.parametrize('url', [
    'https://youtu.be/example', 'https://www.youtube.com/watch?v=example',
    'https://www.twitch.tv/videos/123', 'https://clips.twitch.tv/example',
    'https://kick.com/channel/videos/example', 'https://www.bilibili.com/video/example',
])
def test_source_platforms(url):
    assert source_preview.supported_url(url)


@pytest.mark.parametrize('url', [
    'http://youtube.com/a', 'https://youtube.com.evil.invalid/a',
    'https://user:password@kick.com/a', 'https://localhost/a',
    'https://twitch.tv:123/a', 'https://kick.com:bad/a', 'not a link',
])
def test_source_platform_validation(url):
    assert not source_preview.supported_url(url)


def test_real_local_preview_and_cleanup(source, monkeypatch):
    paths = []
    probe = source_preview._probe
    def observe(path):
        paths.append(path)
        return probe(path)
    monkeypatch.setattr(source_preview, '_probe', observe)
    before = source.read_bytes()
    stream = io.BytesIO(before)
    result = source_preview.inspect_upload(stream, 'Example.mp4')
    assert result['title'] == 'Example'
    assert result['duration'] == pytest.approx(3, abs=.1)
    assert result['thumbnail'].startswith('data:image/jpeg;base64,')
    assert result['width'] == 320 and result['height'] == 180
    assert not paths[0].parent.exists()
    assert stream.tell() == 0 and source.read_bytes() == before


def test_unreadable_preview_cleans_up(monkeypatch):
    paths = []
    monkeypatch.setattr(source_preview, '_probe', lambda path: paths.append(path) or {})
    with pytest.raises(ValueError, match='Cannot read'):
        source_preview.inspect_upload(io.BytesIO(b'invalid'), 'invalid.mp4')
    assert not paths[0].parent.exists()


def test_thumbnail_failure_keeps_real_metadata(source, monkeypatch):
    monkeypatch.setattr(source_preview, '_probe', lambda _: {'width': 320, 'height': 180, 'duration': 3})
    def fail(*args, **kwargs):
        raise subprocess.TimeoutExpired('ffmpeg', 20)
    monkeypatch.setattr(source_preview.subprocess, 'check_output', fail)
    with source.open('rb') as stream:
        assert source_preview.inspect_upload(stream, 'source.mkv')['thumbnail'] is None


def test_file_preview_http_creates_no_project(client, source, monkeypatch):
    from backend.services.studio import jobs
    monkeypatch.setattr(jobs.executor, 'submit', lambda *a, **kw: pytest.fail('No production during preview'))
    response = client.post('/studio/inspect-file', files={'video': ('sample.mp4', source.read_bytes(), 'video/mp4')})
    assert response.status_code == 200, response.text
    assert response.json()['duration'] == pytest.approx(3, abs=.1)
    from backend.core.database import SessionLocal
    from backend.models.project import Project
    with SessionLocal() as db:
        assert db.query(Project).count() == 1  # Only p1 from the existing fixture.


def test_invalid_file_preview_http(client):
    response = client.post('/studio/inspect-file', files={'video': ('broken.mp4', b'invalid', 'video/mp4')})
    assert response.status_code == 422


def test_mkv_preview_uses_actual_video_stream(source):
    mkv = source.with_suffix('.mkv')
    subprocess.run([source_preview.get_ffmpeg_path(), '-v', 'error', '-i', str(source), '-c', 'copy', str(mkv)], check=True)
    with mkv.open('rb') as stream:
        result = source_preview.inspect_upload(stream, mkv.name)
    assert result['duration'] == pytest.approx(3, abs=.1)
    assert result['thumbnail'].startswith('data:image/jpeg;base64,')


@pytest.mark.parametrize('url', ['https://twitch.tv/videos/123', 'https://kick.com/channel/videos/test'])
def test_new_platform_inspect_http(client, monkeypatch, url):
    from backend.services.studio import jobs
    monkeypatch.setattr(jobs, 'inspect_url', lambda *_: {'title': 'Recorded video', 'duration': 900})
    response = client.post('/studio/inspect-url', json={'url': url})
    assert response.status_code == 200, response.text
    assert response.json()['title'] == 'Recorded video'


@pytest.mark.parametrize('url', ['https://twitch.tv/videos/123', 'https://kick.com/channel/videos/test'])
def test_new_platform_import_http(client, monkeypatch, url):
    from backend.services.studio import jobs
    monkeypatch.setattr(jobs.executor, 'submit', lambda *a, **kw: None)
    response = client.post('/studio/import', data={'url': url, 'browser': 'chrome'})
    assert response.status_code == 200, response.text
    from backend.core.database import SessionLocal
    from backend.models.project import Project
    with SessionLocal() as db:
        project = db.get(Project, response.json()['project_id'])
        assert project.project_metadata['source_url'] == url
        assert project.processing_config['creative_browser'] == 'chrome'
