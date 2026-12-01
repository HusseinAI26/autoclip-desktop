"""H.264 encoder choice: the machine's hardware encoder when it works, else libx264.

A Studio render used to be one libx264 encode per clip on the CPU; with 30+ clips per video that
was most of the run and all of the fan noise. VideoToolbox (macOS) and NVENC / QSV / AMF (Windows,
Linux) encode the same 1080×1920 clip several times faster with almost no CPU. Each candidate is
proven once with a tiny test encode; a failed real encode marks it broken and the caller retries
with libx264. `AUTOCLIP_VIDEO_ENCODER=x264` forces software encoding.
"""
from __future__ import annotations

import logging
import os
import subprocess
import sys
import threading

logger = logging.getLogger(__name__)

SOFTWARE = 'libx264'
# 1.7.0: more bits for colour. At the default offset a karaoke word kept a pink tint on its thin
# letters for several frames after its highlight ended (white text, yuv420). Costs ~16 % size, libx264 only.
X264_CHROMA = ('-chromaoffset', '-4')
_lock = threading.Lock()
_chosen: str | None = None
_broken: set[str] = set()


def _candidates() -> list[str]:
    if sys.platform == 'darwin':
        return ['h264_videotoolbox']
    return ['h264_nvenc', 'h264_qsv', 'h264_amf']


def _works(ffmpeg: str, encoder: str) -> bool:
    cmd = [ffmpeg, '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x568:r=30:d=0.3',
           *_args(encoder, 320, 568), '-f', 'null', '-']
    try:
        return subprocess.run(cmd, capture_output=True, timeout=20).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def encoder() -> str:
    """The encoder to use now (probed once per process)."""
    global _chosen
    if os.getenv('AUTOCLIP_VIDEO_ENCODER', '').strip().lower() in ('x264', 'libx264', 'software'):
        return SOFTWARE
    with _lock:
        if _chosen is None or _chosen in _broken:
            from backend.utils.ffmpeg_utils import get_ffmpeg_path
            ffmpeg = get_ffmpeg_path()
            _chosen = next((name for name in _candidates() if name not in _broken and _works(ffmpeg, name)), SOFTWARE)
            logger.info('Video encoder: %s', _chosen)
        return _chosen


def mark_broken(name: str) -> None:
    if name != SOFTWARE:
        with _lock:
            _broken.add(name)
        logger.warning('Hardware encoder %s failed; using libx264 from now on', name)


def _bitrate(width: int, height: int, fps: int = 30) -> int:
    # ~0.13 bits per pixel per frame matches libx264 crf 20 on talking-head footage (8 Mbps at 1080×1920@30).
    return max(1_500_000, int(width * height * fps * 0.13))


# Vertical Street and the interview packs that use it. 720p with a sub-megabit rate
# looked soft on a two-minute clip; production packs held up at 1080×1920 around 2 Mbps.
STREET_INTERVIEW_SIZE = (1080, 1920)
STREET_INTERVIEW_BITRATE = 2_000_000
_HTML_NOT_STREET = frozenset({'editorial', 'news', 'cinema'})


def _street_interview(visual: str | None, packaging: str | None) -> bool:
    """Street vertical, including classic interview packaging that is not another HTML style."""
    if visual == 'street' or packaging == 'street':
        return True
    return packaging == 'interview_zh' and visual not in _HTML_NOT_STREET


def _args(name: str, width: int, height: int, *, rate: int | None = None) -> list[str]:
    if rate is None:
        rate = _bitrate(width, height)
        vbr = ['-b:v', str(rate), '-maxrate', str(int(rate * 1.5)), '-bufsize', str(rate * 2)]
        software = ['-c:v', SOFTWARE, '-preset', 'veryfast', *X264_CHROMA, '-crf', '20', '-pix_fmt', 'yuv420p']
    else:
        # Cap and target are the same so a flat Street frame cannot drift above the band,
        # and ABR (not CRF) keeps a two-minute clip from collapsing into a tiny file.
        vbr = ['-b:v', str(rate), '-maxrate', str(rate), '-bufsize', str(rate * 2)]
        software = ['-c:v', SOFTWARE, '-preset', 'veryfast', *X264_CHROMA, *vbr, '-pix_fmt', 'yuv420p']
    if name == 'h264_videotoolbox':
        return ['-c:v', name, *vbr, '-profile:v', 'high', '-pix_fmt', 'yuv420p']
    if name == 'h264_nvenc':
        return ['-c:v', name, '-preset', 'p4', '-rc', 'vbr', '-cq', '21', *vbr, '-pix_fmt', 'yuv420p']
    if name == 'h264_qsv':
        return ['-c:v', name, '-preset', 'medium', '-global_quality', '21', *vbr, '-pix_fmt', 'nv12']
    if name == 'h264_amf':
        return ['-c:v', name, '-quality', 'balanced', '-rc', 'vbr_peak', *vbr, '-pix_fmt', 'yuv420p']
    return software


def h264_args(width: int, height: int, name: str | None = None) -> list[str]:
    """Video codec arguments (codec, rate control, pixel format) for one encode."""
    return _args(name or encoder(), width, height)


def packaging_h264_args(width: int, height: int, *, visual: str | None = None, packaging: str | None = None, name: str | None = None) -> list[str]:
    """Shared talking-head rate, or the Street / interview 1080×1920 ~2 Mbps profile."""
    if (width, height) == STREET_INTERVIEW_SIZE and _street_interview(visual, packaging):
        return _args(name or encoder(), width, height, rate=STREET_INTERVIEW_BITRATE)
    return h264_args(width, height, name)


def run_with_fallback(build, run):
    """Run `run(build(name))`; if a hardware encode fails, mark it broken and retry with libx264.

    `build(name)` returns the ffmpeg command for that encoder; `run(cmd)` returns a completed process.
    """
    name = encoder()
    if name == SOFTWARE:
        return run(build(name))
    try:
        proc = run(build(name))
    except (subprocess.TimeoutExpired, OSError):
        proc = None  # a stalled hardware encoder: software encoding still gets its chance
    if proc is None or proc.returncode:
        retry = run(build(SOFTWARE))
        # Only blame the hardware encoder when software succeeds on the same input; a bad source
        # or filter graph fails both and must not disable hardware encoding for the session.
        if not retry.returncode:
            mark_broken(name)
        return retry
    return proc


# Plan 5: export quality on the hardware encoder too. "high" used to force libx264 crf 16 for every
# scene plus a second full libx264 pass; NVENC at cq 17 gives the same look several times faster.
_QUALITY = {
    # name: (bitrate factor, libx264 crf, nvenc cq, qsv global_quality)
    'compact': (.5, '28', '28', '28'),
    'standard': (1.0, '20', '21', '21'),
    'high': (1.8, '16', '17', '17'),
}


def quality_args(width: int, height: int, quality: str = 'standard', name: str | None = None, fps: int = 30) -> list[str]:
    """Codec arguments for one encode at the draft's export quality (compact / standard / high)."""
    name = name or encoder()
    factor, crf, cq, global_quality = _QUALITY.get(quality, _QUALITY['standard'])
    rate = int(_bitrate(width, height, fps) * factor)
    vbr = ['-b:v', str(rate), '-maxrate', str(int(rate * 1.5)), '-bufsize', str(rate * 2)]
    if name == SOFTWARE:
        return ['-c:v', SOFTWARE, '-preset', 'veryfast', *X264_CHROMA, '-crf', crf, '-pix_fmt', 'yuv420p']
    if name == 'h264_nvenc':
        return ['-c:v', name, '-preset', 'p4', '-rc', 'vbr', '-cq', cq, *vbr, '-pix_fmt', 'yuv420p']
    if name == 'h264_qsv':
        return ['-c:v', name, '-preset', 'medium', '-global_quality', global_quality, *vbr, '-pix_fmt', 'nv12']
    if name == 'h264_videotoolbox':
        return ['-c:v', name, *vbr, '-profile:v', 'high', '-pix_fmt', 'yuv420p']
    return ['-c:v', name, '-quality', 'balanced', '-rc', 'vbr_peak', *vbr, '-pix_fmt', 'yuv420p']


def status() -> dict:
    """What the export uses on this computer, for Settings and the QA log."""
    chosen = encoder()
    return {'encoder': chosen, 'hardware': chosen != SOFTWARE, 'broken': sorted(_broken),
            'forced_software': os.getenv('AUTOCLIP_VIDEO_ENCODER', '').strip().lower() in ('x264', 'libx264', 'software')}


# ---------------------------------------------------------------------------
# Plan 8 (licences): ready for an LGPL ffmpeg build.
# The bundled ffmpeg today is a GPL build (libx264, libx265), which requires the whole product to be
# GPL-compatible. An LGPL build has no libx264; then every software H.264 encode must use another
# encoder. `portable(cmd)` rewrites one ffmpeg command, and `install_lgpl_shim()` applies it to every
# ffmpeg process the backend starts. Nothing changes while libx264 is available.
# ---------------------------------------------------------------------------
_encoders: set[str] | None = None
_CRF_BITRATE = {12: 16_000_000, 14: 14_000_000, 16: 12_000_000, 18: 10_000_000, 20: 8_000_000, 22: 6_000_000,
                25: 4_000_000, 28: 3_000_000, 30: 2_000_000}


def available_encoders(ffmpeg: str | None = None) -> set[str]:
    global _encoders
    if _encoders is None:
        if ffmpeg is None:
            from backend.utils.ffmpeg_utils import get_ffmpeg_path
            ffmpeg = get_ffmpeg_path()
        try:
            out = subprocess.run([ffmpeg, '-hide_banner', '-encoders'], capture_output=True, text=True, timeout=20).stdout
        except (OSError, subprocess.SubprocessError):
            out = ''
        _encoders = {line.split()[1] for line in out.splitlines() if len(line.split()) > 1 and line.startswith(' V')}
    return _encoders


def software_fallback(encoders: set[str]) -> str | None:
    """The H.264 encoder to use instead of libx264, or None when libx264 is there."""
    if not encoders or 'libx264' in encoders:
        return None
    for name in ('libopenh264', 'h264_mf'):
        if name in encoders:
            return name
    return None


def portable(cmd: list, encoders: set[str] | None = None) -> list:
    """Rewrite libx264 options for the fallback encoder (bitrate from CRF); unchanged otherwise."""
    args = [str(part) for part in cmd]
    if 'libx264' not in args:
        return list(cmd)
    target = software_fallback(available_encoders() if encoders is None else encoders)
    if target is None:
        return list(cmd)
    out, crf, i = [], None, 0
    while i < len(args):
        part = args[i]
        if part in ('-preset', '-tune', '-x264-params', '-x264opts', '-profile:v', '-chromaoffset') and i + 1 < len(args):
            i += 2
            continue
        if part == '-crf' and i + 1 < len(args):
            try:
                crf = int(float(args[i + 1]))
            except ValueError:
                crf = 20
            i += 2
            continue
        out.append(target if part == 'libx264' else part)
        i += 1
    if crf is not None and '-b:v' not in out:
        rate = _CRF_BITRATE.get(min(_CRF_BITRATE, key=lambda k: abs(k - crf)))
        at = out.index(target) + 1
        out[at:at] = ['-b:v', str(rate)]
    return out


def install_lgpl_shim() -> bool:
    """Patch subprocess.Popen so ffmpeg commands are made portable; only when libx264 is missing."""
    if software_fallback(available_encoders()) is None:
        return False
    original = subprocess.Popen.__init__
    if getattr(original, '_autoclip_lgpl', False):
        return True

    def patched(self, args, *rest, **kwargs):
        if isinstance(args, (list, tuple)) and args and 'ffmpeg' in str(args[0]).lower() and 'libx264' in [str(a) for a in args]:
            args = portable(list(args))
        original(self, args, *rest, **kwargs)
    patched._autoclip_lgpl = True
    subprocess.Popen.__init__ = patched
    logger.warning('ffmpeg has no libx264 (LGPL build): software H.264 uses %s', software_fallback(available_encoders()))
    return True
