"""Plan 6: a wizard run uses the wizard's own style and quality, never the editing-style library."""
from backend.services.studio import jobs
from backend.services.studio.models import GenerationOptions, ImportOptions


def test_wizard_runs_never_get_a_library_template():
    wizard = ImportOptions(platforms=['tiktok'], html_template='editorial', recommended_template='editorial',
                           generation_options=GenerationOptions(processing_configured=True))
    assert wizard.html_template == 'classic' and wizard.recommended_template is None
    other = ImportOptions(platforms=['tiktok'], html_template='editorial')
    assert other.html_template == 'editorial'


def test_wizard_quality_reaches_every_draft():
    options = GenerationOptions(processing_configured=True, export_quality='high')
    assert jobs._wizard_look({'scenes': []}, options)['export_quality'] == 'high'
    assert 'export_quality' not in jobs._wizard_look({'scenes': []}, GenerationOptions(processing_configured=True))


def test_landscape_format_uses_the_original_platform():
    assert ImportOptions(platforms=['original']).platforms == ['original']


def test_local_models_get_an_output_cap_unless_the_caller_set_one():
    from backend.core.llm_providers import LOCAL_COMPLETION_TOKEN_CAP, guarded_chat_kwargs
    local = guarded_chat_kwargs('http://127.0.0.1:11434/v1', {'model': 'llama3.1:8b'})
    assert local['max_tokens'] == LOCAL_COMPLETION_TOKEN_CAP
    assert guarded_chat_kwargs('http://localhost:1234/v1', {'model': 'm', 'max_tokens': 1})['max_tokens'] == 1
    assert 'max_tokens' not in guarded_chat_kwargs('https://api.openai.com/v1', {'model': 'gpt'})


def test_wizard_clips_skip_template_packaging(monkeypatch):
    from types import SimpleNamespace
    calls = []
    monkeypatch.setattr(jobs, '_project_strategy', lambda pid, sid: SimpleNamespace(template='podcast_en', audience_language='en'))
    monkeypatch.setattr(jobs, '_caption_mask', lambda pid, sid: None)
    monkeypatch.setattr(jobs, '_packaging_inputs', lambda pid, cache: calls.append('inputs'))
    value = {'scenes': [{'start': 0, 'end': 5}], 'packaging': {'template': 'podcast_en'},
             'generation_options': {'processing_configured': True}}
    out = jobs._apply_packaging('p', value, 'tiktok', False, {})
    assert 'packaging' not in out and calls == []
    monkeypatch.setattr(jobs.store, 'read', lambda pid: {'plan': {'overrides': {'generation_options': {'processing_configured': True}}}})
    assert jobs._wizard_styled({'scenes': []}, 'p') is True
    monkeypatch.setattr(jobs.store, 'read', lambda pid: {'plan': {}})
    assert jobs._wizard_styled({'scenes': []}, 'p') is False


def test_landscape_version_keeps_the_source_frame(monkeypatch):
    from backend.services.studio import clip_layout
    monkeypatch.setattr(clip_layout, 'select_layout', lambda *a, **k: ('stream_facecam', 'test', (0, .4, .2, .2)))
    options = GenerationOptions(processing_configured=True, clip_type='stream', stream_camera_region=(0, .4, .2, .2), cut_silence=False, landscape=True)
    monkeypatch.setattr(jobs, '_load_srt_entries', lambda pid: [], raising=False)
    import backend.services.publish_export as pe
    monkeypatch.setattr(pe, '_load_srt_entries', lambda pid: [])
    base = {'scenes': [{'start': 0, 'end': 5}], 'title': 'T', 'hook': 'H', 'origin': 'auto-content'}
    wide = jobs._step_three_layout('p', {**base, 'aspect': 'original'}, None, {}, options, {})
    assert wide['aspect'] == 'original' and wide['layout'] == 'fit'
    tall = jobs._step_three_layout('p', {**base, 'aspect': 'portrait'}, None, {}, options, {})
    assert tall['aspect'] == 'portrait'


def test_wide_files_scale_the_hook_by_the_short_side_and_enlarge_captions():
    from pathlib import Path
    source = Path(__file__).resolve().parents[1].joinpath('services', 'studio', 'render.py').read_text(encoding='utf-8')
    assert "round(min(w, h) * .06)" in source
    assert "width=32 if stream_split or w > h else 14" in source
    assert "scale=draft.caption_scale * (1.5 if w > h else 1)" in source
