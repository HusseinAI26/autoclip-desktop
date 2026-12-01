"""Real encode progress for one ffmpeg run (ffmpeg -progress), reported while it runs.

ffmpeg writes ``out_time_ms=`` lines to the progress file. A daemon thread reads the newest value
every two seconds and reports the fraction of the expected output length. Reporting never
raises into the encode: a failed callback only stops further reports.
"""
from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from pathlib import Path

logger = logging.getLogger(__name__)
POLL_SECONDS = 2.0


def _fraction(path: Path, length: float) -> float | None:
    try:
        text = path.read_text(encoding='utf-8', errors='ignore')
    except OSError:
        return None
    values = [line.split('=', 1)[1] for line in text.splitlines() if line.startswith('out_time_ms=')]
    for raw in reversed(values):
        try:
            seconds = int(raw) / 1_000_000
        except ValueError:
            continue
        return max(0.0, min(.99, seconds / length)) if length > 0 else None
    return None


@contextmanager
def watched(command: list[str], progress_file: Path, length: float, report):
    """Yield ``command`` with ``-progress`` added (when it is an ffmpeg call) and report while it runs."""
    # POSIX wraps the call with `nice`, so find the ffmpeg element instead of assuming index 0.
    at = next((index for index, part in enumerate(command or []) if 'ffmpeg' in Path(str(part)).name.lower()), None)
    if at is None or '-progress' in command:
        yield command
        return
    progress_file.unlink(missing_ok=True)
    full = [*command[:at + 1], '-progress', str(progress_file), '-nostats', *command[at + 1:]]
    stop = threading.Event()

    def poll():
        last = -1
        while not stop.wait(POLL_SECONDS):
            fraction = _fraction(progress_file, length)
            if fraction is None:
                continue
            step = int(fraction * 100)
            if step > last:
                last = step
                try:
                    report(fraction)
                except Exception:  # noqa: BLE001 - progress must never break the render
                    logger.debug('encode progress report failed', exc_info=True)
                    return

    thread = threading.Thread(target=poll, name='encode-progress', daemon=True)
    thread.start()
    try:
        yield full
    finally:
        stop.set()
        thread.join(timeout=POLL_SECONDS + 1)
        progress_file.unlink(missing_ok=True)
