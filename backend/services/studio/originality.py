"""Plan 7: an originality check before posting, after YouTube's and Meta's rules (2025).

YouTube (reused / inauthentic content): reused material is fine when viewers can see a meaningful
difference — the creator is visible, comments, or clearly adds to it; minimal changes are not, even
with permission. Meta (unoriginal content): reposts without meaningful enhancements (editing,
voiceover, commentary) lose reach and monetization; reactions and commentary are fine.

This is guidance, not a verdict: each clip gets plain checks the user can act on before posting.
"""
from __future__ import annotations

from typing import Any

YOUTUBE_RULES = 'https://support.google.com/youtube/answer/1311392'
META_RULES = 'https://techcrunch.com/2025/07/14/following-youtube-meta-announces-crackdown-on-unoriginal-facebook-content'

SPEECH_GOOD = .35  # share of the clip with someone talking
UNCUT_LIMIT = 60.0  # one stretch of the source without any change of picture
OVERLAP_LIMIT = .5


def _duration(draft: dict) -> float:
    return sum(max(0., float(s['end']) - float(s['start'])) for s in draft.get('scenes') or [])


def _speech_share(draft: dict, words: list[dict]) -> float:
    total = _duration(draft)
    if total <= 0 or not words:
        return 0.
    spoken = 0.
    for scene in draft.get('scenes') or []:
        a, b = float(scene['start']), float(scene['end'])
        for word in words:
            ws, we = float(word.get('start', 0)), float(word.get('end', 0))
            if we > a and ws < b:
                spoken += min(we, b) - max(ws, a)
    return min(1., spoken / total)


def _overlap(a: dict, b: dict) -> float:
    shared = 0.
    for x in a.get('scenes') or []:
        for y in b.get('scenes') or []:
            shared += max(0., min(float(x['end']), float(y['end'])) - max(float(x['start']), float(y['start'])))
    return shared / max(1e-6, min(_duration(a), _duration(b)))


def check(draft: dict, others: list[dict], words: list[dict]) -> dict[str, Any]:
    """Checks for one draft. `others` are the other drafts of the same set (for repeats)."""
    options = draft.get('generation_options') or {}
    layout = draft.get('clip_layout') or ''
    edits = []
    if draft.get('subtitles') and (options.get('captions', True)):
        edits.append('captions')
    if (draft.get('hook') or '').strip() and draft.get('title_visible', True):
        edits.append('hook text')
    if layout in ('stream_facecam', 'gaming_facecam', 'commentary_cam', 'speaker'):
        edits.append('new layout')
    if draft.get('color_filter') not in (None, 'original'):
        edits.append('colour look')
    if len(draft.get('scenes') or []) > 1:
        edits.append('cuts')
    if draft.get('media_layers') or draft.get('text_layers'):
        edits.append('stickers or text')
    if layout == 'commentary_cam':
        edits.append('zooms and arrows')
    speech = _speech_share(draft, words)
    visible = layout in ('stream_facecam', 'gaming_facecam', 'commentary_cam') and bool(draft.get('facecam_region'))
    longest = max((float(s['end']) - float(s['start']) for s in draft.get('scenes') or []), default=0.)
    repeat = max((_overlap(draft, other) for other in others), default=0.)
    checks = [
        {'id': 'voice', 'ok': speech >= SPEECH_GOOD, 'title': 'Your voice or commentary',
         'detail': f'Someone talks for {round(speech * 100)}% of the clip.' if speech >= SPEECH_GOOD
         else 'Little or no talking. Add your commentary or a voice-over; both platforms count it as your own work.'},
        {'id': 'visible', 'ok': visible, 'title': 'You on camera',
         'detail': 'Your facecam is in the clip.' if visible
         else 'No facecam layout. Stream, Gaming or Commentary layouts show you, which YouTube names as a meaningful difference.'},
        {'id': 'edits', 'ok': len(edits) >= 2, 'title': 'Edits you added',
         'detail': ('Added: ' + ', '.join(edits) + '.') if edits else 'Nothing added on top of the source. Turn on captions or the hook, or pick a look.'},
        {'id': 'uncut', 'ok': longest <= UNCUT_LIMIT, 'title': 'No long uncut stretch',
         'detail': f'The longest uncut part is {round(longest)} s.' if longest <= UNCUT_LIMIT
         else f'{round(longest)} s of the source play without any change. Shorten it or add cuts.'},
        {'id': 'repeat', 'ok': repeat <= OVERLAP_LIMIT, 'title': 'Not a repeat of another clip',
         'detail': 'Different from the other clips in this set.' if repeat <= OVERLAP_LIMIT
         else f'{round(repeat * 100)}% of it is also in another clip of this set. Post only one of them.'},
    ]
    passed = sum(1 for item in checks if item['ok'])
    level = 'good' if passed >= 4 and checks[0]['ok'] or passed == 5 else 'check' if passed >= 3 else 'risky'
    return {'level': level, 'passed': passed, 'total': len(checks), 'checks': checks,
            'rules': {'youtube': YOUTUBE_RULES, 'meta': META_RULES}}


def project_report(project_id: str) -> dict[str, Any]:
    """Checks for every finished-clip draft of a project (manual and automatic)."""
    from backend.services.studio import store
    from backend.utils.word_timing import load_word_timing
    data = store.read(project_id)
    drafts = [d for d in data.get('drafts') or [] if d.get('origin') != 'analysis-candidate']
    segments = load_word_timing(store.directory(project_id) / 'metadata' / 'input.srt') or []
    words = [w for s in segments for w in s.get('words') or []]
    out = {}
    for draft in drafts:
        # Platform versions of the same clip share their scenes; only other clips count as repeats.
        others = [d for d in drafts if d is not draft and d.get('scenes') != draft.get('scenes')]
        out[draft['id']] = check(draft, others, words)
    return out
