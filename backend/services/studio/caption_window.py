"""Timed caption text for one clip range, made on demand before a render.

Projects whose import-time transcription failed (or a re-render of an older project) have no
caption text, so burned captions silently disappeared. Before a render with captions on, this
module checks whether timed text exists inside the clip range. When it does not, it transcribes
only that window with the configured local ASR, shifts it to source time and merges it into the
project's generated transcript (``metadata/parts-captions.srt`` plus its word-timing sidecar).
A user-attached or import transcript always wins and is never rewritten.
"""
from __future__ import annotations

import json
import logging
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

logger = logging.getLogger(__name__)
GENERATED = 'parts-captions.srt'
PAD = 0.5


def _stamp(seconds: float) -> str:
    milliseconds = max(0, round(seconds * 1000))
    hours, rest = divmod(milliseconds, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    secs, millis = divmod(rest, 1000)
    return f'{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}'


def _segments_from_srt(path: Path):
    from backend.pipeline.quality import to_seconds
    from backend.utils.text_processor import TextProcessor
    return [{'text': row['text'], 'start': to_seconds(row['start_time']), 'end': to_seconds(row['end_time'])}
            for row in TextProcessor.parse_srt(path) if str(row.get('text', '')).strip()]


def _write(target: Path, segments, language, source):
    from backend.utils.word_timing import sidecar_path, write_word_timing
    segments = sorted(segments, key=lambda item: (item['start'], item['end']))
    target.write_text(''.join(f"{index}\n{_stamp(item['start'])} --> {_stamp(item['end'])}\n{item['text'].strip()}\n\n"
                              for index, item in enumerate(segments, 1)), encoding='utf-8')
    if segments and all(item.get('words') for item in segments):
        try:
            write_word_timing(target, segments, language=language, source=source)
            return
        except ValueError:
            logger.warning('Window captions: word timing rejected; sentence captions kept')
    sidecar_path(target).unlink(missing_ok=True)


def ensure_window(project_id: str, video: Path, start: float, end: float) -> str | None:
    """Make sure timed caption text covers [start, end]. Returns a warning code, or None when covered."""
    from backend.services.publish_export import find_source_srt
    from backend.services.studio import store
    from backend.utils.word_timing import load_word_timing

    metadata = store.directory(project_id) / 'metadata'
    target = metadata / GENERATED
    windows_file = metadata / 'parts-captions.windows.json'
    source_srt = find_source_srt(project_id)
    if source_srt is not None and source_srt.resolve() != target.resolve():
        return None  # an attached/import transcript is the source of truth
    try:
        windows = json.loads(windows_file.read_text(encoding='utf-8')) if windows_file.is_file() else []
    except (OSError, ValueError):
        windows = []
    if any(left <= start + PAD and right >= end - PAD for left, right in windows):
        return None
    existing = load_word_timing(target) if target.is_file() else None
    segments = existing or (_segments_from_srt(target) if target.is_file() else [])
    if any(item['start'] < end and item['end'] > start for item in segments) and not windows:
        return None  # a full-project transcript made at import time already covers it

    from backend.services import ai_model_settings
    from backend.services.studio.readiness import transcription_check
    settings = ai_model_settings.load()
    choice = settings.transcription if settings else None
    if not choice or choice.provider not in ('sensevoice_local', 'whisper_local') or not transcription_check()['ok']:
        return 'captions_unavailable_no_local_asr'
    metadata.mkdir(parents=True, exist_ok=True)
    left, right = max(0.0, start - PAD), end + PAD
    with TemporaryDirectory(prefix='window-asr-', dir=metadata) as folder:
        audio = Path(folder) / 'window.wav'
        temp = Path(folder) / 'window.srt'
        from backend.utils.ffmpeg_utils import get_ffmpeg_path
        subprocess.run([get_ffmpeg_path(), '-v', 'error', '-ss', f'{left:.3f}', '-t', f'{right - left:.3f}', '-i', str(video),
                        '-vn', '-ac', '1', '-ar', '16000', '-y', str(audio)], check=True, capture_output=True, timeout=600)
        if choice.provider == 'sensevoice_local':
            from backend.services import sensevoice_runtime
            sensevoice_runtime.transcribe(audio, temp, deny_network=True)
            source = 'sensevoice'
        else:
            from backend.services.whisper_model_manager import get_model_manager
            from backend.utils.speech_recognizer import generate_subtitle_for_video
            from backend.services.whisper_model_manager import usable_downloaded_model
            name = usable_downloaded_model(choice.model or 'small')
            if not name:
                return 'captions_unavailable_model_missing'
            generate_subtitle_for_video(audio, temp, method='whisper_local', model=name, enable_fallback=False)
            source = 'faster-whisper'
        fresh = []
        if temp.is_file() and temp.stat().st_size:
            timed = load_word_timing(temp) or _segments_from_srt(temp)
            for item in timed:
                shifted = {'text': item['text'], 'start': item['start'] + left, 'end': item['end'] + left}
                if item.get('words'):
                    shifted['words'] = [{**word, 'start': word['start'] + left, 'end': word['end'] + left} for word in item['words']]
                fresh.append(shifted)
    kept = [item for item in segments if item['end'] <= left or item['start'] >= right]
    if not existing and segments:
        kept = [{key: value for key, value in item.items() if key != 'words'} for item in kept]
    _write(target, kept + fresh, getattr(choice, 'language', None), source)
    windows_file.write_text(json.dumps(sorted([*windows, [left, right]])), encoding='utf-8')
    if not fresh:
        return 'captions_no_speech_in_range'
    logger.info('Window captions: %d lines for %.1f-%.1f s', len(fresh), left, right)
    return None
