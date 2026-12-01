"""Selected parts only (plan 1, item 3).

When the user lists their own clips (and turns off automatic clips) or picks a time window,
only those parts are downloaded / cut, joined into one compact source, and every clip time is
moved onto that compact timeline. A 6-hour stream with three listed clips then downloads,
transcribes and renders a few minutes instead of the whole video.

``raw/selection.json`` records the layout: one row per joined part with its original
``start``/``end`` and where it sits in the compact file (``offset``/``duration``).
"""
from __future__ import annotations

import json
import logging
import shutil
import subprocess
from pathlib import Path

logger = logging.getLogger(__name__)

MARGIN_SEC = 2.0
LAYOUT_FILE = 'selection.json'
VIDEO_SUFFIXES = ('.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi')


def merge(ranges, margin=0.0, limit=None):
    """Pad each range, clamp it to [0, limit] and merge overlaps; returns sorted (start, end) pairs."""
    padded = []
    for start, end in ranges:
        start, end = max(0.0, float(start) - margin), float(end) + margin
        if limit is not None:
            end = min(end, float(limit))
        if end > start:
            padded.append([start, end])
    padded.sort()
    merged = []
    for start, end in padded:
        if merged and start <= merged[-1][1] + 0.05:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return [(round(start, 3), round(end, 3)) for start, end in merged]


def wanted_ranges(options, duration=None):
    """The parts to keep for these import options, or None for the whole video."""
    generation = getattr(options, 'generation_options', None)
    window = getattr(options, 'source_window', None)
    if generation is not None and not generation.parts_mode and generation.manual_only:
        return merge([(clip.start, clip.end) for clip in generation.manual_clips], MARGIN_SEC, duration) or None
    if window is not None:
        if duration and window.start <= 0.5 and window.end >= duration - 0.5:
            return None  # the window is the whole video
        return merge([(window.start, window.end)], 0.0, duration) or None
    return None


def layout_path(folder: Path) -> Path:
    return Path(folder) / LAYOUT_FILE


def read_layout(folder: Path):
    path = layout_path(folder)
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None
    parts = data.get('parts') if isinstance(data, dict) else None
    return parts if isinstance(parts, list) and parts else None


def piece_offsets(folder: Path):
    return read_layout(folder) or []


def _write_layout(folder: Path, parts):
    layout_path(folder).write_text(json.dumps({'version': 1, 'parts': parts}, indent=1), encoding='utf-8')


def map_time(t, parts):
    """Original source time -> compact source time."""
    t = float(t)
    best = None
    for part in parts:
        if part['start'] - 1e-6 <= t <= part['end'] + 1e-6:
            return round(part['offset'] + min(max(0.0, t - part['start']), part['duration']), 3)
        distance = min(abs(t - part['start']), abs(t - part['end']))
        if best is None or distance < best[0]:
            best = (distance, part, t <= part['start'])
    if best is None:
        return t
    part = best[1]
    return round(part['offset'] if best[2] else part['offset'] + part['duration'], 3)


def remap_options(options, parts):
    """Move manual clips / part boundaries onto the compact timeline and drop the window."""
    total = sum(part['duration'] for part in parts)
    generation = options.generation_options
    update = {'source_window': None}
    if generation is not None:
        clips = []
        for clip in generation.manual_clips:
            start, end = map_time(clip.start, parts), min(total, map_time(clip.end, parts))
            if end <= start:
                end = min(total, start + max(0.1, clip.end - clip.start))
            clips.append(clip.model_copy(update={'start': start, 'end': end}))
        boundaries = generation.part_boundaries
        if boundaries:
            boundaries = [b for b in (map_time(at, parts) for at in boundaries) if 0 < b < total]
        update['generation_options'] = generation.model_copy(update={'manual_clips': clips, 'part_boundaries': boundaries or None})
    return options.model_copy(update=update)


def _ffmpeg():
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    return get_ffmpeg_path()


def _duration(path: Path) -> float:
    from backend.services.studio import intelligence
    try:
        return float(intelligence._probe(path).get('duration') or 0)
    except Exception:  # noqa: BLE001
        return 0.0


def _run(cmd):
    flags = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
    completed = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=flags)
    if completed.returncode != 0:
        tail = completed.stderr.decode('utf-8', 'ignore')[-400:]
        raise RuntimeError(f'ffmpeg failed: {tail}')


def _join(pieces, target: Path):
    """Join pieces losslessly; fall back to a re-encode when their streams differ."""
    if len(pieces) == 1:
        shutil.move(str(pieces[0]), str(target))
        return
    listing = target.parent / 'pieces' / 'join.txt'
    listing.write_text(''.join(f"file '{p.as_posix()}'\n" for p in pieces), encoding='utf-8')
    try:
        _run([_ffmpeg(), '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', str(listing), '-c', 'copy',
              '-movflags', '+faststart', str(target)])
    except RuntimeError:
        logger.warning('Lossless join failed; re-encoding the selected parts')
        _run([_ffmpeg(), '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', str(listing),
              '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-b:a', '192k',
              '-movflags', '+faststart', str(target)])


def _finish(folder: Path, ranges, pieces):
    parts, offset = [], 0.0
    for (start, end), piece in zip(ranges, pieces):
        duration = _duration(piece) or (end - start)
        parts.append({'start': start, 'end': end, 'offset': round(offset, 3), 'duration': round(duration, 3)})
        offset += duration
    _join(pieces, folder / 'input.mp4')
    shutil.rmtree(folder / 'pieces', ignore_errors=True)
    _write_layout(folder, parts)
    return parts


def _progress(project_id, index, total):
    if not project_id:
        return
    from backend.services.studio import store
    message = f'Downloading selected part {index} of {total}'
    try:
        store.change(project_id, lambda data: data['analysis'].update(message=message, percent=min(99, int((index - 1) * 100 / total)))
                     if data.get('analysis') else None)
    except FileNotFoundError:
        pass


def download_ranges(url, options, folder: Path, ranges, cancel_check=None, project_id=None):
    """Download only ``ranges`` of a link (yt-dlp sections, cut on exact frames) and join them."""
    from yt_dlp.utils import download_range_func
    from backend.utils.download_recovery import download_with_recovery
    folder = Path(folder)
    pieces_dir = folder / 'pieces'
    shutil.rmtree(pieces_dir, ignore_errors=True)
    pieces_dir.mkdir(parents=True)
    pieces = []
    for index, (start, end) in enumerate(ranges, 1):
        if cancel_check is not None and cancel_check():
            from backend.services.studio.jobs import DownloadStopped
            raise DownloadStopped('Download cancelled by the user')
        _progress(project_id, index, len(ranges))
        name = f'piece-{index:03d}'
        download_with_recovery(url, {
            **options, 'outtmpl': str(pieces_dir / f'{name}.%(ext)s'),
            'download_ranges': download_range_func(None, [(start, end)]), 'force_keyframes_at_cuts': True,
            'writeinfojson': index == 1,
        })
        found = sorted(p for p in pieces_dir.glob(f'{name}.*') if p.suffix.lower() in VIDEO_SUFFIXES)
        if not found:
            raise RuntimeError('A selected part could not be downloaded. Check the network and retry.')
        pieces.append(found[0])
        info = pieces_dir / f'{name}.info.json'
        if info.exists():
            info.replace(folder / 'input.info.json')
    return _finish(folder, ranges, pieces)


def cut_local(video: Path, ranges, cancel_check=None):
    """Cut ``ranges`` out of an uploaded file (frame exact) and replace it with the compact source."""
    video = Path(video)
    folder = video.parent
    pieces_dir = folder / 'pieces'
    shutil.rmtree(pieces_dir, ignore_errors=True)
    pieces_dir.mkdir(parents=True)
    pieces = []
    for index, (start, end) in enumerate(ranges, 1):
        if cancel_check is not None and cancel_check():
            shutil.rmtree(pieces_dir, ignore_errors=True)
            from backend.services.studio.jobs import RunCancelled
            raise RunCancelled()
        piece = pieces_dir / f'piece-{index:03d}.mp4'
        _run([_ffmpeg(), '-y', '-v', 'error', '-ss', f'{start:.3f}', '-i', str(video), '-t', f'{end - start:.3f}',
              '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
              '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', str(piece)])
        pieces.append(piece)
    original = folder / f'full-source{video.suffix.lower()}'
    video.replace(original)
    try:
        parts = _finish(folder, ranges, pieces)
    except Exception:
        original.replace(video)  # keep the upload usable if joining failed
        raise
    original.unlink(missing_ok=True)  # the user's own file is untouched; this was the project copy
    return parts


def _srt_time(value):
    hours, minutes, rest = value.strip().split(':')
    seconds, millis = rest.replace('.', ',').split(',')
    return int(hours) * 3600 + int(minutes) * 60 + int(seconds) + int(millis[:3].ljust(3, '0')) / 1000


def _srt_stamp(t):
    t = max(0.0, t)
    millis = int(round(t * 1000))
    return f'{millis // 3600000:02d}:{millis // 60000 % 60:02d}:{millis // 1000 % 60:02d},{millis % 1000:03d}'


def remap_srt_file(path: Path, parts):
    """Keep only cues inside the selected parts and move them onto the compact timeline."""
    path = Path(path)
    if not parts or not path.is_file():
        return
    blocks = path.read_text(encoding='utf-8', errors='ignore').replace('\r\n', '\n').strip().split('\n\n')
    out = []
    for block in blocks:
        lines = block.split('\n')
        stamp = next((i for i, line in enumerate(lines) if '-->' in line), None)
        if stamp is None:
            continue
        try:
            start, end = (_srt_time(x) for x in lines[stamp].split('-->'))
        except ValueError:
            continue
        for part in parts:
            if end <= part['start'] or start >= part['end']:
                continue
            new_start = part['offset'] + max(0.0, start - part['start'])
            new_end = part['offset'] + min(part['duration'], end - part['start'])
            if new_end > new_start:
                out.append((new_start, new_end, lines[stamp + 1:]))
    out.sort(key=lambda row: row[0])
    path.write_text(''.join(f'{i}\n{_srt_stamp(s)} --> {_srt_stamp(e)}\n' + '\n'.join(text) + '\n\n'
                            for i, (s, e, text) in enumerate(out, 1)), encoding='utf-8')
