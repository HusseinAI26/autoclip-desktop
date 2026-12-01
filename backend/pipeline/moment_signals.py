"""Stage 1 of clip selection (plan 4): cheap signals that find candidate moments.

Text-only selection missed what makes a stream clip work: the streamer shouting, people
laughing, the chat exploding, a burst of action. These curves are computed once per source at
one-second resolution, each normalised inside the video itself, and combined with weights that
depend on the kind of content (stream / gaming vs. talk):

* loudness  — RMS level per second from ffmpeg; robust z-score against the video's own median.
* shout     — loudness far above normal while someone is talking, or shouted text ("!!", CAPS).
* laugh     — laughter in the transcript ("haha", "lol", "[laughter]", "ههه", "哈哈" …).
* motion    — scene-change density from ffmpeg's scene score (fast action, cuts, explosions).
* chat      — messages per second from a saved live-chat replay, shifted 8 s back because
              viewers react after the moment (arXiv 1910.12201 / 2407.12002).

`candidates()` turns the combined curve into peaks with a time window around each one. The
second stage (`moment_finder`) lets the text model compare those candidates against each other.
Everything here is local and model-free; any signal that cannot be computed is simply absent.
"""
from __future__ import annotations

import json
import logging
import math
import re
import subprocess
from array import array
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable, Optional, Sequence

logger = logging.getLogger(__name__)

SAMPLE_RATE = 4000          # enough to measure speech/shout energy; keeps a 13-min source ~3 M samples
CHAT_SHIFT_SEC = 8.0        # chat reacts after the moment
PEAK_SPACING_SEC = 30.0     # two candidates closer than this are the same moment
MAX_SOURCE_SEC = 4 * 3600   # never decode more than this for signals

LAUGH = re.compile(r"(\b(?:ha){2,}h?\b|\bhe(?:he)+\b|\blo+l\b|\blmf?ao+\b|\brofl\b|\bxd+\b|"
                   r"\[(?:laugh|laughter|laughing)[^\]]*\]|\((?:laugh|laughs|laughing|laughter)[^)]*\)|"
                   r"ه{3,}|哈{2,}|呵{2,}|ww{2,}|笑|\bja(?:ja)+\b|\bk{4,}\b|😂|🤣)", re.IGNORECASE)
SHOUT_TEXT = re.compile(r"(!{2,}|！{2,}|\b[A-Z]{4,}\b|\b(?:oh my god|omg|no way|what the|let'?s go+|yes+!|wtf)\b)",
                        re.IGNORECASE)

# Weights per content kind. Stream/gaming lean on non-verbal signals; talk leans on the words.
WEIGHTS = {
    'stream': {'loud': 1.0, 'shout': 1.4, 'laugh': 1.3, 'motion': 0.7, 'chat': 1.5, 'speech': 0.3},
    'gaming': {'loud': 1.0, 'shout': 1.2, 'laugh': 1.0, 'motion': 1.1, 'chat': 1.5, 'speech': 0.2},
    'default': {'loud': 0.6, 'shout': 0.8, 'laugh': 1.2, 'motion': 0.3, 'chat': 1.2, 'speech': 0.8},
}


@dataclass
class Signals:
    duration: float
    offset: float = 0.0                       # absolute time of index 0
    curves: dict[str, list[float]] = field(default_factory=dict)   # name -> per-second 0..1

    def kinds_at(self, second: int, threshold: float = 0.45) -> list[str]:
        out = []
        for name, curve in self.curves.items():
            if name == 'speech':
                continue
            window = curve[max(0, second - 3): second + 4]
            if window and max(window) >= threshold:
                out.append(name)
        return out

    def summary(self) -> dict[str, Any]:
        return {name: round(sum(1 for v in curve if v >= 0.55) / max(1, len(curve)), 3)
                for name, curve in self.curves.items()}


@dataclass
class Candidate:
    id: int
    peak: float
    start: float
    end: float
    score: float
    kinds: list[str]

    def to_dict(self) -> dict[str, Any]:
        return {'id': self.id, 'peak': round(self.peak, 2), 'start': round(self.start, 2), 'end': round(self.end, 2),
                'score': round(self.score, 3), 'signals': self.kinds}


# ---------------------------------------------------------------------------
# curve helpers (pure)
# ---------------------------------------------------------------------------

def _median(values: Sequence[float]) -> float:
    ordered = sorted(values)
    if not ordered:
        return 0.0
    mid = len(ordered) // 2
    return ordered[mid] if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2


def robust_z(values: Sequence[float]) -> list[float]:
    """(x - median) / (1.4826 * MAD); 0 for a flat curve."""
    if not values:
        return []
    med = _median(values)
    mad = _median([abs(v - med) for v in values]) * 1.4826
    if mad < 1e-6:
        spread = (max(values) - min(values)) or 1.0
        return [(v - med) / spread * 3 for v in values]
    return [(v - med) / mad for v in values]


def squash(z: float, at: float = 2.5) -> float:
    """Map a z-score to 0..1 (0 at or below normal, ~0.76 at `at`)."""
    if z <= 0:
        return 0.0
    return 1 - math.exp(-z / at * 1.4)


def smooth(curve: Sequence[float], radius: int = 2) -> list[float]:
    out = []
    for i in range(len(curve)):
        window = curve[max(0, i - radius): i + radius + 1]
        out.append(sum(window) / len(window))
    return out


def spread_events(times: Iterable[float], duration: float, offset: float = 0.0, *, shift: float = 0.0,
                  radius: int = 2) -> list[float]:
    """Per-second event density (0..1, normalised to the video's own busiest second)."""
    n = max(1, int(math.ceil(duration)))
    counts = [0.0] * n
    for t in times:
        i = int(t - offset - shift)
        if 0 <= i < n:
            counts[i] += 1
    dens = smooth(counts, radius)
    top = max(dens) if dens else 0
    if top <= 0:
        return [0.0] * n
    z = robust_z(dens)
    return [min(1.0, squash(v, 2.0)) for v in z]


# ---------------------------------------------------------------------------
# sources
# ---------------------------------------------------------------------------

def _run(cmd: list[str], timeout: float, *, binary: bool = False):
    from backend.services import render_limits
    cmd, priority = render_limits.low_priority(cmd)
    if binary:
        return subprocess.run(cmd, capture_output=True, timeout=timeout, check=False, **priority)
    return subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace',
                          timeout=timeout, check=False, **priority)


def loudness_db(video: Path, start: float = 0.0, duration: Optional[float] = None) -> list[float]:
    """RMS level (dBFS) for every second of the audio, decoded at 4 kHz mono."""
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    cmd = [get_ffmpeg_path(), '-hide_banner', '-nostats', '-loglevel', 'error']
    if start > 0:
        cmd += ['-ss', f'{start:.3f}']
    cmd += ['-i', str(video)]
    if duration:
        cmd += ['-t', f'{min(duration, MAX_SOURCE_SEC):.3f}']
    cmd += ['-vn', '-ac', '1', '-ar', str(SAMPLE_RATE), '-f', 's16le', '-']
    try:
        done = _run(cmd, timeout=600, binary=True)
    except (OSError, subprocess.SubprocessError) as error:
        logger.info('Loudness signal unavailable: %s', type(error).__name__)
        return []
    pcm = array('h')
    raw = done.stdout or b''
    pcm.frombytes(raw[: len(raw) - len(raw) % 2])
    out = []
    for i in range(0, len(pcm), SAMPLE_RATE):
        chunk = pcm[i:i + SAMPLE_RATE]
        if len(chunk) < SAMPLE_RATE // 4:
            break
        energy = sum(s * s for s in chunk) / len(chunk)
        out.append(10 * math.log10(energy / (32768.0 ** 2)) if energy > 0 else -96.0)
    return out


def scene_times(video: Path, start: float = 0.0, duration: Optional[float] = None, threshold: float = 0.3) -> list[float]:
    """Times of strong picture changes (ffmpeg scene score at 2 fps, small frames)."""
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    cmd = [get_ffmpeg_path(), '-hide_banner', '-nostats']
    if start > 0:
        cmd += ['-ss', f'{start:.3f}']
    # Key frames only, dropped before decoding (-discard works for AV1 too; -skip_frame did not):
    # decoding every frame of the 13-minute 1080p60 AV1 sample took 111 s, this takes ~1 s.
    cmd += ['-discard', 'nokey', '-i', str(video)]
    if duration:
        cmd += ['-t', f'{min(duration, MAX_SOURCE_SEC):.3f}']
    cmd += ['-an', '-vf', f"scale=160:-2,select='gt(scene\\,{threshold})',showinfo", '-fps_mode', 'passthrough',
            '-f', 'null', '-']
    try:
        log = _run(cmd, timeout=900).stderr or ''
    except (OSError, subprocess.SubprocessError) as error:
        logger.info('Motion signal unavailable: %s', type(error).__name__)
        return []
    times = []
    for line in log.splitlines():
        if 'pts_time:' in line:
            try:
                times.append(start + float(line.split('pts_time:')[1].split()[0]))
            except (IndexError, ValueError):
                continue
    return times


def chat_times(video: Path) -> list[float]:
    """Message times from a live-chat replay saved next to the source (yt-dlp *.live_chat.json / chat.json)."""
    folder = Path(video).parent
    files = [*folder.glob('*.live_chat.json'), *folder.glob('live_chat.json'), *folder.glob('chat.json')]
    times: list[float] = []
    for path in files[:1]:
        try:
            with path.open(encoding='utf-8') as stream:
                for line in stream:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        item = json.loads(line)
                    except ValueError:
                        continue
                    t = _chat_time(item)
                    if t is not None:
                        times.append(t)
        except OSError:
            continue
    return times


def _chat_time(item: Any) -> Optional[float]:
    if not isinstance(item, dict):
        return None
    for key in ('time', 'offset', 'content_offset_seconds', 'timestamp_sec'):
        if isinstance(item.get(key), (int, float)):
            return float(item[key])
    replay = item.get('replayChatItemAction') or {}
    offset = replay.get('videoOffsetTimeMsec')
    if offset is not None:
        try:
            return float(offset) / 1000
        except (TypeError, ValueError):
            return None
    return None


def text_events(rows: Sequence[tuple[float, float, str]]) -> tuple[list[float], list[float], list[float]]:
    """(laugh times, shouted-text times, per-row speech rate samples as (time) repeated by words)."""
    laughs, shouts, words = [], [], []
    for start, end, text in rows:
        mid = (start + end) / 2
        laughs.extend([mid] * len(LAUGH.findall(text)))
        shouts.extend([mid] * len(SHOUT_TEXT.findall(text)))
        count = len(text.split()) or max(1, len(text) // 3)
        span = max(end - start, 0.5)
        for k in range(count):
            words.append(start + span * (k + 0.5) / count)
    return laughs, shouts, words


# ---------------------------------------------------------------------------
# assembly
# ---------------------------------------------------------------------------

def build(rows: Sequence[tuple[float, float, str]], *, video: Optional[Path] = None, start: float = 0.0,
          duration: Optional[float] = None, loud_db: Optional[list[float]] = None,
          scenes: Optional[list[float]] = None, chat: Optional[list[float]] = None) -> Signals:
    """All curves for [start, start+duration). Pass precomputed inputs in tests; otherwise ffmpeg runs."""
    if duration is None:
        duration = max((r[1] for r in rows), default=0.0) - start
    duration = max(1.0, float(duration))
    n = int(math.ceil(duration))
    sig = Signals(duration=duration, offset=start)
    if loud_db is None and video is not None:
        loud_db = loudness_db(video, start, duration)
    if scenes is None and video is not None:
        scenes = scene_times(video, start, duration)
    if chat is None and video is not None:
        chat = chat_times(video)
    laughs, shout_text, words = text_events(rows)
    speech = spread_events(words, duration, start, radius=3)
    if loud_db:
        db = (loud_db + [min(loud_db)] * n)[:n]
        z = robust_z(db)
        loud = [squash(v, 2.5) for v in smooth(z, 1)]
        sig.curves['loud'] = loud
        # Shouting: very loud while someone is talking, or shouted words in the transcript.
        shout_db = [squash(v - 1.5, 2.0) if speech[i] > 0.05 or v > 3.5 else 0.0 for i, v in enumerate(smooth(z, 1))]
    else:
        shout_db = [0.0] * n
    shout_words = spread_events(shout_text, duration, start, radius=2) if shout_text else [0.0] * n
    if loud_db or shout_text:
        sig.curves['shout'] = [max(a, b) for a, b in zip(shout_db, shout_words)]
    if laughs:
        sig.curves['laugh'] = spread_events(laughs, duration, start, radius=3)
    if scenes:
        sig.curves['motion'] = spread_events(scenes, duration, start, radius=3)
    if chat:
        sig.curves['chat'] = spread_events(chat, duration, start, shift=CHAT_SHIFT_SEC, radius=4)
    if rows:
        sig.curves['speech'] = speech
    return sig


def combined(sig: Signals, kind: str = 'default') -> list[float]:
    weights = WEIGHTS.get(kind, WEIGHTS['default'])
    n = int(math.ceil(sig.duration))
    total = [0.0] * n
    norm = sum(weights.get(name, 0) for name in sig.curves) or 1.0
    for name, curve in sig.curves.items():
        w = weights.get(name, 0)
        for i in range(min(n, len(curve))):
            total[i] += w * curve[i]
    return smooth([v / norm for v in total], 3)


def candidates(sig: Signals, kind: str = 'default', *, limit: int = 12, lead: float = 30.0, tail: float = 35.0,
               spacing: float = PEAK_SPACING_SEC) -> list[Candidate]:
    """Peaks of the combined curve, strongest first, at least `spacing` apart, with a window around each."""
    curve = combined(sig, kind)
    if not curve:
        return []
    order = sorted(range(len(curve)), key=lambda i: curve[i], reverse=True)
    picked: list[int] = []
    for i in order:
        # Quiet stretches still fill the list (after every real peak) so a flat source still gets
        # the clip count the user asked for; the model or the score ranks them last.
        if all(abs(i - j) >= spacing for j in picked):
            picked.append(i)
        if len(picked) >= limit:
            break
    end_limit = sig.offset + sig.duration
    out = []
    for n, i in enumerate(picked):
        peak = sig.offset + i + 0.5
        out.append(Candidate(id=n, peak=peak, start=max(sig.offset, peak - lead), end=min(end_limit, peak + tail),
                             score=round(min(1.0, curve[i] * 1.6), 3), kinds=sig.kinds_at(i)))
    return out


def sensible_count(duration: float, requested: Optional[int] = None) -> int:
    """How many clips to make: what the user asked for, else ~1 per 2 minutes of source (2..8).

    Mirrors frontend generationSource.recommendedClipCount (which also caps at 100 for requests)."""
    if requested:
        return max(1, int(requested))
    if duration < 75:
        return 1
    return max(2, min(8, int(math.ceil(duration / 120))))
