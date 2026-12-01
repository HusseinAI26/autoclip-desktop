"""Seven-step choices survive the real API, storage and attempt boundaries."""
import json

import pytest
from pydantic import ValidationError

from backend.tests.test_studio import root, source, client  # noqa: F401
from backend.services.studio import attempts, jobs, store
from backend.services.studio.models import (
    CreateDraft, Draft, GenerationOptions, ImportOptions, Preferences, Scene,
)


def test_generation_options_round_trip_all_choices():
    options = GenerationOptions(
        clip_type='gaming', parts_mode=True, part_duration=300,
        clip_count=50, manual_clips=[{'start': 90000, 'end': 91000}],
        stock_footage=True, cut_silence=True, captions=False, text_hook=False,
        social_banner=True, social_handle='creator', title_style='descriptive',
        caption_mode='word_pop', caption_font='impact', highlight_color='#12ABef',
    )
    assert GenerationOptions.model_validate_json(options.model_dump_json()) == options
    assert ImportOptions().generation_options is None
    assert Draft(id='old', title='Old', scenes=[Scene(id='s', start=0, end=1)]).generation_options is None


@pytest.mark.parametrize('changes', [
    {'part_duration': 0}, {'part_duration': float('inf')}, {'clip_count': -1},
    {'clip_count': True}, {'highlight_color': 'red'}, {'caption_font': '../../file'},
    {'manual_clips': [{'start': 2, 'end': 1}]}, {'version': 2},
])
def test_reject_invalid_generation_options(changes):
    with pytest.raises(ValidationError):
        GenerationOptions(**changes)


def test_manual_clips_increase_count_and_respect_selected_window():
    options = ImportOptions(source_window={'start': 10, 'end': 50}, generation_options={
        'clip_count': 1, 'manual_clips': [{'start': 10, 'end': 20}, {'start': 30, 'end': 50}],
    })
    assert options.generation_options.clip_count == 2
    with pytest.raises(ValidationError):
        ImportOptions(source_window={'start': 10, 'end': 50}, generation_options={
            'manual_clips': [{'start': 0, 'end': 20}],
        })


def test_manual_clip_copy_survives_into_export_variant():
    from backend.services.studio.jobs import _exact_variants, _manual_post_copy
    from backend.services.studio.models import Draft, ManualClip, Scene

    title = 'SPEED AT 90% AFTER 47 HOURS STRAIGHT! 😱 #IShowSpeed #GTA6 #GTA6Gameplay #StreamHighlights #Shorts'
    description = 'Exact description with hashtags #GamingMoments; preserve the full user supplied wording.'
    clip = ManualClip(start=17, end=130, title=title, description=description)
    options = GenerationOptions(manual_clips=[clip])
    assert options.manual_clips[0].model_dump() == {
        'start': 17, 'end': 130, 'title': title, 'description': description,
    }
    scene = Scene(id='scene-1', label=clip.title, start=clip.start, end=clip.end)
    draft = Draft(id='draft-1', title=clip.title, description=clip.description,
                  scenes=[scene], origin='manual').model_dump()
    draft['id'] = 'draft-1'
    derived, variants, skipped = _exact_variants([draft], ['original'], {})
    assert not skipped
    assert derived[0]['scenes'][0]['start'] == 17
    assert derived[0]['scenes'][0]['end'] == 130
    assert variants[0]['post']['title'] == title
    assert variants[0]['post']['description'] == description
    assert _manual_post_copy(clip.title, clip.description, 'original') == variants[0]['post']


def test_media_schemas_accept_long_sources_and_many_scenes():
    assert Preferences(duration=3600).duration == 3600
    assert ImportOptions(duration=1).duration == 1
    scenes = [Scene(id=f's{i}', start=90000 + i, end=90001 + i) for i in range(60)]
    draft = Draft(id='long', title='Long', scenes=scenes,
                  caption_cues=[{'start': 90000, 'end': 90001, 'text': 'Word'}])
    assert len(draft.scenes) == 60
    assert len(CreateDraft(clip_ids=[f'c{i}' for i in range(60)], title='Long').clip_ids) == 60


def test_snapshot_is_immutable_and_survives_storage_and_draft_save(root):
    data = store.read('p1')
    receipt = attempts.open_attempt(data, 'production')
    options = GenerationOptions(clip_type='gaming', cut_silence=True).model_dump()
    plan = {'id': 'plan', 'overrides': {'generation_options': options}}
    attempts.bind_plan(receipt, plan, data)
    snapshot_id = receipt['generation_options_id']
    plan['overrides']['generation_options']['clip_type'] = 'speaker'
    assert data['generation_option_snapshots'][snapshot_id]['generation_options']['clip_type'] == 'gaming'
    rows = [Draft(id='d', title='Saved', scenes=[Scene(id='s', start=0, end=1)]).model_dump()]
    attempts.own_drafts(data, rows)
    data['drafts'] = rows
    store.write('p1', data)
    saved = store.read('p1')
    assert saved['drafts'][0]['generation_options']['cut_silence'] is True
    assert Draft.model_validate(saved['drafts'][0]).generation_options.clip_type == 'gaming'
    assert saved['attempts'][0]['generation_options_id'] == snapshot_id


def test_import_api_persists_choices(client, source, monkeypatch):
    monkeypatch.setattr(jobs.executor, 'submit', lambda *args, **kwargs: None)
    expected = GenerationOptions(clip_type='gaming', clip_count=45).model_dump()
    response = client.post('/studio/import', data={'generation_options': json.dumps(expected)},
                           files={'video': ('source.mp4', source.read_bytes(), 'video/mp4')})
    assert response.status_code == 200, response.text
    project_id = response.json()['project_id']
    from backend.core.database import SessionLocal
    from backend.models.project import Project
    with SessionLocal() as db:
        project = db.get(Project, project_id)
        assert project.processing_config['smart_import']['generation_options'] == expected


def test_import_api_rejects_malformed_options(client, source):
    response = client.post('/studio/import', data={'generation_options': '{broken'},
                           files={'video': ('source.mp4', source.read_bytes(), 'video/mp4')})
    assert response.status_code == 422


def test_confirmation_updates_project_plan_and_frozen_attempt(client, monkeypatch):
    monkeypatch.setattr(jobs.executor, 'submit', lambda *args, **kwargs: None)
    plan = {
        'id': 'plan', 'source_total_duration': 3,
        'preferences': Preferences().model_dump(), 'overrides': ImportOptions().model_dump(),
    }
    data = store.read('p1')
    data.update(plan=plan, analysis={'status': 'awaiting_confirmation'})
    store.write('p1', data)
    options = GenerationOptions(clip_type='gaming', cut_silence=True).model_dump()
    response = client.post('/studio/p1/start', json={
        'plan_id': 'plan', 'goals': ['content'], 'analysis_mode': 'subtitle',
        'generation_options': options,
    })
    assert response.status_code == 200, response.text
    saved = store.read('p1')
    assert saved['plan']['overrides']['generation_options'] == options
    snapshot = saved['generation_option_snapshots'][saved['attempts'][-1]['generation_options_id']]
    assert snapshot['generation_options'] == options
    from backend.core.database import SessionLocal
    from backend.models.project import Project
    with SessionLocal() as db:
        assert db.get(Project, 'p1').processing_config['smart_import']['generation_options'] == options


def test_rejected_confirmation_restores_project_options(client):
    from backend.core.database import SessionLocal
    from backend.models.project import Project
    before = {'smart_import': ImportOptions(generation_options={'clip_type': 'speaker'}).model_dump()}
    with SessionLocal() as db:
        project = db.get(Project, 'p1')
        project.processing_config = before
        db.commit()
    response = client.post('/studio/p1/start', json={
        'plan_id': 'missing-plan', 'goals': ['content'],
        'generation_options': {'clip_type': 'gaming'},
    })
    assert response.status_code == 409
    with SessionLocal() as db:
        assert db.get(Project, 'p1').processing_config == before


def test_local_quality_and_visual_routes_have_no_duration_quota():
    from backend.pipeline.quality import profile_for, select_clips
    from backend.pipeline.media_precheck import too_short
    from backend.services.studio.planning import resolve_route
    from backend.services.studio.intelligence import select_highlights, validate_scenes
    profile = profile_for(8)
    assert not too_short(8)
    chosen, _ = select_clips([{'id': str(i), 'final_score': 90} for i in range(60)], 70, profile)
    assert len(chosen) == 60
    assert resolve_route('visual', 'highlight', 100000) == 'visual'
    scenes = [{'id': f's{i}', 'start': i * 300, 'end': (i + 1) * 300} for i in range(20)]
    selected, _ = select_highlights(scenes, 100000)
    validate_scenes(selected, 100000)
    assert len(selected) == 20


def test_default_local_job_budget_is_unlimited(monkeypatch):
    from backend.core.job_budget import bound_clip_job, clip_job_active, ensure_clip_job_budget
    monkeypatch.delenv('AUTOCLIP_CLIP_JOB_BUDGET_SEC', raising=False)
    with bound_clip_job():
        assert not clip_job_active()
        ensure_clip_job_budget()



def test_parts_import_bypasses_model_setup_and_subtitle_gate(client, source, monkeypatch):
    from backend.api.v1 import studio
    from backend.services.studio import readiness
    def unexpected(*_args, **_kwargs):
        pytest.fail('Parts must accept source media independently of AI readiness')
    monkeypatch.setattr(readiness, 'ensure_analysis_usable', unexpected)
    monkeypatch.setattr(studio, '_stage_for_gate', unexpected)
    requests = []
    monkeypatch.setattr(jobs.executor, 'submit', lambda *args, **kwargs: requests.append(args))
    response = client.post('/studio/import',
                           data={'auto_start': 'true', 'generation_options': '{"parts_mode":true,"part_duration":17}'},
                           files={'video': ('source.mp4', source.read_bytes(), 'video/mp4')})
    assert response.status_code == 200, response.text
    assert len(requests) == 1
    assert requests[0][2].generation_options.part_duration == 17
