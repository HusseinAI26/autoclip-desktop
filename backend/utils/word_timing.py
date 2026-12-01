"""Validated ASR word timing tied to the exact subtitle file.

SRT has only sentence timing. Keep ASR words in a sidecar; edits invalidate it
rather than silently using old timings for different or translated text.
"""
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile


def sidecar_path(srt: Path) -> Path:
    return srt.with_suffix('.words.json')


def _normalized(text):
    return ''.join(text.split())


def _number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def valid_words(segment):
    """Reject partial text, missing times, reversed/overlapping words and NaNs."""
    try:
        start, end = segment['start'], segment['end']
        words = segment['words']
        if not (_number(start) and _number(end) and 0 <= start < end and words):
            return False
        last = start
        for word in words:
            a, b = word['start'], word['end']
            if not (_number(a) and _number(b) and start <= a < b <= end and a >= last):
                return False
            if not isinstance(word['text'], str) or not word['text'].strip():
                return False
            last = b
        return _normalized(''.join(w['text'] for w in words)) == _normalized(segment['text'])
    except (KeyError, TypeError, AttributeError):
        return False


MIN_WORD = 0.001


def monotonic_words(segment):
    """E7: make ASR word times usable instead of discarding the whole file.

    Whisper often emits a word that starts a few ms before the previous one ends, or just
    outside its sentence. Clamp every word into the sentence and push it after the previous
    word. Text, NaNs and missing fields are left alone, so valid_words still rejects those.
    """
    try:
        start, end, words = segment['start'], segment['end'], segment['words']
        if not (_number(start) and _number(end) and start < end and isinstance(words, list)):
            return segment
        fixed, last = [], start
        for word in words:
            a, b = word['start'], word['end']
            if not (_number(a) and _number(b)) or b < a:  # a reversed word is garbage, not jitter
                return segment
            a = min(max(a, last), end)
            b = min(max(b, a), end)
            if b - a < MIN_WORD:
                b = min(a + MIN_WORD, end)
            if b <= a:  # no room left at the sentence end: leave it for valid_words to reject
                return segment
            fixed.append({**word, 'start': a, 'end': b})
            last = fixed[-1]['end']
        return {**segment, 'words': fixed}
    except (KeyError, TypeError, AttributeError):
        return segment


def write_word_timing(srt: Path, segments, language=None, source='faster-whisper'):
    if source not in {'faster-whisper', 'sensevoice', 'arabic-hq'}:
        raise ValueError('Unsupported ASR word timing source')
    fixed = [monotonic_words(s) for s in segments if s.get('text', '').strip()]
    # A bad segment keeps sentence captions usable, but must not become karaoke. Plan 3: only
    # that line falls back to plain captions; one bad line no longer drops karaoke for the clip.
    good = [segment for segment in fixed if valid_words(segment)]
    if not good:
        raise ValueError('Invalid ASR word timing')
    payload = {'schema_version': 1, 'source': source, 'language': language,
               'srt_sha256': hashlib.sha256(srt.read_bytes()).hexdigest(), 'segments': good}
    target = sidecar_path(srt)
    fd, temporary = tempfile.mkstemp(prefix=target.name+'.', suffix='.tmp', dir=target.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as stream:
            json.dump(payload, stream, ensure_ascii=False, allow_nan=False)
        os.replace(temporary, target)
    finally:
        Path(temporary).unlink(missing_ok=True)


def load_word_timing(srt: Path):
    """Return only complete, unchanged source captions; otherwise safe fallback."""
    try:
        payload = json.loads(sidecar_path(srt).read_text(encoding='utf-8'))
        if payload.get('schema_version') != 1 or payload.get('source') not in {'faster-whisper', 'sensevoice', 'arabic-hq'}:
            return None
        if payload.get('srt_sha256') != hashlib.sha256(srt.read_bytes()).hexdigest():
            return None
        segments = payload['segments']
        if not isinstance(segments, list) or not segments or not all(valid_words(s) for s in segments):
            return None
        return segments
    except (OSError, ValueError, TypeError, KeyError, AttributeError):
        return None


# Plan 3: one caption line must stay short on screen. Whisper returns whole
# sentences (seen up to 93 s with long silences inside); cut them by word timing.
MAX_LINE_SECONDS = 2.5
MAX_LINE_WORDS = 7
MAX_LINE_CHARS = 32
PAUSE_SPLIT = 0.6
MAX_WORD_SECONDS = 1.5
_SENTENCE_END = ('.', '!', '?', '…', '。', '！', '？', '؟')


def _tight_words(words):
    """Whisper stretches a word over the silence after it; keep each word short."""
    out = []
    for i, word in enumerate(words):
        a, b = float(word['start']), float(word['end'])
        nxt = float(words[i + 1]['start']) if i + 1 < len(words) else None
        if b - a > MAX_WORD_SECONDS:
            # a long word is usually silence before (DTW snaps the start early) or after it
            if nxt is not None and nxt - b < 0.05:
                a = b - MAX_WORD_SECONDS
            else:
                b = a + MAX_WORD_SECONDS
        if out and a < out[-1]['end']:
            a = out[-1]['end']
        if b - a < MIN_WORD:  # Whisper sometimes returns a zero-length word
            b = a + MIN_WORD
        out.append({**word, 'start': a, 'end': b})
    return out


def split_cues(segments, max_seconds=MAX_LINE_SECONDS, max_words=MAX_LINE_WORDS, max_chars=MAX_LINE_CHARS):
    """Return caption lines no longer than ``max_seconds`` each.

    Segments with word timing are cut at pauses, sentence ends and size limits; each
    line keeps its own words so karaoke stays exact. Segments without words are split
    evenly by text so no line hangs on screen for half a minute.
    """
    lines = []
    for segment in segments or []:
        text = (segment.get('text') or '').strip()
        if not text:
            continue
        words = [w for w in (segment.get('words') or []) if (w.get('text') or '').strip()
                 and _number(w.get('start')) and _number(w.get('end')) and w['end'] >= w['start']]
        if words and _normalized(''.join(w['text'] for w in words)) == _normalized(text):
            current = []
            for word in _tight_words(words):
                if current:
                    gap = word['start'] - current[-1]['end']
                    span = word['end'] - current[0]['start']
                    size = len(''.join(w['text'] for w in current + [word]).strip())
                    ends = current[-1]['text'].strip().endswith(_SENTENCE_END)
                    if gap >= PAUSE_SPLIT or span > max_seconds or len(current) >= max_words or size > max_chars or ends:
                        lines.append(current)
                        current = []
                current.append(word)
            if current:
                lines.append(current)
            continue
        start, end = float(segment.get('start') or 0), float(segment.get('end') or 0)
        if end - start <= max_seconds or end <= start:
            lines.append({'start': start, 'end': end, 'text': text})
            continue
        tokens = text.split() if ' ' in text else list(text)
        joiner = ' ' if ' ' in text else ''
        pieces = max(math.ceil((end - start) / max_seconds), math.ceil(len(tokens) / max_words))
        pieces = max(1, min(pieces, len(tokens)))
        per = (end - start) / pieces
        size = math.ceil(len(tokens) / pieces)
        for i in range(pieces):
            chunk = tokens[i * size:(i + 1) * size]
            if chunk:
                lines.append({'start': start + i * per, 'end': start + (i + 1) * per, 'text': joiner.join(chunk)})
    result = []
    for line in lines:
        if isinstance(line, dict):
            result.append(line)
            continue
        joined = ''.join(w['text'] for w in line).strip()
        first, last = line[0]['start'], line[-1]['end']
        result.append({'start': first, 'end': last, 'text': joined,
                       'words': [{'text': w['text'], 'start': w['start'], 'end': w['end']} for w in line]})
    return result
