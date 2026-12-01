"""Arabic HQ transcription (plan 4): Cohere Transcribe Arabic + wav2vec2 CTC word alignment.

Off by default, behind Settings → Project defaults → "Arabic HQ transcription". When the user
turns it on and prepares it, Arabic sources are transcribed by
``CohereLabs/cohere-transcribe-arabic-07-2026`` (Apache-2.0, 2B, native in transformers >= 5.4;
Open Universal Arabic ASR leaderboard WER 25.9 vs 36.9 for Whisper large-v3). That model gives
no timestamps, so each speech chunk is aligned word by word with the Arabic CTC model
``jonatasgrosman/wav2vec2-large-xlsr-53-arabic`` (Apache-2.0) through torchaudio's forced
aligner. Any failure falls back to the normal Whisper path.

Like SenseVoice, the heavy runtime (PyTorch, transformers) lives in its own folder under the data
directory and only ever runs in a separate worker process (``arabic_hq_worker.py``).
First preparation downloads about 2.5 GB of components and 5.4 GB of models.
"""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import wave
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)

ASR_MODEL = 'CohereLabs/cohere-transcribe-arabic-07-2026'
ALIGN_MODEL = 'jonatasgrosman/wav2vec2-large-xlsr-53-arabic'
VERSION = 1
DOWNLOAD_GB = 7.9
_lock = threading.RLock()

# Arabic text normalisation before alignment (research report §2): drop diacritics and tatweel,
# unify alef forms, taa marbuta and alef maqsura.
_DIACRITICS = re.compile(r'[ؐ-ًؚ-ٰٟۖ-ۭ]')
_ARABIC = re.compile(r'[؀-ۿ]')


def root() -> Path:
    from backend.core.path_utils import get_data_directory
    return get_data_directory() / 'arabic-hq'


def packages(cuda: bool) -> list[str]:
    torch = ['torch==2.8.0', 'torchaudio==2.8.0'] if cuda else ['torch==2.8.0+cpu', 'torchaudio==2.8.0+cpu']
    return [*torch, 'transformers>=5.4.0,<6', 'huggingface_hub>=1,<2', 'soundfile', 'sentencepiece',
            'protobuf', 'accelerate', 'numpy<3']


def has_nvidia() -> bool:
    try:
        return subprocess.run(['nvidia-smi', '-L'], capture_output=True, timeout=10).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def normalize_arabic(text: str) -> str:
    text = _DIACRITICS.sub('', text or '').replace('ـ', '')
    text = re.sub('[إأآٱ]', 'ا', text)
    return text.replace('ة', 'ه').replace('ى', 'ي')


def is_arabic(text: str) -> bool:
    letters = [c for c in text or '' if c.isalpha()]
    return bool(letters) and sum(bool(_ARABIC.match(c)) for c in letters) >= len(letters) * 0.5


# ---------------------------------------------------------------------------
# settings + status
# ---------------------------------------------------------------------------

def _settings_path() -> Path:
    return root().parent / 'arabic-hq.json'


def enabled() -> bool:
    try:
        return bool(json.loads(_settings_path().read_text(encoding='utf-8')).get('enabled'))
    except (OSError, ValueError, AttributeError):
        return False


def set_enabled(value: bool) -> dict:
    path = _settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({'enabled': bool(value)}), encoding='utf-8')
    return status()


def _read(name: str) -> Any:
    try:
        return json.loads((root() / name).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None


def _write(name: str, value: Any) -> None:
    with _lock:
        base = root()
        base.mkdir(parents=True, exist_ok=True)
        temp = base / (name + '.tmp')
        temp.write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
        os.replace(temp, base / name)


def ready() -> bool:
    value = _read('ready.json')
    return (isinstance(value, dict) and value.get('version') == VERSION
            and (root() / 'runtime' / 'transformers' / '__init__.py').exists()
            and all((root() / 'models' / key).is_dir() for key in ('asr', 'align')))


def status() -> dict:
    state = _read('status.json') or {}
    current = state.get('status') if isinstance(state, dict) else None
    if ready() and current != 'installing':
        current = 'ready'
    elif current not in ('installing', 'error'):
        current = 'not_installed'
    return {'status': current, 'message': (state or {}).get('message', '') if current != 'ready' else '',
            'enabled': enabled(), 'asr_model': ASR_MODEL, 'align_model': ALIGN_MODEL,
            'download_gb': DOWNLOAD_GB, 'gpu': has_nvidia()}


def _state(value: str, message: str = '') -> None:
    _write('status.json', {'status': value, 'message': message})


# ---------------------------------------------------------------------------
# preparation (user action only)
# ---------------------------------------------------------------------------

def installation_command(runtime: Path, cuda: bool) -> list[str]:
    command = [sys.executable, '-m', 'pip', 'install', '--target', str(runtime), '--only-binary', 'torch,torchaudio',
               *packages(cuda)]
    command += ['--extra-index-url', 'https://download.pytorch.org/whl/' + ('cu128' if cuda else 'cpu')]
    return command


def worker_command(action: str, result: Path, audio: Optional[Path] = None) -> list[str]:
    command = [sys.executable, '-S', str(Path(__file__).with_name('arabic_hq_worker.py')), action,
               '--root', str(root()), '--result', str(result)]
    if audio:
        command += ['--audio', str(audio)]
    return command


def _run(command: list[str], timeout: float, failure: str) -> None:
    with tempfile.TemporaryFile() as log:
        try:
            done = subprocess.run(command, stdout=log, stderr=log, timeout=timeout,
                                  env={**os.environ, 'PYTHONUTF8': '1', 'PYTHONIOENCODING': 'utf-8', 'PIP_PROGRESS_BAR': 'off'})
        except subprocess.TimeoutExpired:
            raise RuntimeError(failure + ' (timed out)') from None
        if done.returncode:
            log.seek(0, os.SEEK_END)
            log.seek(max(0, log.tell() - 8000))
            logger.error('Arabic HQ step failed: %s', log.read().decode('utf-8', errors='replace'))
            raise RuntimeError(failure)


def prepare() -> dict:
    """Install the runtime and download both models. Long; started only by the user in Settings."""
    cuda = has_nvidia()
    try:
        _state('installing', 'Installing components (about 2.5 GB)…')
        runtime = root() / 'runtime'
        shutil.rmtree(runtime, ignore_errors=True)
        _run(installation_command(runtime, cuda), 3600, 'Could not install the Arabic HQ components. Check the network and disk space.')
        _state('installing', 'Downloading the Arabic models (about 5.4 GB)…')
        result = root() / 'prepare-result.json'
        _run(worker_command('prepare', result), 3600, 'Could not download the Arabic models.')
        _write('ready.json', {'version': VERSION, 'cuda': cuda})
        result.unlink(missing_ok=True)
        _state('ready')
    except Exception as error:  # noqa: BLE001 - shown in Settings
        _state('error', str(error) if isinstance(error, RuntimeError) else 'Arabic HQ preparation failed.')
        raise
    return status()


def start_prepare() -> dict:
    if status()['status'] == 'installing':
        return status()
    _state('installing', 'Starting…')

    def run():
        try:
            prepare()
        except Exception:  # noqa: BLE001
            logger.exception('Arabic HQ preparation failed')

    threading.Thread(target=run, daemon=True, name='arabic-hq-prepare').start()
    return status()


# ---------------------------------------------------------------------------
# transcription
# ---------------------------------------------------------------------------

def should_use(language: str) -> bool:
    """Used for Arabic (or auto) imports when the user turned it on and it is prepared."""
    return enabled() and ready() and (language or 'auto').split('-')[0] in ('ar', 'auto')


def cues_from_worker(result: dict) -> list[dict]:
    """Worker JSON -> caption segments with words (start/end seconds), monotonic and non-empty."""
    segments = []
    for item in (result or {}).get('segments') or []:
        text = ' '.join(str(item.get('text') or '').split())
        try:
            start, end = float(item['start']), float(item['end'])
        except (KeyError, TypeError, ValueError):
            continue
        if not text or end <= start:
            continue
        words = []
        last = start
        for word in item.get('words') or []:
            try:
                ws, we = max(last, float(word['start'])), float(word['end'])
            except (KeyError, TypeError, ValueError):
                words = []
                break
            token = str(word.get('text') or '').strip()
            if not token:
                continue
            we = max(ws, min(we, end))
            words.append({'text': (' ' if words else '') + token, 'start': round(ws, 3), 'end': round(we, 3)})
            last = we
        segment = {'start': round(start, 3), 'end': round(end, 3), 'text': text}
        if words and ''.join(w['text'] for w in words).replace(' ', '') == text.replace(' ', ''):
            segment['words'] = words
        segments.append(segment)
    return segments


def transcribe(video: Path, output: Optional[Path] = None, timeout: float = 0) -> Path:
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    from backend.utils.speech_recognizer import SpeechRecognitionError, SpeechRecognizer
    from backend.utils.word_timing import split_cues, write_word_timing
    output = Path(output) if output else Path(video).with_suffix('.srt')
    if not ready():
        raise SpeechRecognitionError('Arabic HQ is not prepared. Prepare it in Settings → Project defaults.')
    with tempfile.TemporaryDirectory(prefix='autoclip-arabic-hq-') as temporary:
        audio, result = Path(temporary) / 'audio.wav', Path(temporary) / 'result.json'
        extracted = subprocess.run([get_ffmpeg_path(), '-nostdin', '-v', 'error', '-y', '-i', str(video), '-vn', '-ac', '1',
                                    '-ar', '16000', '-c:a', 'pcm_s16le', str(audio)], capture_output=True, timeout=600)
        if extracted.returncode:
            raise SpeechRecognitionError('Arabic HQ could not read the audio track.')
        with wave.open(str(audio), 'rb') as source:
            duration = source.getnframes() / source.getframerate()
        try:
            _run(worker_command('transcribe', result, audio), timeout or max(600, duration * 3),
                 'Arabic HQ transcription failed.')
        except RuntimeError as error:
            raise SpeechRecognitionError(str(error)) from None
        cues = split_cues(cues_from_worker(json.loads(result.read_text(encoding='utf-8'))))
        if not cues:
            raise SpeechRecognitionError('Arabic HQ found no speech.')
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(SpeechRecognizer._segments_to_srt(cues), encoding='utf-8')
        try:
            write_word_timing(output, cues, 'ar', source='arabic-hq')
        except ValueError:
            logger.info('Arabic HQ: no valid word timing; captions stay sentence-level')
        return output
