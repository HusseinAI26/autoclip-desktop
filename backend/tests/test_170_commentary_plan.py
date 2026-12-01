"""1.7.0 items 2, 3, 7: model-picked focus words, beats with reasons, one plan for file and preview."""
import json
from types import SimpleNamespace

import pytest

from backend.services.studio import commentary_layout as cl
from backend.services.studio import focus_words as fw

WORDS = [{'text': w, 't': i * .5} for i, w in enumerate(
    'okay so look at this guy right here he is crazy and then boom we won the game haha no way'.split())]


# ------------------------------------------------------------------ focus words (item 3)

def test_model_picks_are_mapped_by_index_and_checked_by_word():
    answer = {'picks': [{'i': 3, 'word': 'this', 'kind': 'point', 'why': 'points at enemy'},  # drifted: this is 4
                        {'i': 15, 'word': 'won', 'kind': 'punchline', 'why': 'payoff'},
                        {'i': 10, 'word': 'crazy', 'kind': 'emphasis'}, {'i': 13, 'word': 'boom', 'kind': 'emphasis'}]}  # boom: too close to won
    seen = {}

    def call(prompt, data):
        seen['prompt'], seen['data'] = prompt, data
        return answer

    result = fw.pick(WORDS, 12., call)
    assert result['source'] == 'model'
    assert [(p['word'], p['kind']) for p in result['picks']] == [('this', 'point'), ('crazy', 'emphasis'), ('won', 'punchline')]
    assert '4|this|2.0' in seen['data']['words'] and 'JSON' in seen['prompt']


@pytest.mark.parametrize('answer', ['not json', {'picks': 'x'}, {'picks': [{'i': 99, 'word': 'zzz'}]}, RuntimeError('timeout')])
def test_bad_model_answers_fall_back_to_the_word_lists(answer):
    def call(prompt, data):
        if isinstance(answer, Exception):
            raise answer
        return answer

    result = fw.pick(WORDS, 12., call)
    assert result['source'] == 'fallback' and result['error']
    kinds = {p['word']: p['kind'] for p in result['picks']}
    assert kinds.get('look') == 'point' or kinds.get('this') == 'point'
    assert 'haha' in kinds and kinds['haha'] == 'punchline'


def test_no_model_uses_the_lists_and_spacing():
    result = fw.pick(WORDS, 12., None)
    times = [p['t'] for p in result['picks']]
    assert result['source'] == 'fallback'
    assert all(b - a >= fw.MIN_GAP for a, b in zip(times, times[1:]))
    assert sum(p['kind'] == 'point' for p in result['picks']) <= 2


def test_arabic_and_russian_normalisation():
    assert fw.normalise('هَذَا') == fw.normalise('هذا')
    assert fw.normalise('أنظر') == fw.normalise('انظر')
    assert fw.normalise('Ёлки!') == 'елки'
    words = [{'text': ' شوفوا', 't': 4.}, {'text': ' Смотри!', 't': 9.}]
    assert [p['kind'] for p in fw.pick(words, 12.)['picks']] == ['point', 'point']


# ------------------------------------------------------------------ beats (item 7)

def test_beats_sit_on_reasons_and_not_on_noise():
    plan = cl.EffectPlan(total=12, intro_end=2, beats=[{'t': 5., 'strength': 1., 'reason': 'punchline', 'word': 'won'}])
    assert plan.scale_at(4.0) == 1  # nothing happens away from a beat (no random wiggle)
    assert plan.scale_at(5.05) == pytest.approx(1 + cl.PULSE)
    assert 1 < plan.scale_at(5.4) < 1 + cl.PULSE  # easing back
    assert plan.scale_at(5.7) == 1
    pulse = plan.pulse()
    assert len(pulse) == 12 * cl.FPS + 1 and max(pulse) == pytest.approx(1 + cl.PULSE, abs=1e-3)


def test_beat_selection_spacing_and_hidden_windows():
    cands = [{'t': 1., 'strength': 1, 'reason': 'punchline', 'word': ''},  # inside the intro
             {'t': 4., 'strength': .75, 'reason': 'emphasis', 'word': ''},
             {'t': 4.5, 'strength': .9, 'reason': 'reaction', 'word': ''},  # too close to 4.0, stronger wins
             {'t': 6.5, 'strength': .85, 'reason': 'laugh', 'word': ''}]  # inside a focus window
    beats = cl._beats(cands, intro_end=2., hidden=[(6., 7.6)], total=12.)
    assert [(b['t'], b['reason']) for b in beats] == [(4.5, 'reaction')]


def test_reaction_peaks_are_separate_loud_moments():
    levels = [.1] * 100
    raw = [1.] * 100
    for i, v in ((20, 1.), (22, .95), (60, .9)):
        levels[i] = v
        raw[i] = 100 * v
    peaks = cl.reaction_peaks(levels, raw)
    assert [p[0] for p in peaks] == [2.0, 6.0] and peaks[0][1] == 1.0


def test_quiet_clip_has_no_beats(tmp_path, monkeypatch):
    monkeypatch.setattr(cl, '_rms_levels', lambda *a, **k: [100.] * 120)
    draft = SimpleNamespace(scenes=[SimpleNamespace(start=0, end=12, speed=1)], facecam_region=(0, .4, .25, .25))
    plan = cl.plan_effects(tmp_path / 'x.mp4', draft, [0.], [12.], [], ffmpeg='ffmpeg')
    assert plan.beats == [] and plan.flashes == [] and plan.words_source == 'none'
    assert set(plan.pulse()[int(plan.intro_end * cl.FPS) + 10:]) == {1.0}


# ------------------------------------------------------------------ one plan for file and preview (item 2)

def _draft():
    return SimpleNamespace(scenes=[SimpleNamespace(start=10, end=22, speed=1)], facecam_region=(0, 0, .27, .36))


def test_cached_plan_calls_the_model_once(tmp_path, monkeypatch):
    monkeypatch.setattr(cl, '_rms_levels', lambda *a, **k: [100.] * 120)
    monkeypatch.setattr(cl, '_motion_centre', lambda *a, **k: (.5, .5))
    calls = []

    def factory():
        def call(prompt, data):
            calls.append(1)
            return {'picks': [{'i': 1, 'word': 'boom', 'kind': 'punchline'}]}
        return call

    words = [{'text': ' okay', 'start': 12.0}, {'text': ' boom', 'start': 16.0}]
    first = cl.cached_plan(tmp_path, tmp_path / 'x.mp4', _draft(), [0.], [12.], words, call_factory=factory)
    again = cl.cached_plan(tmp_path, tmp_path / 'x.mp4', _draft(), [0.], [12.], words, call_factory=factory)
    assert calls == [1] and first == again
    assert first.words_source == 'model' and first.beats[0]['t'] == 6.0 and first.beats[0]['reason'] == 'punchline'
    changed = _draft()
    changed.facecam_region = (0, 0, .3, .36)
    cl.cached_plan(tmp_path, tmp_path / 'x.mp4', changed, [0.], [12.], words, call_factory=factory)
    assert calls == [1, 1]  # a new camera box is a new plan


@pytest.mark.parametrize('size', [(1080, 1920), (1920, 1080)])
def test_preview_payload_uses_the_sendcmd_sizes(tmp_path, size):
    plan = cl.EffectPlan(total=10, intro_end=2, focus=[(5, 6.6, .4, .6)], flashes=[8.0],
                         beats=[{'t': 3.0, 'strength': 1., 'reason': 'punchline', 'word': 'boom'}],
                         focus_words=[{'start': 5, 'word': 'this', 'why': 'enemy'}], words_source='model')
    draft = _draft()
    w, h = size
    payload = cl.to_dict(plan, draft, w, h, (1920, 1080), [0.])
    json.dumps(payload)  # API-safe
    cl.scene_graph(draft, plan, 0, 0., 10., w, h, (1920, 1080), tmp_path)
    lines = (tmp_path / 'commentary-0.cmd').read_text().splitlines()
    for k in (0, 60, 90, 95, 120, 299):  # frame k: the file's size equals the preview's size
        sizes = [int(v) for v in lines[k].replace(';', '').replace(',', '').split() if v.isdigit()]
        assert tuple(payload['pip_sizes'][k]) == tuple(sizes), k
    assert payload['focus'][0]['word'] == 'this' and payload['flashes'] == [8.0]
    assert payload['geometry']['pip'] == cl.geometry(draft.facecam_region, w, h, (1920, 1080))['pip']
