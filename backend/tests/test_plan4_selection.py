"""Plan 4: a model that works (Claude + fixed trial), two-stage clip selection, titles, stock footage, Arabic HQ."""
import json

import pytest

from backend.pipeline import moment_finder as mf
from backend.pipeline import moment_signals as ms
from backend.pipeline.quality import to_srt_time


# ---------------------------------------------------------------------------
# 1. A model that really works
# ---------------------------------------------------------------------------

class FakeResponse:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body

    def json(self):
        return self._body


class FakeHTTP:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.calls = []

    def post(self, url, json=None, headers=None, timeout=None):
        self.calls.append({'url': url, 'json': json, 'headers': headers})
        return self.responses.pop(0)


def test_claude_messages_request_uses_messages_api_headers_and_cheap_effort():
    from backend.core import anthropic_messages as claude
    http = FakeHTTP(FakeResponse(200, {'stop_reason': 'end_turn', 'content': [
        {'type': 'thinking', 'thinking': ''}, {'type': 'text', 'text': '{"clips": []}'}],
        'usage': {'input_tokens': 12, 'output_tokens': 5}}))
    text, usage = claude.create('sk-ant-test', claude.CHEAP_MODEL, 'pick clips', base_url='https://api.anthropic.com/v1', http=http)
    assert text == '{"clips": []}'
    assert usage == {'prompt_tokens': 12, 'completion_tokens': 5, 'total_tokens': 17}
    call = http.calls[0]
    assert call['url'] == 'https://api.anthropic.com/v1/messages'
    assert call['headers']['x-api-key'] == 'sk-ant-test'
    assert call['headers']['anthropic-version'] == claude.API_VERSION
    assert call['json']['model'] == 'claude-haiku-5-5'
    assert call['json']['output_config'] == {'effort': 'low'}
    assert 'temperature' not in call['json']


def test_claude_refusal_and_http_errors_are_reported_not_parsed():
    from backend.core import anthropic_messages as claude
    with pytest.raises(claude.ClaudeRefusal):
        claude.create('k', 'claude-haiku-5-5', 'x', http=FakeHTTP(FakeResponse(200, {'stop_reason': 'refusal', 'content': []})))
    with pytest.raises(claude.ClaudeHTTPError) as error:
        claude.create('k', 'claude-haiku-5-5', 'x', http=FakeHTTP(FakeResponse(401, {'error': {'message': 'invalid x-api-key'}})))
    assert error.value.status_code == 401
    with pytest.raises(claude.ClaudeHTTPError):
        claude.create('', 'claude-haiku-5-5', 'x', http=FakeHTTP())  # never sends without the user's key


def test_anthropic_preset_defaults_to_haiku_and_routes_through_the_messages_api(monkeypatch):
    from backend.core.provider_presets import get_provider
    from backend.core import llm_providers
    preset = get_provider('anthropic')
    assert preset.protocol == 'anthropic-messages'
    assert preset.default_model == 'claude-haiku-5-5'
    seen = {}

    def fake_create(key, model, prompt, **kwargs):
        seen.update(key=key, model=model, base=kwargs.get('base_url'))
        return 'ok', {'prompt_tokens': 1, 'completion_tokens': 1, 'total_tokens': 2}

    monkeypatch.setattr('backend.core.anthropic_messages.create', fake_create)
    provider = llm_providers.OpenAIProvider('sk-ant-x', 'claude-haiku-5-5', base_url='https://api.anthropic.com',
                                            protocol='anthropic-messages')
    reply = provider.call('hello')
    assert reply.content == 'ok'
    assert seen['key'] == 'sk-ant-x' and seen['model'] == 'claude-haiku-5-5'


def test_trial_retries_one_transient_ollama_500_and_defaults_to_english(monkeypatch):
    from backend.services import provider_validation as pv
    replies = [{'ms': 5, 'ok_http': False, 'rate_limited': False, 'context_error': False, 'json_ok': False, 'status': 500, 'thinking': False},
               {'ms': 6, 'ok_http': True, 'rate_limited': False, 'context_error': False, 'json_ok': True, 'status': 200, 'thinking': False}]
    monkeypatch.setattr(pv, '_trial_attempt', lambda *a, **k: dict(replies.pop(0)))
    monkeypatch.setattr(pv.time if hasattr(pv, 'time') else __import__('time'), 'sleep', lambda _s: None)
    result = pv._trial_once('http://127.0.0.1:11434/v1', '', 'llama3.1:8b', 'x')
    assert result['ok_http'] and result['json_ok'] and result['retried']
    import inspect
    assert inspect.signature(pv.trial_run).parameters['language'].default == 'en'
    assert inspect.signature(pv.validate_connection_with_probe).parameters['language'].default == 'en'


# ---------------------------------------------------------------------------
# 2. Two-stage selection
# ---------------------------------------------------------------------------

def _rows(n=240, step=5.0):
    rows = []
    for i in range(n):
        text = f'line {i} we talk about the game and the plan for today'
        if i == 30:
            text = 'NO WAY he just jumped off the bridge!! hahaha'
        if i == 31:
            text = 'that was the funniest fail I have seen all week'
        rows.append((i * step, i * step + step - .2, text))
    return rows


def test_signals_find_the_loud_laughing_moment_first():
    rows = _rows()
    duration = rows[-1][1]
    loud = [-30.0] * int(duration + 1)
    for s in range(150, 160):
        loud[s] = -8.0  # a shout at 2:30
    sig = ms.build(rows, loud_db=loud, scenes=[], chat=[], duration=duration)
    assert {'loud', 'shout', 'laugh', 'speech'} <= set(sig.curves)
    cands = ms.candidates(sig, 'stream', limit=5)
    assert cands and 140 <= cands[0].peak <= 165
    assert 'laugh' in cands[0].kinds or 'shout' in cands[0].kinds


def test_chat_curve_is_shifted_back_to_the_moment():
    chat = [100 + i * .1 for i in range(80)]  # a chat burst at 100-108 s reacts to ~92-100 s
    curve = ms.spread_events(chat, 300, shift=ms.CHAT_SHIFT_SEC)
    assert max(range(300), key=lambda i: curve[i]) < 100


def test_sensible_count_matches_the_wizard_rule():
    assert ms.sensible_count(60) == 1
    assert ms.sensible_count(240) == 2  # the 4-minute stream used to give one clip
    assert ms.sensible_count(780) == 7
    assert ms.sensible_count(4 * 3600) == 8
    assert ms.sensible_count(780, requested=3) == 3


def _entries(rows):
    return [{'start_time': to_srt_time(s), 'end_time': to_srt_time(e), 'text': t} for s, e, t in rows]


def _signals(rows):
    duration = rows[-1][1]
    loud = [-30.0] * int(duration + 1)
    for s in range(150, 160):
        loud[s] = -8.0
    for s in range(600, 606):
        loud[s] = -10.0
    return ms.build(rows, loud_db=loud, scenes=[], chat=[], duration=duration)


def test_stage_two_compares_candidates_and_keeps_hook_payoff_title_and_reason(tmp_path):
    rows = _rows()
    seen = {}

    def call(prompt, payload):
        if 'candidates' not in payload:
            return {'clips': []}  # the follow-up title call for clips added from the signals
        seen['prompt'], seen['payload'] = prompt, payload
        first = payload['candidates'][0]
        ids = [int(line.split('|')[0]) for line in first['lines'].splitlines()]
        start = 30 if 30 in ids else ids[2]
        return {'clips': [{'id': first['id'], 'start_row': start, 'end_row': start + 6,
                           'title': 'He jumps off the bridge and fails', 'hook': 'Worst jump ever',
                           'reason': 'Loudest shout and laughter of the stream; clear fail and payoff',
                           'broll': 'bridge jump', 'score': .92}]}

    out = mf.find(_entries(rows), call, clip_type='stream', requested_count=2, metadata_dir=tmp_path, signals=_signals(rows))
    assert 'Compare ALL candidates' in seen['prompt'] and 'start_row' in seen['prompt']
    assert len(seen['payload']['candidates']) >= 2
    top = next(c for c in out if c['score_source'] == 'two_stage')
    assert top['generated_title'] == 'He jumps off the bridge and fails'
    assert top['hook_title'] == 'Worst jump ever' and top['broll_query'] == 'bridge jump'
    assert top['recommend_reason'].startswith('Loudest shout')
    assert 12 <= top['end_time_seconds'] - top['start_time_seconds'] <= 75
    assert len(out) == 2  # topped up from the signals to the requested count
    saved = json.loads((tmp_path / 'step4_titles.json').read_text(encoding='utf-8'))
    assert len(saved) == 2 and (tmp_path / 'moment_candidates.json').exists()


def test_without_a_model_clips_come_from_signals_not_the_first_minutes():
    rows = _rows()
    out = mf.find(_entries(rows), None, clip_type='stream', signals=_signals(rows))
    assert len(out) == ms.sensible_count(rows[-1][1] - rows[0][0])
    assert all(c['score_source'] == 'signals' and c['recommend_reason'] for c in out)
    assert any(c['start_time_seconds'] > 100 for c in out)
    assert all(c['end_time_seconds'] - c['start_time_seconds'] <= 75 * 1.15 for c in out)


def test_bad_model_answers_fall_back_to_signals():
    rows = _rows()
    out = mf.find(_entries(rows), lambda p, d: {'clips': [{'id': 99, 'start_row': 0, 'end_row': 1, 'title': 'x'}]},
                  clip_type='gaming', signals=_signals(rows))
    assert out and all(c['score_source'] == 'signals' for c in out)


def test_heuristic_title_is_a_real_line_not_the_first_two_words():
    rows = [(0, 2, 'Rock oh'), (2, 6, 'um so I just found the secret room behind the waterfall!!'), (6, 9, 'ok')]
    assert mf.heuristic_title(rows, 0, 2).startswith('I just found the secret room')


# ---------------------------------------------------------------------------
# 4. Titles and stock footage
# ---------------------------------------------------------------------------

def test_wizard_keeps_the_model_title_and_uses_the_hook_for_clickbait():
    import inspect
    from backend.services.studio import jobs
    source = inspect.getsource(jobs._step_three_layout)
    assert "ai_title = value.get('origin') == 'auto-content'" in source
    assert "options.title_style == 'clickbait'" in source


def test_stock_query_prefers_the_pickers_suggestion():
    from backend.services.studio.processing import stock_query
    assert stock_query('he lost on road out on my own', 'Bridge, jump, river') == 'bridge jump river'
    assert stock_query('the racing car crashed into the wall', '') == 'racing car crashed wall'


def test_stock_key_lives_in_settings_and_is_never_returned(tmp_path, monkeypatch):
    monkeypatch.setenv('AUTOCLIP_DATA_DIR', str(tmp_path))
    monkeypatch.delenv('PEXELS_API_KEY', raising=False)
    from backend.services.studio import processing, stock_settings
    assert stock_settings.status()['has_key'] is False
    skipped = processing.fetch_stock('city', tmp_path / 's.mp4', portrait=True)
    assert skipped['status'] == 'skipped' and 'Settings' in skipped['reason']
    with pytest.raises(ValueError):
        stock_settings.save_key('not a key!')
    status = stock_settings.save_key('A' * 56)
    assert status['has_key'] is True and 'A' * 56 not in json.dumps(status)
    assert stock_settings.pexels_key() == 'A' * 56
    assert stock_settings.save_key('')['has_key'] is False


def test_draft_carries_broll_query():
    from backend.services.studio.models import Draft, Scene
    draft = Draft(id='d', title='t', scenes=[Scene(id='s', start=0, end=1)], broll_query='bridge jump')
    assert Draft.model_validate(draft.model_dump()).broll_query == 'bridge jump'


def test_clip_reasons_are_shown_by_default_but_safe_mode_hides_them():
    from backend.services.studio.features import DEFAULTS, SAFE_OFF
    assert DEFAULTS['clip_reasons'] is True and SAFE_OFF['clip_reasons'] is False


# ---------------------------------------------------------------------------
# 5. Arabic HQ (behind an option)
# ---------------------------------------------------------------------------

def test_arabic_normalization_and_detection():
    from backend.services import arabic_hq
    assert arabic_hq.normalize_arabic('إِنَّ المدرسةَ كبيرةٌ') == 'ان المدرسه كبيره'
    assert arabic_hq.is_arabic('شلونك اليوم') and not arabic_hq.is_arabic('hello there')


def test_arabic_hq_is_off_until_enabled_and_prepared(tmp_path, monkeypatch):
    monkeypatch.setenv('AUTOCLIP_DATA_DIR', str(tmp_path))
    from backend.services import arabic_hq
    monkeypatch.setattr(arabic_hq, 'has_nvidia', lambda: True)
    state = arabic_hq.status()
    assert state['status'] == 'not_installed' and state['enabled'] is False
    assert arabic_hq.should_use('ar') is False
    arabic_hq.set_enabled(True)
    assert arabic_hq.should_use('ar') is False  # not prepared yet: Whisper keeps working
    command = arabic_hq.installation_command(tmp_path / 'rt', cuda=True)
    assert 'transformers>=5.4.0,<6' in command and command[-1].endswith('/cu128')


def test_arabic_hq_worker_output_becomes_word_timed_cues():
    from backend.services import arabic_hq
    from backend.utils.word_timing import split_cues, valid_words
    worker = {'segments': [{'start': 1.0, 'end': 4.0, 'text': 'شلونك اليوم حبيبي', 'words': [
        {'text': 'شلونك', 'start': 1.0, 'end': 1.6}, {'text': 'اليوم', 'start': 1.7, 'end': 2.3},
        {'text': 'حبيبي', 'start': 2.4, 'end': 3.1}]},
        {'start': 5.0, 'end': 6.0, 'text': 'بدون توقيت'}]}
    cues = arabic_hq.cues_from_worker(worker)
    assert cues[0]['words'][1]['text'] == ' اليوم' and 'words' not in cues[1]
    lines = split_cues(cues)
    assert valid_words(lines[0])


def test_word_timing_accepts_arabic_hq_source(tmp_path):
    from backend.utils.word_timing import load_word_timing, write_word_timing
    srt = tmp_path / 'a.srt'
    srt.write_text('1\n00:00:01,000 --> 00:00:02,000\nشلونك اليوم\n', encoding='utf-8')
    cues = [{'start': 1.0, 'end': 2.0, 'text': 'شلونك اليوم', 'words': [
        {'text': 'شلونك', 'start': 1.0, 'end': 1.4}, {'text': ' اليوم', 'start': 1.5, 'end': 2.0}]}]
    write_word_timing(srt, cues, 'ar', source='arabic-hq')
    assert load_word_timing(srt)


def test_clips_added_from_signals_get_model_titles_and_long_lines_are_capped():
    rows = _rows()
    rows[100] = (rows[100][0], rows[100][0] + 200, 'one transcript line that runs for minutes over music')
    rows = sorted(rows)
    calls = []

    def call(prompt, payload):
        calls.append(prompt)
        if 'Compare ALL candidates' in prompt:
            return {'clips': []}
        return {'clips': [{'id': c['id'], 'title': f'Model title {c["id"]}', 'hook': 'Hook', 'reason': 'Shout peak',
                           'broll': 'city night'} for c in payload['clips']]}

    out = mf.find(_entries(rows), call, clip_type='stream', requested_count=3, signals=_signals(rows))
    assert len(calls) >= 2 and all(c['generated_title'].startswith('Model title') for c in out)
    assert all(c['end_time_seconds'] - c['start_time_seconds'] <= 75 * 1.15 + 0.01 for c in out)


# ---------------------------------------------------------------------------
# Hook text: one wizard design for every clip
# ---------------------------------------------------------------------------

def test_wizard_hook_design_reaches_the_draft_and_renders():
    from backend.services.studio import title_art
    from backend.services.studio.jobs import _wizard_hook
    from backend.services.studio.models import Draft, GenerationOptions, Scene
    custom = _wizard_hook(GenerationOptions(hook_design='custom', hook_color='#00E5FF', hook_plate=True,
                                            hook_scale=1.3, hook_y=.38, hook_duration=6))
    assert custom['title_style'] == 'custom' and custom['title_template_version'] == 6
    assert custom['title_typography'] == {'fill': '#00E5FF', 'plate': True, 'bold': True}
    assert (custom['title_scale'], custom['title_y'], custom['title_duration']) == (1.3, .38, 6)
    neon = _wizard_hook(GenerationOptions(hook_design='neon', hook_accent='#FF3366'))
    assert neon['title_accent'] == '#FF3366'
    assert _wizard_hook(GenerationOptions())['title_style'] == 'plain'  # default unchanged
    for fields in (custom, neon):
        draft = Draft(id='d', title='t', hook='Why did game assume I lost', scenes=[Scene(id='s', start=0, end=1)], **fields)
        png = title_art.png_bytes(draft.hook, draft.title_style, 540, 960, **title_art.options_for(draft))
        assert png[:4] == b'\x89PNG'  # Custom used to crash on Pillow's fractional text boxes
