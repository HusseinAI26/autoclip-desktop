"""1.7.0 QA: an export after an app update must not reuse a file made by the older renderer."""
import backend
from backend.services.studio import jobs


class _Draft:
    def model_dump(self, mode='json'):
        return {'id': 'd1', 'title': 'Clip', 'clip_layout': 'commentary_cam'}


def test_render_signature_changes_with_the_app_version(tmp_path, monkeypatch):
    video = tmp_path / 'input.mp4'
    video.write_bytes(b'x' * 10)
    monkeypatch.setattr(jobs, 'source', lambda project_id: video)
    first = jobs._render_signature('p', _Draft(), {'width': 1080})
    assert first and first == jobs._render_signature('p', _Draft(), {'width': 1080})
    monkeypatch.setattr(backend, '__version__', '0.0.1-old')
    assert jobs._render_signature('p', _Draft(), {'width': 1080}) != first
