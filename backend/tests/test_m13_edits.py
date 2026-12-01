import asyncio
import subprocess

import pytest

from backend.services.studio import intelligence, render, store
from backend.services.studio.models import Draft, Scene
from backend.tests.test_studio import client, root, source  # noqa: F401


def make_draft():
    return Draft(id='edit', title='Original', hook='Original hook',
                 scenes=[Scene(id='cut', start=0, end=2)], subtitles=False, original_audio=True)


def test_ai_preview_requires_apply_and_exports_visible_edit(client, root, source, monkeypatch):
    original = Draft.model_validate(store.save_draft('p1', make_draft(), create=True))
    monkeypatch.setattr(intelligence, 'text_json', lambda *_: {'title': 'New title', 'hook': 'NEW', 'original_audio': False})
    response = client.post('/studio/p1/edit-plan', json={'draft': original.model_dump(), 'instruction': 'Change the hook to NEW and mute.'})
    assert response.status_code == 200
    candidate = Draft.model_validate(response.json())
    assert candidate.hook == 'NEW' and candidate.scenes == original.scenes
    assert store.read('p1')['drafts'][0]['hook'] == 'Original hook'
    saved = Draft.model_validate(store.save_draft('p1', candidate))
    render.render_draft('p1', source, saved, 'ai-apply', lambda *_: None)
    path = root / 'output/studio/ai-apply.mp4'
    streams = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type',
                                       '-of', 'csv=p=0', str(path)], text=True)
    assert streams.strip() == 'video'
    reverted = store.save_draft('p1', original.model_copy(update={'revision': saved.revision}))
    assert reverted['hook'] == 'Original hook' and reverted['original_audio'] is True


@pytest.mark.parametrize('result', [{'scenes': []}, {'subtitles': 'true'}, {'title': ''}, {}])
def test_invalid_provider_edits_leave_draft_untouched(client, monkeypatch, result):
    draft = Draft.model_validate(store.save_draft('p1', make_draft(), create=True))
    monkeypatch.setattr(intelligence, 'text_json', lambda *_: result)
    reply = client.post('/studio/p1/edit-plan', json={'draft': draft.model_dump(), 'instruction': 'Change the edit.'})
    assert reply.status_code == 502
    assert store.read('p1')['drafts'][0]['revision'] == draft.revision


def test_provider_failure_and_timeout_do_not_save(client, monkeypatch):
    draft = Draft.model_validate(store.save_draft('p1', make_draft(), create=True))
    body = {'draft': draft.model_dump(), 'instruction': 'Mute audio.'}

    def failed(*_):
        raise RuntimeError('mocked provider failure')

    monkeypatch.setattr(intelligence, 'text_json', failed)
    assert client.post('/studio/p1/edit-plan', json=body).status_code == 502

    def timeout(*_):
        raise TimeoutError

    monkeypatch.setattr(intelligence, 'text_json', timeout)
    assert client.post('/studio/p1/edit-plan', json=body).status_code == 504
    assert store.read('p1')['drafts'][0]['revision'] == draft.revision


def test_one_click_applies_real_scene_ranges_and_keeps_silence_opt_in(client, monkeypatch):
    draft = Draft.model_validate(store.save_draft('p1', make_draft(), create=True))
    monkeypatch.setattr('backend.services.studio.boundaries.audio_silences', lambda _: lambda *_: [(.4, 1.3)])
    reply = client.post('/studio/p1/one-click-edit', json={'draft': draft.model_dump(),
                        'edit': {'subtitles': True, 'title_visible': False, 'cut_silence': True}})
    assert reply.status_code == 200, reply.text
    candidate = Draft.model_validate(reply.json())
    assert len(candidate.scenes) == 2 and candidate.scenes[0].end < candidate.scenes[1].start
    assert candidate.subtitles and not candidate.title_visible
    assert store.read('p1')['drafts'][0]['revision'] == draft.revision


def test_one_click_detects_real_silence_without_writing_source(root):
    from backend.services.studio.edit_plans import EditPlan, apply_plan

    media = root / 'quiet-middle.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=s=320x180:r=30:d=2',
                    '-f', 'lavfi', '-i', 'sine=f=440:d=2', '-af', "volume=0:enable='between(t,0.5,1.4)'",
                    '-shortest', '-y', str(media)], check=True)
    before = media.read_bytes()
    draft = make_draft()
    candidate = apply_plan(draft, EditPlan(cut_silence=True), media)
    assert len(candidate.scenes) == 2
    assert .50 < candidate.scenes[0].end < .75 and 1.20 < candidate.scenes[1].start < 1.4
    assert len(draft.scenes) == 1 and media.read_bytes() == before
