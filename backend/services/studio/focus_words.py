"""Which spoken words deserve a visual beat (1.7.0, items 3 and 7).

The configured text model reads the clip's words with their numbers and returns the few that hold
the viewer: a pointing word the camera should zoom toward ("this guy right here"), a stressed word
(an emphasis beat on the floating camera) or the punchline. We trust the number it returns and only
use the echoed word to check it (±3 words, normalised), so a repeated word never lands on the wrong
place. Any problem (no model, a timeout, bad JSON) falls back to fixed EN/RU/AR word lists plus
plain signals (numbers, shouted text, laughs), and the result says which source it came from.
"""
from __future__ import annotations

import logging
import re
import unicodedata
from typing import Any, Callable, Optional, Sequence

logger = logging.getLogger(__name__)

KINDS = ('point', 'emphasis', 'punchline')
# Pointing words: English, Russian and Arabic (Iraqi and standard).
POINT_WORDS = {'this', 'that', 'here', 'there', 'look', 'see', 'guy', 'him', 'her', 'it', 'watch',
               'это', 'вот', 'тут', 'здесь', 'смотри', 'гляди', 'там',
               'هذا', 'هذي', 'هاي', 'هنا', 'هناك', 'شوف', 'شوفوا', 'انظر', 'هذاك'}
# Reaction words that usually carry the stress of a gaming / commentary line.
EMPHASIS_WORDS = {'wow', 'what', 'no', 'yes', 'insane', 'crazy', 'never', 'always', 'best', 'worst', 'clutch',
                  'ace', 'dead', 'killed', 'win', 'won', 'lost', 'omg', 'bro', 'literally', 'impossible', 'perfect',
                  'вау', 'нет', 'да', 'жесть', 'капец', 'офигеть', 'невозможно', 'лучший', 'победа',
                  'والله', 'لا', 'مستحيل', 'خرافي', 'رهيب', 'يمعود', 'شلون', 'ليش', 'فزنا', 'خسرنا', 'اقوى'}
PER_MINUTE = 8  # highlighted words per minute at most (research §3)
MIN_GAP = 1.2  # seconds between two beats

PROMPT = """You edit short vertical gaming / commentary clips.
Below are the clip's spoken words, one per line as "index|word|seconds".
Pick the few words where the picture should react, so the viewer stays hooked:
- "point": the speaker points at something on screen ("this guy", "right here", "look at that"). The video will zoom toward the action.
- "emphasis": the stressed word of an exciting line (a reaction, a number, a strong claim).
- "punchline": the single word that lands the joke or the twist.
Rules: at most {limit} emphasis/punchline picks and at most {points} of kind "point", never two picks within {gap} seconds,
never filler words (the, a, um, uh, و, و، и). Keep the speaker's language.
Answer as JSON: {{"picks": [{{"i": <index>, "word": "<the word>", "kind": "point|emphasis|punchline", "why": "<5 words>"}}]}}"""


def normalise(text: Any) -> str:
    """Lower-case letters/digits only; Arabic without diacritics/tatweel and one alef; Russian ё = е."""
    value = unicodedata.normalize('NFKC', str(text or '')).lower()
    value = re.sub('[ً-ٰٟـ]', '', value)
    value = re.sub('[آأإٱ]', 'ا', value).replace('ё', 'е')
    return re.sub(r'[^\w]', '', value, flags=re.UNICODE)


def _limits(duration: float) -> tuple[int, int]:
    """(emphasis/punchline picks, pointing picks) allowed for a clip of this length."""
    return max(2, min(12, round(PER_MINUTE * max(duration, 1) / 60))), 2


def fallback(words: Sequence[dict[str, Any]], duration: float) -> list[dict[str, Any]]:
    """Word lists + plain signals, best first, spaced like the model's picks."""
    from backend.pipeline.moment_signals import LAUGH, SHOUT_TEXT
    scored = []
    for index, word in enumerate(words):
        raw = str(word.get('text', '')).strip()
        text = normalise(raw)
        if not text:
            continue
        if text in POINT_WORDS:
            scored.append((.9, index, 'point', 'pointing word'))
        elif LAUGH.search(raw):
            scored.append((.8, index, 'punchline', 'laugh'))
        elif text in EMPHASIS_WORDS or SHOUT_TEXT.search(raw) or raw.endswith('!'):
            scored.append((.7, index, 'emphasis', 'reaction word'))
        elif any(ch.isdigit() for ch in text):
            scored.append((.5, index, 'emphasis', 'number'))
    return _spaced([{'i': i, 'kind': kind, 'why': why, 'score': score} for score, i, kind, why in sorted(scored, reverse=True)],
                   words, duration)


def _spaced(picks, words, duration):
    limit, points = _limits(duration)
    out, used = [], {'point': 0, 'beat': 0}
    for pick in picks:
        t = float(words[pick['i']].get('t', 0))
        if any(abs(t - float(words[o['i']].get('t', 0))) < MIN_GAP for o in out):
            continue
        group = 'point' if pick['kind'] == 'point' else 'beat'
        if used[group] >= (points if group == 'point' else limit):
            continue
        used[group] += 1
        out.append(pick)
    return sorted(out, key=lambda p: p['i'])


def parse(raw: Any, words: Sequence[dict[str, Any]], duration: float) -> list[dict[str, Any]]:
    """Model answer -> picks on real word indices. Raises ValueError when nothing is usable."""
    items = raw.get('picks') if isinstance(raw, dict) else raw
    if not isinstance(items, list):
        raise ValueError('no "picks" list')
    picks = []
    for item in items:
        if not isinstance(item, dict):
            continue
        kind = item.get('kind') if item.get('kind') in KINDS else 'emphasis'
        try:
            index = int(item.get('i'))
        except (TypeError, ValueError):
            index = -1
        echoed = normalise(item.get('word'))
        found = None
        if 0 <= index < len(words) and (not echoed or normalise(words[index].get('text')) == echoed):
            found = index
        elif echoed:  # the number drifted: look only nearby, never across the clip
            near = [j for j in range(max(0, index - 3), min(len(words), index + 4)) if normalise(words[j].get('text')) == echoed]
            found = min(near, key=lambda j: abs(j - index)) if near else None
        if found is None or any(p['i'] == found for p in picks):
            continue
        picks.append({'i': found, 'kind': kind, 'why': str(item.get('why') or '')[:60], 'score': 1.})
    if not picks:
        raise ValueError('no pick matched the clip words')
    return _spaced(picks, words, duration)


def pick(words: Sequence[dict[str, Any]], duration: float, call: Optional[Callable[[str, Any], Any]] = None) -> dict[str, Any]:
    """{'source': 'model'|'fallback', 'picks': [{i, t, word, kind, why}], 'error': str}.

    words: [{'text', 't'}] in clip time. call(prompt, data) returns parsed JSON (intelligence.text_json).
    """
    words = [w for w in words if str(w.get('text', '')).strip()]
    result: dict[str, Any] = {'source': 'fallback', 'picks': [], 'error': ''}
    if not words:
        return result
    picks = None
    if call is not None:
        limit, points = _limits(duration)
        lines = '\n'.join(f"{i}|{str(w.get('text', '')).strip()}|{float(w.get('t', 0)):.1f}" for i, w in enumerate(words[:600]))
        try:
            picks = parse(call(PROMPT.format(limit=limit, points=points, gap=MIN_GAP), {'words': lines}), words, duration)
            result['source'] = 'model'
        except Exception as error:  # noqa: BLE001 - any model problem -> the word lists
            result['error'] = f'{type(error).__name__}: {error}'[:200]
            logger.warning('Focus words: model answer not usable (%s); using the word lists', type(error).__name__)
            picks = None
    if picks is None:
        picks = fallback(words, duration)
    result['picks'] = [{'i': p['i'], 't': round(float(words[p['i']].get('t', 0)), 2), 'word': str(words[p['i']].get('text', '')).strip(),
                        'kind': p['kind'], 'why': p.get('why', '')} for p in picks]
    return result


def model_call() -> Optional[Callable[[str, Any], Any]]:
    """The configured text model as call(prompt, data) -> JSON, or None when none is usable."""
    try:
        from backend.core.llm_manager import get_llm_manager
        if not get_llm_manager().get_current_provider_info().get('available'):
            return None
    except Exception:  # noqa: BLE001
        return None
    from backend.services.studio.intelligence import text_json
    return text_json
