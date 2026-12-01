"""Two-stage clip selection (plan 4).

Stage 1 (`moment_signals`) finds candidate moments from cheap local signals: loudness peaks,
shouting, laughter, motion and chat. Stage 2 sends every candidate — its signals and its
transcript lines — to the text model in ONE request, so the model compares the candidates against
each other instead of scoring each in isolation. For every pick it returns:

* start_row — the strongest opening line (a hook that needs no earlier context),
* end_row   — where the payoff / conclusion is finished (after the laugh fades),
* title     — a specific, descriptive title in the transcript's language,
* hook      — a short on-screen hook,
* reason    — why this clip beats the others (names the signal and what happens),
* broll     — 2–4 English words to search stock footage for,
* score / rank.

When the model is unavailable or answers badly, the candidates are still turned into clips from
the signals alone (peak-centred, sentence-snapped, with a title taken from the clip's own
strongest line) — never "the first three minutes". The number of clips follows the source length
(`moment_signals.sensible_count`) or the count the user asked for.

Output rows use the legacy `step4_titles.json` shape, so Studio and the clip database are unchanged.
"""
from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any, Callable, Optional, Sequence

from . import moment_signals as ms

logger = logging.getLogger(__name__)

Row = tuple[float, float, str]

# Short-form lengths per content kind: (min, target_lo, target_hi, max) seconds.
LENGTHS = {
    'stream': (12, 20, 50, 75),
    'gaming': (12, 20, 50, 75),
    'default': (15, 25, 60, 90),
}
# How much context each candidate gets around its peak (lead, tail) seconds.
WINDOWS = {'stream': (30, 35), 'gaming': (30, 35), 'default': (40, 50)}
LOCAL_MAX_CANDIDATES = 10
CLOUD_MAX_CANDIDATES = 16
MAX_ROW_CHARS = 220

PROMPT = (
    'You are the head editor of a short-video channel (TikTok, YouTube Shorts, Reels). '
    'Stage 1 already found candidate moments in a {kind_label} from local signals: '
    'loud = loudness peak, shout = shouting, laugh = laughter, motion = fast action / scene changes, '
    'chat = the live chat exploded. Each candidate has its transcript lines as "row|m:ss|text".\n'
    'Compare ALL candidates against each other and keep the {count_lo}–{count_hi} best ones, best first. '
    'A strong clip has a clear moment people react to (a joke, a fail, a win, a rage, a surprising line, '
    'a clear opinion) and makes sense without the rest of the video. Skip candidates with no real moment.\n'
    'Cut rules (most important):\n'
    '- start_row: the strongest opening line — the hook. Start where the moment grabs attention; '
    'no greetings, filler, or a pronoun whose meaning is in an earlier line. Keep only the setup the payoff needs.\n'
    '- end_row: the line where the payoff or conclusion is finished (after the reaction / laugh fades). '
    'Never end mid-sentence or on the start of a new topic.\n'
    '- Length {min_sec}–{max_sec} s, best {target_lo}–{target_hi} s (row start of start_row to row end of end_row). '
    'Both rows must come from that candidate\'s own lines.\n'
    'For each kept clip give: id (candidate id), start_row, end_row, '
    'title (specific and descriptive, what actually happens, in the transcript\'s language, max 60 characters, '
    'no invented facts, no clickbait words like "insane" unless it is true), '
    'hook (3–7 punchy words for the screen, same language, true to the clip), '
    'reason (one sentence: why this beats the other candidates, naming the signal and the moment), '
    'broll (2–4 plain English words to search stock video that fits the topic, or "" if none fits), '
    'score (0.0–1.0, comparative quality).\n'
    '{extra}'
    'Return only JSON: {{"clips":[{{"id":0,"start_row":0,"end_row":0,"title":"...","hook":"...",'
    '"reason":"...","broll":"...","score":0.0}}]}}'
)

KIND_LABELS = {'stream': 'live stream with a facecam', 'gaming': 'gaming video',
               'default': 'video (talk, podcast or vlog)'}

TRAILING_SMALL = {'the', 'a', 'an', 'to', 'and', 'of', 'in', 'on', 'at', 'for', 'with', 'but', 'or', 'is', 'my', 'your'}
FILLER_START = re.compile(r'^(?:um+|uh+|so+|and|but|like|okay|ok|yeah|well|i mean|you know)\b[\s,]*', re.IGNORECASE)


class MomentFinderError(RuntimeError):
    pass


def _clock(sec: float) -> str:
    sec = int(max(0, sec))
    return f'{sec // 3600}:{sec % 3600 // 60:02d}:{sec % 60:02d}' if sec >= 3600 else f'{sec // 60}:{sec % 60:02d}'


def _kind(clip_type: Optional[str]) -> str:
    # Clip type 6 (commentary) is a stream with a facecam: same lengths and candidate windows.
    return 'stream' if clip_type == 'commentary' else clip_type if clip_type in ('stream', 'gaming') else 'default'


def rows_in(rows: Sequence[Row], start: float, end: float) -> list[int]:
    return [i for i, r in enumerate(rows) if r[1] > start and r[0] < end and r[2]]


def candidate_payload(rows: Sequence[Row], cands: Sequence[ms.Candidate]) -> list[dict[str, Any]]:
    out = []
    for c in cands:
        ids = rows_in(rows, c.start, c.end)
        if not ids:
            continue
        out.append({
            'id': c.id, 'time': f'{_clock(c.start)}–{_clock(c.end)}', 'peak': _clock(c.peak),
            'signal_strength': c.score, 'signals': c.kinds or ['speech'],
            'lines': '\n'.join(f'{i}|{_clock(rows[i][0])}|{rows[i][2][:MAX_ROW_CHARS]}' for i in ids),
        })
    return out


def _clean(text: Any, limit: int) -> str:
    value = re.sub(r'[*_`#]+', '', str(text or '')).strip().strip('"“”')
    return ' '.join(value.split())[:limit]


def _snap_length(rows: Sequence[Row], first: int, last: int, lengths) -> tuple[int, int]:
    """Trim an over-long pick from the end; extend a too-short one forward, then back."""
    min_sec, _lo, _hi, max_sec = lengths
    while last > first and rows[last][1] - rows[first][0] > max_sec * 1.15:
        last -= 1
    while rows[last][1] - rows[first][0] < min_sec and last + 1 < len(rows) and rows[last + 1][1] - rows[first][0] <= max_sec:
        last += 1
    while rows[last][1] - rows[first][0] < min_sec and first > 0 and rows[last][1] - rows[first - 1][0] <= max_sec:
        first -= 1
    return first, last


def parse_picks(raw: Any, rows: Sequence[Row], cands: Sequence[ms.Candidate], lengths) -> list[dict[str, Any]]:
    items = raw.get('clips') if isinstance(raw, dict) else raw
    if not isinstance(items, list):
        raise ValueError('response has no clips list')
    by_id = {c.id: c for c in cands}
    min_sec, _lo, _hi, max_sec = lengths
    picks, used = [], set()
    for rank, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        cand = by_id.get(item.get('id'))
        start_row, end_row = item.get('start_row'), item.get('end_row')
        title = _clean(item.get('title'), 60)
        if cand is None or cand.id in used or not title:
            continue
        if not (isinstance(start_row, int) and isinstance(end_row, int) and 0 <= start_row <= end_row < len(rows)):
            continue
        # Rows must belong to this candidate (a little slack for the payoff running past the window).
        if rows[start_row][1] < cand.start - 10 or rows[end_row][0] > cand.end + 20:
            continue
        length = rows[end_row][1] - rows[start_row][0]
        if length < min_sec * 0.5 or length > max_sec * 2:
            continue  # the model misread the rows
        start_row, end_row = _snap_length(rows, start_row, end_row, lengths)
        try:
            score = max(0.0, min(1.0, float(item.get('score'))))
        except (TypeError, ValueError):
            score = 0.5
        used.add(cand.id)
        picks.append({'candidate': cand, 'start_row': start_row, 'end_row': end_row, 'title': title,
                      'hook': _clean(item.get('hook'), 60) or title, 'reason': _clean(item.get('reason'), 220),
                      'broll': _clean(item.get('broll'), 60), 'score': score, 'rank': rank, 'source': 'two_stage'})
    if items and not picks:
        raise ValueError('no valid clips in response')
    return picks


def _salience(text: str) -> float:
    words = text.split()
    if len(words) < 3:
        return -1.0
    bonus = 4 * len(ms.SHOUT_TEXT.findall(text)) + 3 * len(ms.LAUGH.findall(text)) + 2 * text.count('?')
    return min(len(words), 14) + bonus


def heuristic_title(rows: Sequence[Row], first: int, last: int) -> str:
    """The clip's own strongest line, trimmed: a real quote, not the first two words of the transcript."""
    best = max(range(first, last + 1), key=lambda i: _salience(rows[i][2]), default=first)
    text = ' '.join(rows[best][2].split())
    while (stripped := FILLER_START.sub('', text, count=1)) != text:
        text = stripped
    words = text.strip(' ,.').split()
    if not words:
        return ''
    words = words[:9]
    while len(words) > 3 and words[-1].casefold().strip(',.') in TRAILING_SMALL:
        words.pop()
    short = ' '.join(words).rstrip(' ,.;:')
    return (short[0].upper() + short[1:])[:60]


def signal_picks(rows: Sequence[Row], cands: Sequence[ms.Candidate], lengths, count: int) -> list[dict[str, Any]]:
    """Model-free picks: centre on the signal peak, cut on whole rows, title from the clip's own line."""
    min_sec, lo, hi, max_sec = lengths
    picks = []
    for rank, cand in enumerate(cands):
        ids = rows_in(rows, cand.peak - lo * 0.45, cand.peak + hi * 0.55)
        if not ids:
            continue
        first, last = _snap_length(rows, ids[0], ids[-1], lengths)
        reason = ('Signal peak at ' + _clock(cand.peak) + ': ' + (', '.join(cand.kinds) if cand.kinds else 'speech')
                  + ' (picked without a text model)')
        picks.append({'candidate': cand, 'start_row': first, 'end_row': last,
                      'title': heuristic_title(rows, first, last) or f'Moment at {_clock(cand.peak)}',
                      'hook': '', 'reason': reason, 'broll': '', 'score': cand.score, 'rank': rank, 'source': 'signals'})
        if len(picks) >= count:
            break
    return picks


TITLE_PROMPT = (
    'You title short clips cut from a {kind_label}. Each clip has its transcript lines as "row|m:ss|text" '
    'and the signals that found it. For every clip write: id, title (specific and descriptive, what actually '
    "happens, in the transcript's language,"
    ' max 60 characters, no invented facts), hook (3–7 punchy words, same '
    'language), reason (one sentence: why this moment is worth posting, naming the signal), broll (2–4 plain English '
    'words for stock video, or ""). Return only JSON: {{"clips":[{{"id":0,"title":"...","hook":"...","reason":"...","broll":"..."}}]}}'
)


def fill_titles(call, rows: Sequence[Row], picks: list[dict[str, Any]], kind: str) -> int:
    """One short model call that titles the clips the signals added (the model kept fewer than asked)."""
    todo = [p for p in picks if p['source'] == 'signals']
    if call is None or not todo:
        return 0
    payload = {'clips': [{'id': n, 'signals': p['candidate'].kinds or ['speech'],
                          'lines': '\n'.join(f'{i}|{_clock(rows[i][0])}|{rows[i][2][:MAX_ROW_CHARS]}'
                                             for i in range(p['start_row'], p['end_row'] + 1))}
                         for n, p in enumerate(todo)]}
    try:
        raw = call(TITLE_PROMPT.format(kind_label=KIND_LABELS[kind]), payload)
    except Exception as error:  # noqa: BLE001 - signal titles stay
        logger.info('Title fill skipped: %s', type(error).__name__)
        return 0
    items = raw.get('clips') if isinstance(raw, dict) else raw
    done = 0
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict) or not isinstance(item.get('id'), int) or not 0 <= item['id'] < len(todo):
            continue
        title = _clean(item.get('title'), 60)
        if not title:
            continue
        pick = todo[item['id']]
        pick.update(title=title, hook=_clean(item.get('hook'), 60) or title,
                    reason=_clean(item.get('reason'), 220) or pick['reason'], broll=_clean(item.get('broll'), 60))
        done += 1
    return done


def _distinct(picks: list[dict[str, Any]], rows: Sequence[Row]) -> list[dict[str, Any]]:
    kept: list[dict[str, Any]] = []
    for pick in picks:
        s, e = rows[pick['start_row']][0], rows[pick['end_row']][1]
        overlap = False
        for other in kept:
            os_, oe = rows[other['start_row']][0], rows[other['end_row']][1]
            shared = min(e, oe) - max(s, os_)
            if shared > 0.4 * min(e - s, oe - os_):
                overlap = True
                break
        if not overlap:
            kept.append(pick)
    return kept


def to_titled(picks: Sequence[dict[str, Any]], rows: Sequence[Row], max_sec: Optional[float] = None) -> list[dict[str, Any]]:
    from .quality import to_srt_time
    out = []
    for n, pick in enumerate(sorted(picks, key=lambda p: rows[p['start_row']][0]), 1):
        start, end = rows[pick['start_row']][0], rows[pick['end_row']][1]
        if max_sec:
            # One transcript line can be a minute long (music, crowd); never let it stretch a clip.
            end = min(end, start + max_sec * 1.15)
        cand = pick['candidate']
        out.append({
            'id': str(n), 'start_time': to_srt_time(start), 'end_time': to_srt_time(end),
            'start_time_seconds': round(start, 3), 'end_time_seconds': round(end, 3),
            'outline': pick['title'], 'content': [pick['reason']] if pick['reason'] else [],
            'chunk_index': 0, 'final_score': round(pick['score'], 3), 'recommend_reason': pick['reason'],
            'generated_title': pick['title'], 'hook_title': pick['hook'], 'broll_query': pick['broll'],
            'signals': cand.kinds, 'signal_strength': cand.score, 'rank': pick['rank'] + 1,
            'score_source': pick['source'],
        })
    return out


def find(srt_entries: Sequence[dict[str, Any]], call: Optional[Callable[[str, dict], Any]], *,
         video: Optional[Path] = None, clip_type: Optional[str] = None, requested_count: Optional[int] = None,
         metadata_dir: Optional[Path] = None, local_model: bool = False, extra_guidance: str = '',
         signals: Optional[ms.Signals] = None) -> list[dict[str, Any]]:
    """Titled clips from the two stages. Raises MomentFinderError when there is nothing to cut."""
    from .quality import to_seconds
    rows: list[Row] = []
    for e in srt_entries:
        text = str(e.get('text') or '').strip()
        if text:
            rows.append((to_seconds(e['start_time']), to_seconds(e['end_time']), text))
    rows.sort()
    if not rows:
        raise MomentFinderError('no transcript lines')
    kind = _kind(clip_type)
    lengths = LENGTHS[kind]
    start = rows[0][0]
    duration = rows[-1][1] - start
    if signals is None:
        signals = ms.build(rows, video=video, start=max(0.0, start - 1), duration=duration + 2)
    count = ms.sensible_count(duration, requested_count)
    limit = min(LOCAL_MAX_CANDIDATES if local_model else CLOUD_MAX_CANDIDATES, max(count * 2 + 2, 6))
    lead, tail = WINDOWS[kind]
    cands = ms.candidates(signals, kind, limit=limit, lead=lead, tail=tail,
                          spacing=max(lengths[1], min(ms.PEAK_SPACING_SEC, duration / max(count, 1) / 2)))
    if not cands:
        raise MomentFinderError('no candidate moments')
    payload_cands = candidate_payload(rows, cands)
    picks: list[dict[str, Any]] = []
    model_error = ''
    if call is not None and payload_cands:
        prompt = PROMPT.format(kind_label=KIND_LABELS[kind], count_lo=max(1, count - 1), count_hi=count + 1,
                               min_sec=lengths[0], max_sec=lengths[3], target_lo=lengths[1], target_hi=lengths[2],
                               extra=(extra_guidance.strip() + '\n') if extra_guidance.strip() else '')
        payload: dict[str, Any] = {'candidates': payload_cands}
        for attempt in range(2):
            try:
                picks = parse_picks(call(prompt, payload), rows, cands, lengths)
                break
            except Exception as error:  # noqa: BLE001 - one retry with the reason, then signals only
                model_error = f'{type(error).__name__}: {error}'[:300]
                logger.warning('Moment finder stage 2 rejected (attempt %d): %s', attempt + 1, model_error)
                payload = {**payload, 'previous_error': f'Your last answer was not usable: {error}. Follow the format exactly.'}
    if not picks:
        picks = signal_picks(rows, cands, lengths, count)
    picks = _distinct(picks, rows)
    # Keep the model's order (best first); top up from the signals if the model kept too few.
    if len(picks) < min(count, len(cands)) and any(p['source'] == 'two_stage' for p in picks):
        taken = {p['candidate'].id for p in picks}
        extra = signal_picks(rows, [c for c in cands if c.id not in taken], lengths, count - len(picks))
        picks = _distinct(picks + [{**p, 'rank': len(picks) + i} for i, p in enumerate(extra)], rows)
    picks = picks[:max(count, 1)]
    if not picks:
        raise MomentFinderError('no usable clips')
    fill_titles(call, rows, picks, kind)
    titled = to_titled(picks, rows, max_sec=lengths[3])
    if metadata_dir is not None:
        _save(Path(metadata_dir), titled, signals, cands, kind, count, model_error)
    logger.info('Moment finder: %d candidates, %d clips (%s), kind=%s', len(cands), len(titled),
                titled[0]['score_source'], kind)
    return titled


def _save(folder: Path, titled, signals: ms.Signals, cands, kind: str, count: int, model_error: str) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    report = {'kind': kind, 'target_count': count, 'signals': signals.summary(),
              'candidates': [c.to_dict() for c in cands], 'picked': len(titled),
              'sources': {name: sum(1 for c in titled if c['score_source'] == name) for name in ('two_stage', 'signals')},
              # The last rejected model answer (a later retry may still have succeeded).
              'model_error': model_error}
    (folder / 'moment_candidates.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    for name in ('step3_all_scored.json', 'step4_titles.json'):
        (folder / name).write_text(json.dumps(titled, ensure_ascii=False, indent=2), encoding='utf-8')
