"""Plan 5: optional voice clean-up before loudness — noise removal and lower game music.

Both are off by default. Each has a model path and a built-in path:

* Noise removal "strong" uses DeepFilterNet3 (MIT/Apache-2.0) through its standalone
  ``deep-filter`` program (the model is built into that program). "light", and "strong" when
  DeepFilterNet3 is not on this computer, use ffmpeg's own FFT denoiser (``afftdn``).
* Lower game music uses Demucs (MIT, ``htdemucs``) to split voice from everything else and mixes
  the rest back 12 dB lower. Without Demucs it falls back to ffmpeg's ``dialoguenhance`` voice
  focus, which only helps when the music is wider in stereo than the voice.

The models are not bundled (PyTorch alone is ~2 GB). They are found at
``<data>/audio-models/deep-filter(.exe)`` and ``<data>/audio-models/demucs-runtime/python(.exe)``
(a Python with ``demucs`` and ``torch``), or through ``AUTOCLIP_DEEP_FILTER`` /
``AUTOCLIP_DEMUCS_PYTHON``. When the user asks for a model that is missing, the render still
finishes with the built-in filter and says so in the clip's warnings.
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import sys
import threading
from dataclasses import dataclass, field
from pathlib import Path

logger = logging.getLogger(__name__)

DENOISE_LEVELS = ('off', 'light', 'strong')
MUSIC_MODES = ('keep', 'lower')
DEFAULTS = {'denoise': 'off', 'music': 'keep'}

LIGHT_DENOISE = 'highpass=f=80,afftdn=nr=12:nf=-35:tn=1'
STRONG_DENOISE = 'highpass=f=80,afftdn=nr=20:nf=-30:tn=1,afftdn=nr=8:nf=-40'
VOICE_FOCUS = 'dialoguenhance=original=0.2:enhance=2:voice=6,pan=stereo|FL<0.5*FL+FC|FR<0.5*FR+FC'
MUSIC_GAIN = 0.25  # -12 dB for everything that is not voice

DEEP_FILTER_URL = 'https://github.com/Rikorose/DeepFilterNet/releases'
DEMUCS_URL = 'https://github.com/adefossez/demucs'
_EXE = '.exe' if sys.platform == 'win32' else ''
_lock = threading.Lock()
_demucs_checked: dict[str, bool] = {}


def root() -> Path:
    from backend.core.path_utils import get_data_directory
    return get_data_directory() / 'audio-models'


def _settings_path() -> Path:
    return root().parent / 'audio-cleanup.json'


def load_settings() -> dict:
    try:
        data = json.loads(_settings_path().read_text(encoding='utf-8'))
    except (OSError, ValueError):
        data = {}
    denoise = data.get('denoise') if data.get('denoise') in DENOISE_LEVELS else DEFAULTS['denoise']
    music = data.get('music') if data.get('music') in MUSIC_MODES else DEFAULTS['music']
    return {'denoise': denoise, 'music': music}


def save_settings(denoise: str, music: str) -> dict:
    if denoise not in DENOISE_LEVELS or music not in MUSIC_MODES:
        raise ValueError('Unknown audio clean-up option')
    path = _settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({'denoise': denoise, 'music': music}), encoding='utf-8')
    return status()


def deep_filter_path() -> Path | None:
    env = os.getenv('AUTOCLIP_DEEP_FILTER', '').strip()
    for candidate in ([Path(env)] if env else []) + [root() / f'deep-filter{_EXE}']:
        if candidate.is_file():
            return candidate
    found = shutil.which('deep-filter')
    return Path(found) if found else None


def demucs_python() -> Path | None:
    env = os.getenv('AUTOCLIP_DEMUCS_PYTHON', '').strip()
    folder = root() / 'demucs-runtime'
    candidates = ([Path(env)] if env else []) + [folder / f'python{_EXE}', folder / 'Scripts' / f'python{_EXE}',
                                                  folder / 'bin' / 'python']
    for candidate in candidates:
        if candidate.is_file() and _has_demucs(candidate):
            return candidate
    return None


def _has_demucs(python: Path) -> bool:
    key = str(python)
    with _lock:
        if key in _demucs_checked:
            return _demucs_checked[key]
    try:
        ok = subprocess.run([str(python), '-c', 'import demucs, torch'], capture_output=True, timeout=60).returncode == 0
    except (OSError, subprocess.SubprocessError):
        ok = False
    with _lock:
        _demucs_checked[key] = ok
    return ok


def status() -> dict:
    deep_filter = deep_filter_path()
    demucs = demucs_python()
    folder = root()
    return {
        **load_settings(),
        'models_folder': str(folder),
        'deepfilternet': {
            'available': deep_filter is not None,
            'path': str(deep_filter) if deep_filter else None,
            'how_to': f'Put the DeepFilterNet3 "deep-filter" program ({DEEP_FILTER_URL}) at {folder / ("deep-filter" + _EXE)}.',
            'fallback': 'Strong noise removal uses the built-in noise filter until then.',
        },
        'demucs': {
            'available': demucs is not None,
            'path': str(demucs) if demucs else None,
            'how_to': f'Install Demucs ({DEMUCS_URL}) with PyTorch into {folder / "demucs-runtime"} (about 2.5 GB).',
            'fallback': 'Lower game music uses the built-in voice focus until then (it helps only when the music is wide in stereo).',
        },
    }


@dataclass
class CleanupPlan:
    denoise: str = 'off'
    music: str = 'keep'
    deep_filter: Path | None = None
    demucs: Path | None = None
    filters: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def active(self) -> bool:
        return self.denoise != 'off' or self.music != 'keep'

    @property
    def filter_chain(self) -> str:
        return ','.join(self.filters)

    def report(self) -> dict:
        return {'denoise': self.denoise, 'music': self.music,
                'noise_engine': ('deepfilternet3' if self.deep_filter else 'built-in') if self.denoise != 'off' else None,
                'music_engine': ('demucs' if self.demucs else 'built-in') if self.music == 'lower' else None}


def resolve(draft) -> CleanupPlan:
    """The draft's own choice, or Settings → Project defaults when the draft says 'default'."""
    saved = load_settings()
    denoise = getattr(draft, 'audio_denoise', 'default') or 'default'
    music = getattr(draft, 'game_music', 'default') or 'default'
    denoise = saved['denoise'] if denoise == 'default' else denoise
    music = saved['music'] if music == 'default' else music
    return plan(denoise, music)


def plan(denoise: str, music: str, *, deep_filter: Path | None | bool = True, demucs: Path | None | bool = True) -> CleanupPlan:
    """What will run. ``deep_filter``/``demucs`` True means "look on this computer"."""
    result = CleanupPlan(denoise if denoise in DENOISE_LEVELS else 'off', music if music in MUSIC_MODES else 'keep')
    if result.music == 'lower':
        result.demucs = demucs_python() if demucs is True else (demucs or None)
        if result.demucs is None:
            result.filters.append(VOICE_FOCUS)
            result.warnings.append('Demucs is not installed, so game music was lowered with the built-in voice focus.')
    if result.denoise == 'light':
        result.filters.append(LIGHT_DENOISE)
    elif result.denoise == 'strong':
        result.deep_filter = deep_filter_path() if deep_filter is True else (deep_filter or None)
        if result.deep_filter is None:
            result.filters.append(STRONG_DENOISE)
            result.warnings.append('DeepFilterNet3 is not installed, so the built-in noise filter was used.')
    return result


def _demucs(python: Path, wav: Path, folder: Path, run, timeout: float) -> Path:
    out = folder / 'demucs'
    proc = run([str(python), '-m', 'demucs', '--two-stems=vocals', '-n', 'htdemucs', '-o', str(out), str(wav)],
               capture_output=True, text=True, timeout=timeout)
    stems = out / 'htdemucs' / wav.stem
    vocals, rest = stems / 'vocals.wav', stems / 'no_vocals.wav'
    if proc.returncode or not vocals.is_file() or not rest.is_file():
        raise RuntimeError('Demucs failed: ' + (proc.stderr or '')[-400:])
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    mixed = folder / 'voice-music-lowered.wav'
    graph = f'[1:a]volume={MUSIC_GAIN}[rest];[0:a][rest]amix=inputs=2:duration=longest:normalize=0[out]'
    proc = run([get_ffmpeg_path(), '-v', 'error', '-i', str(vocals), '-i', str(rest), '-filter_complex', graph,
                '-map', '[out]', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', '-y', str(mixed)],
               capture_output=True, text=True, timeout=timeout)
    if proc.returncode or not mixed.is_file():
        raise RuntimeError('Demucs mix failed')
    return mixed


def _deep_filter(program: Path, wav: Path, folder: Path, run, timeout: float) -> Path:
    out = folder / 'deepfilter'
    out.mkdir(exist_ok=True)
    proc = run([str(program), '-o', str(out), str(wav)], capture_output=True, text=True, timeout=timeout)
    cleaned = out / wav.name
    if proc.returncode or not cleaned.is_file() or not cleaned.stat().st_size:
        raise RuntimeError('DeepFilterNet3 failed: ' + (proc.stderr or '')[-400:])
    return cleaned


def apply_models(cleanup: CleanupPlan, wav: Path, folder: Path, run, timeout: float) -> Path:
    """Run the model steps on the joined audio. A failed model step falls back to the built-in filter."""
    current = wav
    if cleanup.demucs is not None:
        try:
            current = _demucs(cleanup.demucs, current, folder, run, timeout)
        except (OSError, RuntimeError, subprocess.SubprocessError) as error:
            logger.warning('Demucs step failed: %s', error)
            cleanup.demucs = None
            cleanup.filters.insert(0, VOICE_FOCUS)
            cleanup.warnings.append('Demucs could not run, so game music was lowered with the built-in voice focus.')
    if cleanup.deep_filter is not None:
        try:
            # deep-filter works at 48 kHz, the rate the joined mix already uses.
            current = _deep_filter(cleanup.deep_filter, current, folder, run, timeout)
        except (OSError, RuntimeError, subprocess.SubprocessError) as error:
            logger.warning('DeepFilterNet3 step failed: %s', error)
            cleanup.deep_filter = None
            cleanup.filters.append(STRONG_DENOISE)
            cleanup.warnings.append('DeepFilterNet3 could not run, so the built-in noise filter was used.')
    return current
