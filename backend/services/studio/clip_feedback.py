"""Plan 7: learn from the clips the user keeps (downloads or posts) and removes ("Not for me").

Each choice is one line in ``<data>/clip-feedback.jsonl`` with the clip's plain features: length,
clip type, the signals that found the moment (loud, shout, laugh, motion, chat) and the title
style. After a few choices the clip finder gets one short guidance line ("this creator keeps
clips of about 18-30 s with laughter or shouting; removed clips were often long talk"), so the
next sets lean toward what this creator actually uses. Reset in Settings forgets everything.
"""
from __future__ import annotations

import json
import statistics
import threading
import time
from pathlib import Path
from typing import Any

MIN_EVENTS = 4
_lock = threading.Lock()
SIGNAL_WORDS = {'loud': 'loud moments', 'shout': 'shouting', 'laugh': 'laughter', 'motion': 'fast action',
                'chat': 'chat reactions', 'speech': 'plain talk'}


def path() -> Path:
    from backend.core.path_utils import get_data_directory
    return get_data_directory() / 'clip-feedback.jsonl'


def _signals_for(project_id: str, draft: dict) -> list[str]:
    """Signals of the picked moment that overlaps this draft most (from the finder's own file)."""
    from backend.services.studio import store
    try:
        picks = json.loads((store.directory(project_id) / 'metadata' / 'step4_titles.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return []
    scenes = draft.get('scenes') or []
    if not scenes:
        return []
    a, b = float(scenes[0]['start']), float(scenes[-1]['end'])
    best, share = [], 0.
    for pick in picks if isinstance(picks, list) else []:
        try:
            s, e = float(pick.get('start_time_seconds')), float(pick.get('end_time_seconds'))
        except (TypeError, ValueError):
            continue
        overlap = max(0., min(b, e) - max(a, s))
        if overlap > share:
            best, share = list(pick.get('signals') or []), overlap
    return [str(x) for x in best if str(x) in SIGNAL_WORDS] or (['speech'] if share > 0 else [])


def record(project_id: str, draft: dict, action: str) -> dict[str, Any]:
    if action not in ('kept', 'removed'):
        raise ValueError('Unknown clip feedback')
    scenes = draft.get('scenes') or []
    options = draft.get('generation_options') or {}
    # One opinion per clip: its platform versions (TikTok, Shorts, 16:9) share the same scenes.
    clip = f"{scenes[0]['start']}-{scenes[-1]['end']}" if scenes else draft.get('id')
    entry = {
        'at': int(time.time()), 'action': action, 'project': project_id, 'draft': draft.get('id'), 'clip': clip,
        'duration': round(sum(float(s['end']) - float(s['start']) for s in scenes), 2),
        'clip_type': options.get('clip_type') or 'default', 'title_style': options.get('title_style'),
        'signals': _signals_for(project_id, draft),
    }
    target = path()
    target.parent.mkdir(parents=True, exist_ok=True)
    with _lock:
        # One opinion per clip: a later choice replaces an earlier one.
        rows = [row for row in _read() if not (row.get('project') == project_id and (row.get('clip') or row.get('draft')) == clip)]
        rows.append(entry)
        target.write_text(''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in rows[-500:]), encoding='utf-8')
    return entry


def _read() -> list[dict[str, Any]]:
    try:
        lines = path().read_text(encoding='utf-8').splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict) and row.get('action') in ('kept', 'removed'):
            out.append(row)
    return out


def summary() -> dict[str, Any]:
    rows = _read()
    kept = [r for r in rows if r['action'] == 'kept']
    removed = [r for r in rows if r['action'] == 'removed']
    result: dict[str, Any] = {'kept': len(kept), 'removed': len(removed), 'ready': len(rows) >= MIN_EVENTS and len(kept) >= 2,
                              'length': None, 'liked': [], 'disliked': []}
    if len(kept) >= 2:
        lengths = sorted(r['duration'] for r in kept if r.get('duration'))
        if lengths:
            q = statistics.quantiles(lengths, n=4) if len(lengths) >= 4 else [lengths[0], statistics.median(lengths), lengths[-1]]
            result['length'] = [round(max(5., q[0])), round(max(q[0] + 5, q[-1]))]
    counts: dict[str, list[int]] = {}
    for row in rows:
        for signal in row.get('signals') or []:
            counts.setdefault(signal, [0, 0])[0 if row['action'] == 'kept' else 1] += 1
    for signal, (k, r) in sorted(counts.items()):
        if k + r < 2:
            continue
        rate = k / (k + r)
        if rate >= .65:
            result['liked'].append(signal)
        elif rate <= .35:
            result['disliked'].append(signal)
    return result


def guidance() -> str:
    """One prompt line for the clip finder, or '' until there are enough choices."""
    info = summary()
    if not info['ready']:
        return ''
    parts = []
    if info['length']:
        parts.append(f"keeps clips of about {info['length'][0]}-{info['length'][1]} s")
    if info['liked']:
        parts.append('likes ' + ', '.join(SIGNAL_WORDS[s] for s in info['liked']))
    if info['disliked']:
        parts.append('usually removes clips found by ' + ', '.join(SIGNAL_WORDS[s] for s in info['disliked']))
    if not parts:
        return ''
    return 'Learned from this creator\'s own choices: ' + '; '.join(parts) + '. Prefer candidates that match.'


def reset() -> dict[str, Any]:
    with _lock:
        path().unlink(missing_ok=True)
    return summary()
