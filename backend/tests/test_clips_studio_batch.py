"""Clips → Studio → download: clip identity, platform canvases, Shorts limit, batch control,
title burn-in and caption model regressions (QA plan steps 03-10, 13)."""
from types import SimpleNamespace

import pytest

from backend.tests.test_studio import root  # noqa: F401
from backend.services.studio import batch_control, jobs, store
from backend.services.studio.models import Draft, Scene


def manual(draft_id, start, end, title='Same title #Shorts'):
    value = Draft(id=draft_id, title=title, hook=title, scenes=[Scene(id='s-' + draft_id, label=title, start=start, end=end)],
                  origin='manual', aspect='portrait', layout='blur').model_dump()
    value['id'] = draft_id
    return value


# --- 03 / 05: identity ---------------------------------------------------------------

def test_platform_versions_share_one_clip_id_and_equal_titles_stay_apart():
    first, second = manual('a', 560, 720), manual('b', 870, 1035)
    derived, variants, _ = jobs._exact_variants([first, second], ['youtube_shorts', 'youtube_long'], {}, 'p1')
    ids = {(v['clip_id'], v['strategy_id']) for v in variants}
    assert len(ids) == 4
    clips = {v['clip_id'] for v in variants}
    assert len(clips) == 2, 'equal titles on different ranges must stay two clips'
    assert jobs.clip_identity('p1', first) in clips
    # the editable candidate id is the same deterministic identity
    assert jobs.clip_identity('p1', first) == jobs.clip_identity('p1', {**first, 'title': 'other'})


# --- 07: canvas per platform ---------------------------------------------------------

def test_each_platform_version_gets_its_own_canvas():
    derived, variants, _ = jobs._exact_variants([manual('a', 0, 60)], ['youtube_long', 'youtube_shorts', 'tiktok'], {}, 'p1')
    aspect = {v['strategy_id']: next(d for d in derived if d['id'] == v['draft_id'])['aspect'] for v in variants}
    assert aspect == {'youtube_long': 'landscape', 'youtube_shorts': 'portrait', 'tiktok': 'portrait'}
    long_draft = next(d for d in derived if d['aspect'] == 'landscape')
    assert long_draft['layout'] == 'fit'


def test_step_three_layout_keeps_landscape_for_youtube(monkeypatch):
    from backend.services.studio.models import GenerationOptions
    options = GenerationOptions(clip_type='stream', stream_camera_region=[0.0, 0.37, 0.2, 0.24])
    value = {**manual('a', 0, 60), 'aspect': 'landscape', 'layout': 'fit'}
    out = jobs._step_three_layout('p1', value, None, {}, options, {})
    assert out['aspect'] == 'landscape' and out['layout'] == 'fit'
    portrait = jobs._step_three_layout('p1', manual('b', 0, 60), None, {}, options, {})
    assert portrait['aspect'] == 'portrait' and portrait['clip_layout'] == 'stream_facecam'


# --- 07: Shorts limit 179 / 180 / 181 ------------------------------------------------

@pytest.mark.parametrize('seconds,blocked', [(179, False), (180, False), (181, True)])
def test_shorts_limit_boundaries(seconds, blocked):
    _, variants, _ = jobs._exact_variants([manual('a', 100, 100 + seconds)], ['youtube_shorts', 'youtube_long'], {}, 'p1')
    shorts = next(v for v in variants if v['strategy_id'] == 'youtube_shorts')
    youtube = next(v for v in variants if v['strategy_id'] == 'youtube_long')
    assert (shorts.get('needs_range') == 180) is blocked
    assert (shorts['status'] == 'on_demand') is blocked
    assert youtube['status'] == 'queued' and 'needs_range' not in youtube


def test_shorter_vertical_range_keeps_clip_range(root):
    derived, variants, _ = jobs._exact_variants([manual('a', 100, 400)], ['youtube_shorts', 'youtube_long'], {}, 'p1')
    store.write('p1', {'drafts': derived, 'output_variants': variants, 'jobs': [], 'events': [], 'generation': {'status': 'rendering'}})
    shorts = next(v for v in variants if v['strategy_id'] == 'youtube_shorts')
    with pytest.raises(Exception):
        jobs.set_variant_range('p1', shorts['id'], 100, 290)  # 190 s > 180
    with pytest.raises(Exception):
        jobs.set_variant_range('p1', shorts['id'], 50, 200)  # outside the clip
    item = jobs.set_variant_range('p1', shorts['id'], 150, 330)
    assert item['vertical_range'] == [150.0, 330.0] and item['clip_range'] == [100, 400]
    data = store.read('p1')
    drafts = {d['id']: d for d in data['drafts']}
    assert drafts[shorts['draft_id']]['scenes'][0]['start'] == 150
    long_id = next(v['draft_id'] for v in variants if v['strategy_id'] == 'youtube_long')
    assert (drafts[long_id]['scenes'][0]['start'], drafts[long_id]['scenes'][0]['end']) == (100, 400)
    assert jobs.platform_limit_exceeded(drafts[shorts['draft_id']], 'youtube_shorts') is None


# --- 04: batch control ---------------------------------------------------------------

def batch_project(statuses):
    variants, job_rows = [], []
    for index, status in enumerate(statuses):
        job_id = f'{index:032x}'
        variants.append({'id': f'v{index}', 'draft_id': f'd{index}', 'draft_revision': 1, 'strategy_id': 'youtube_long',
                         'status': 'completed' if status == 'completed' else 'queued', 'render_job_id': job_id})
        job_rows.append({'job_id': job_id, 'status': status, 'percent': 40 if status == 'running' else 0,
                         'variant_links': [[f'v{index}', f'd{index}', 1, None, None]], 'created_at': store.now(), 'instance': store.INSTANCE})
    store.write('p1', {'drafts': [], 'output_variants': variants, 'jobs': job_rows, 'events': [],
                       'generation': {'status': 'rendering'}, 'analysis': {'status': 'running', 'phase': 'rendering'}})


def test_pause_holds_new_renders_and_shows_request_until_safe_point(root):
    batch_project(['completed', 'running', 'queued', 'queued'])
    state = batch_control.pause('p1')
    assert state['phase'] == 'pausing' and state['counts']['ready'] == 1 and state['counts']['remaining'] == 3
    assert batch_control.pause('p1')['phase'] == 'pausing'  # double click: same state
    data = store.read('p1')
    assert batch_control.held(data, data['jobs'][2]) is True
    data['jobs'][1]['status'] = 'completed'
    data['output_variants'][1]['status'] = 'completed'
    assert batch_control.batch_state(data)['phase'] == 'paused'


def test_resume_resubmits_only_held_jobs_and_keeps_ready(root, monkeypatch):
    batch_project(['completed', 'queued', 'queued'])
    batch_control.pause('p1')
    store.change('p1', lambda data: [job.update(held=True) for job in data['jobs'][1:]])
    sent = []
    monkeypatch.setattr(jobs, 'resubmit_render', lambda project_id, job: sent.append(job['job_id']))
    state = batch_control.resume('p1')
    assert sorted(sent) == [f'{1:032x}', f'{2:032x}']
    assert state['control'] is None and state['counts']['ready'] == 1
    assert batch_control.resume('p1')['counts']['ready'] == 1 and len(sent) == 2  # double click resubmits nothing


def test_resume_retries_versions_a_restart_interrupted(root, monkeypatch):
    batch_project(['completed', 'queued'])
    store.change('p1', lambda data: data['output_variants'][1].update(status='failed', error_code=store.RESTART_CODE))
    retried = []
    monkeypatch.setattr(jobs, 'retry_variant', lambda project_id, variant_id: retried.append(variant_id))
    assert batch_control.batch_state(store.read('p1'))['phase'] == 'interrupted'
    batch_control.resume('p1')
    assert retried == ['v1']


def test_finish_with_ready_keeps_files_and_turns_rest_on_demand(root, monkeypatch):
    monkeypatch.setattr(jobs, 'sync_project_completion', lambda project_id: None)
    batch_project(['completed', 'running', 'queued'])
    state = batch_control.finish_with_ready('p1')
    assert state['phase'] == 'finishing'
    data = store.read('p1')
    assert data['jobs'][2]['status'] == 'cancelled' and data['output_variants'][2]['status'] == 'on_demand'
    assert data['output_variants'][0]['status'] == 'completed'
    # the running file completes at the same time as the stop request: it stays ready
    store.change('p1', lambda data: data['jobs'][1].update(status='completed'))  # _render's own update
    jobs._sync_variant_status('p1', f'{1:032x}', 'completed')
    data = store.read('p1')
    assert data['output_variants'][1]['status'] == 'completed'
    assert data['generation'].get('batch_control') is None
    assert data['generation']['batch_outcome']['ready'] == 2 and data['generation']['batch_outcome']['left'] == 1
    assert data['generation']['status'] == 'partial'


def test_cancel_rest_stops_running_render_and_keeps_completed(root, monkeypatch):
    monkeypatch.setattr(jobs, 'sync_project_completion', lambda project_id: None)
    stopped = []
    monkeypatch.setattr(jobs, 'request_render_stop', lambda project_id, job_id: stopped.append(job_id))
    batch_project(['completed', 'running', 'queued'])
    batch_control.cancel_rest('p1')
    batch_control.cancel_rest('p1')  # double click
    assert stopped == [f'{1:032x}']
    store.change('p1', lambda data: data['jobs'][1].update(status='cancelled'))  # JobStopped branch
    jobs._sync_variant_status('p1', f'{1:032x}', 'cancelled')
    data = store.read('p1')
    assert [v['status'] for v in data['output_variants']] == ['completed', 'on_demand', 'on_demand']
    assert data['generation']['batch_outcome']['left'] == 2


def test_single_export_failure_does_not_block_the_batch(root, monkeypatch):
    monkeypatch.setattr(jobs, 'sync_project_completion', lambda project_id: None)
    batch_project(['completed', 'running', 'queued'])
    jobs._sync_variant_status('p1', f'{1:032x}', 'failed', 'encoder failed')
    state = batch_control.batch_state(store.read('p1'))
    assert state['counts']['failed'] == 1 and state['counts']['ready'] == 1 and state['phase'] == 'exporting'


def test_stalled_render_is_reported(root):
    batch_project(['running'])
    store.change('p1', lambda data: data['jobs'][0].update(progress_at='2026-01-01T00:00:00+00:00'))
    assert batch_control.batch_state(store.read('p1'))['stalled'] is True


# --- 10 / 09: title burn-in and caption model ----------------------------------------

def test_manual_publish_title_is_not_burned_as_white_headline():
    from backend.services.studio import render
    import inspect
    source = inspect.getsource(render.render_draft)
    assert "draft.origin == 'manual'" in source and "title_style == 'plain'" in source


def test_parts_captions_pass_model_name_not_snapshot_path(root, monkeypatch, tmp_path):
    calls = {}
    from backend.services import ai_model_settings
    from backend.services.studio import readiness
    import backend.services.whisper_model_manager as manager
    import backend.utils.speech_recognizer as recognizer
    import backend.services.publish_export as publish_export
    monkeypatch.setattr(publish_export, 'find_source_srt', lambda project_id: None)
    monkeypatch.setattr(jobs.audio, 'has_audio', lambda video: True)
    monkeypatch.setattr(ai_model_settings, 'load', lambda: SimpleNamespace(transcription=SimpleNamespace(provider='whisper_local', model='base')))
    monkeypatch.setattr(readiness, 'transcription_check', lambda: {'ok': True})
    monkeypatch.setattr(manager, 'get_model_manager', lambda: SimpleNamespace(get_local_model_path=lambda name: tmp_path / 'snapshot'))

    def fake(video, output, method, model, enable_fallback):
        calls['model'] = model
        output.write_text('1\n00:00:00,000 --> 00:00:01,000\nhello\n', encoding='utf-8')
    monkeypatch.setattr(recognizer, 'generate_subtitle_for_video', fake)
    jobs._prepare_parts_captions('p1', tmp_path / 'input.mp4')
    assert calls['model'] == 'small'  # Plan 3: a stronger downloaded model replaces base
    assert (store.directory('p1') / 'metadata' / 'parts-captions.srt').is_file()


def test_render_progress_updates_record_last_progress_time(root, monkeypatch):
    """Regression: the progress callback once raised UnboundLocalError and left the job 'running'."""
    from pathlib import Path
    job_id = 'a' * 32
    value = manual('d1', 0, 2)
    store.write('p1', {'drafts': [value], 'output_variants': [], 'events': [], 'generation': {},
                       'jobs': [{'job_id': job_id, 'status': 'queued', 'percent': 0, 'draft_id': 'd1', 'revision': 1,
                                 'created_at': store.now(), 'instance': store.INSTANCE}]})
    seen = []

    def fake_render(project_id, video, draft, job, progress, **kwargs):
        progress(50)
        seen.append(store.read('p1')['jobs'][0].get('progress_at'))
        return {'width': 1920, 'height': 1080, 'duration': 2, 'warnings': []}
    monkeypatch.setattr(jobs, 'render_draft', fake_render)
    monkeypatch.setattr(jobs, 'source', lambda project_id: Path('input.mp4'))
    monkeypatch.setattr(jobs, '_design_covers', lambda *args, **kwargs: None)
    monkeypatch.setattr(jobs, 'sync_project_completion', lambda project_id: None)
    jobs._render('p1', Draft.model_validate(value), job_id)
    job = store.read('p1')['jobs'][0]
    assert job['status'] == 'completed' and seen and seen[0]


def test_paused_batch_does_not_claim_a_queued_render(root, monkeypatch):
    from pathlib import Path
    batch_project(['queued'])
    batch_control.pause('p1')
    called = []
    monkeypatch.setattr(jobs, 'render_draft', lambda *args, **kwargs: called.append(1))
    monkeypatch.setattr(jobs, 'source', lambda project_id: Path('input.mp4'))
    jobs._render('p1', Draft.model_validate(manual('d0', 0, 2)), f'{0:032x}')
    job = store.read('p1')['jobs'][0]
    assert not called and job['status'] == 'queued' and job.get('held') is True


def test_encode_progress_reports_real_ffmpeg_time(tmp_path, monkeypatch):
    import shutil
    import subprocess
    from backend.services.studio import encode_progress
    from backend.services.studio.encode_progress import watched
    monkeypatch.setattr(encode_progress, 'POLL_SECONDS', .05)
    if not shutil.which('ffmpeg'):
        pytest.skip('ffmpeg unavailable')
    seen = []
    command = ['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=8', '-c:v', 'libx264',
               '-preset', 'veryslow', '-y', str(tmp_path / 'out.mp4')]
    with watched(command, tmp_path / 'p.progress', 8, seen.append) as full:
        assert full[1] == '-progress'
        subprocess.run(full, check=True, capture_output=True)
    assert seen and all(0 <= value < 1 for value in seen) and seen == sorted(seen)
    assert not (tmp_path / 'p.progress').exists()
    with watched(['nice', '-n', '10', 'ffmpeg', '-i', 'x'], tmp_path / 'q', 1, seen.append) as wrapped:
        assert wrapped[:5] == ['nice', '-n', '10', 'ffmpeg', '-progress']


def test_dispatch_gives_a_legacy_portrait_youtube_draft_the_landscape_canvas(root, monkeypatch):
    legacy = manual('y', 0, 60)  # saved before the fix: aspect portrait for youtube_long
    variant = {'id': 'v', 'draft_id': 'y', 'draft_revision': 1, 'strategy_id': 'youtube_long', 'status': 'queued',
               'branding': {'outro_enabled': False}, 'created_at': store.now()}
    store.write('p1', {'drafts': [legacy], 'output_variants': [variant], 'jobs': [], 'events': [], 'generation': {'status': 'rendering'}})
    exported = []
    monkeypatch.setattr(jobs, 'export', lambda project_id, draft, **kwargs: exported.append(draft) or {'job_id': 'b' * 32})
    monkeypatch.setattr(jobs, 'sync_project_completion', lambda project_id: None)
    jobs._dispatch_pending_variants('p1')
    assert exported and exported[0].aspect == 'landscape' and exported[0].layout == 'fit'
    assert store.read('p1')['drafts'][0]['aspect'] == 'landscape'
    assert exported[0].title == legacy['title'] and exported[0].scenes[0].start == 0


def test_refresh_remakes_only_a_file_with_the_wrong_canvas(root, monkeypatch):
    retried = []
    monkeypatch.setattr(jobs, 'retry_variant', lambda project_id, variant_id, **kwargs: retried.append((variant_id, kwargs)))
    def project(width, height):
        store.write('p1', {'drafts': [manual('y', 0, 60)], 'events': [], 'generation': {'status': 'completed'},
                           'output_variants': [{'id': 'v', 'draft_id': 'y', 'draft_revision': 1, 'strategy_id': 'youtube_long',
                                                'status': 'completed', 'render_job_id': 'c' * 32, 'created_at': store.now()}],
                           'jobs': [{'job_id': 'c' * 32, 'status': 'completed', 'draft_id': 'y', 'revision': 1, 'percent': 100,
                                     'created_at': store.now(), 'instance': store.INSTANCE, 'result': {'width': width, 'height': height}}]})
    project(1920, 1080)
    jobs.refresh_variant('p1', 'v')
    assert retried == []
    project(1080, 1920)
    jobs.refresh_variant('p1', 'v')
    assert retried == [('v', {'on_request': True})]
    item = store.read('p1')['output_variants'][0]
    assert item['error_code'] == 'canvas_outdated' and item['previous_job_id'] == 'c' * 32


def test_window_captions_transcribe_only_the_clip_and_merge_in_source_time(root, monkeypatch, tmp_path):
    import shutil
    import subprocess
    from types import SimpleNamespace
    from backend.services import ai_model_settings
    from backend.services.studio import caption_window, readiness
    import backend.services.whisper_model_manager as manager
    import backend.utils.speech_recognizer as recognizer
    if not shutil.which('ffmpeg'):
        pytest.skip('ffmpeg unavailable')
    video = tmp_path / 'source.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=40', '-f', 'lavfi', '-i', 'color=s=64x64:d=40',
                    '-shortest', '-y', str(video)], check=True)
    monkeypatch.setattr(ai_model_settings, 'load', lambda: SimpleNamespace(transcription=SimpleNamespace(provider='whisper_local', model='base')))
    monkeypatch.setattr(readiness, 'transcription_check', lambda: {'ok': True})
    monkeypatch.setattr(manager, 'get_model_manager', lambda: SimpleNamespace(get_local_model_path=lambda name: tmp_path))
    calls = []

    def fake_asr(audio, output, method, model, enable_fallback):
        length = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(audio)],
                                      capture_output=True, text=True).stdout)
        calls.append((model, round(length)))
        output.write_text('1\n00:00:01,000 --> 00:00:02,000\nhello there\n\n', encoding='utf-8')
    monkeypatch.setattr(recognizer, 'generate_subtitle_for_video', fake_asr)
    assert caption_window.ensure_window('p1', video, 10, 20) is None
    assert caption_window.ensure_window('p1', video, 10, 20) is None  # covered: no second ASR call
    assert caption_window.ensure_window('p1', video, 30, 35) is None
    assert calls == [('small', 11), ('small', 6)]  # Plan 3: stronger downloaded model
    text = (store.directory('p1') / 'metadata' / 'parts-captions.srt').read_text(encoding='utf-8')
    assert '00:00:10,500 --> 00:00:11,500' in text and '00:00:30,500 --> 00:00:31,500' in text


def test_window_captions_never_touch_an_attached_transcript(root, tmp_path):
    from backend.services.studio import caption_window
    metadata = store.directory('p1') / 'metadata'
    metadata.mkdir(parents=True, exist_ok=True)
    (metadata / 'input.srt').write_text('1\n00:00:00,000 --> 00:00:01,000\nx\n\n', encoding='utf-8')
    assert caption_window.ensure_window('p1', tmp_path / 'missing.mp4', 100, 120) is None
    assert not (metadata / 'parts-captions.srt').exists()


def test_download_name_names_the_platform_for_batch_and_studio_exports():
    import inspect
    from backend.api.v1 import studio as routes
    source = inspect.getsource(routes.rendered_video)
    assert 'DOWNLOAD_PLATFORM_SUFFIX' in source and "item.get('draft_id') == job['draft_id']" in source
    assert routes.DOWNLOAD_PLATFORM_SUFFIX['youtube_long'] != routes.DOWNLOAD_PLATFORM_SUFFIX['youtube_shorts']


def test_remake_all_rebuilds_only_wrong_canvas_files_once(root, monkeypatch):
    def job(job_id, width, height):
        return {'job_id': job_id, 'status': 'completed', 'draft_id': 'y', 'revision': 1, 'percent': 100,
                'created_at': store.now(), 'instance': store.INSTANCE, 'result': {'width': width, 'height': height}}
    variants = [{'id': f'v{i}', 'draft_id': 'y', 'draft_revision': 1, 'strategy_id': strategy, 'status': 'completed',
                 'render_job_id': f'{i:032x}', 'created_at': store.now()}
                for i, strategy in enumerate(['youtube_long', 'youtube_long', 'youtube_shorts'])]
    store.write('p1', {'drafts': [manual('y', 0, 60)], 'events': [], 'generation': {'status': 'completed'}, 'output_variants': variants,
                       'jobs': [job(f'{0:032x}', 1080, 1920), job(f'{1:032x}', 1920, 1080), job(f'{2:032x}', 1080, 1920)]})
    calls = []

    def fake_retry(project_id, variant_id, retry=None, on_request=False):
        calls.append((variant_id, on_request))
        store.change(project_id, lambda data: next(v for v in data['output_variants'] if v['id'] == variant_id).update(status='queued'))
    monkeypatch.setattr(jobs, 'retry_variant', fake_retry)
    assert batch_control.batch_state(store.read('p1'))['counts']['outdated'] == 1
    state = batch_control.remake_outdated('p1')
    assert calls == [('v0', False)] and state['remake_started'] == 1 and state['counts']['outdated'] == 0
    assert batch_control.remake_outdated('p1')['remake_started'] == 0  # repeated click: nothing twice
    assert store.read('p1')['output_variants'][0]['previous_job_id'] == f'{0:032x}'


def test_studio_look_option_is_accepted_and_validated():
    from pydantic import ValidationError
    from backend.services.studio.models import GenerationOptions
    assert GenerationOptions(studio_look='hyper').studio_look == 'hyper'
    with pytest.raises(ValidationError):
        GenerationOptions(studio_look='glitter')


def test_brand_assets_store_one_image_per_kind(root):
    from backend.services import brand_assets
    assert brand_assets.listing() == {'logo': None, 'banner': None}
    brand_assets.save('logo', 'image/png', b'\x89PNG fake')
    brand_assets.save('logo', 'image/jpeg', b'jpeg bytes')  # replaces the PNG
    assert brand_assets.find('logo').suffix == '.jpg' and len(list(brand_assets.directory().glob('logo.*'))) == 1
    assert brand_assets.listing()['logo'] and brand_assets.listing()['banner'] is None
    with pytest.raises(ValueError):
        brand_assets.save('banner', 'application/pdf', b'x')
    with pytest.raises(ValueError):
        brand_assets.save('avatar', 'image/png', b'x')
    assert brand_assets.remove('logo')['logo'] is None
