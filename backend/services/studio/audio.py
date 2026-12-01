"""Sample-aligned original audio with short cut fades and silent-range padding."""
import json
import subprocess
from backend.utils.ffmpeg_utils import get_ffprobe_path


def has_audio(video):
    result = subprocess.run([get_ffprobe_path(), '-v', 'error', '-select_streams', 'a:0',
        '-show_entries', 'stream=index', '-of', 'json', str(video)], capture_output=True,
        text=True, check=True, timeout=30)
    return bool(json.loads(result.stdout).get('streams'))


def scene_duration(scene):
    # All video cuts are 30 fps; align audio to the same whole-frame durations.
    return (max(1, round((scene.end-scene.start)*30 / getattr(scene, 'speed', 1))) + getattr(scene, 'freeze_frames', 0)
            + getattr(scene, 'gap_before_frames', 0) + getattr(scene, 'gap_after_frames', 0)) / 30


def cut_filters(silence_input, duration, speed=1, gap_before=0, gain_expression=None):
    # The silence input is finite via atrim. It also covers ranges after the
    # original audio track ends, where apad alone receives no input frames.
    fade_in = min(.008, duration/4)
    fade_out = min(.012, duration/4)
    tempo = f',atempo={speed}' if speed != 1 else ''
    delay = f',adelay={gap_before * 1600}S:all=1' if gap_before else ''
    gain = f",volume=volume='{gain_expression}':eval=frame" if gain_expression else ''
    return (
        '[0:a:0]aresample=48000:async=1:first_pts=0,'
        f'aformat=sample_fmts=fltp:channel_layouts=stereo{tempo}{delay}[original];'
        f'[{silence_input}:a:0][original]amix=inputs=2:duration=longest:normalize=0,'
        f'atrim=duration={duration},asetpts=PTS-STARTPTS,'
        f'afade=t=in:st=0:d={fade_in},afade=t=out:st={duration-fade_out}:d={fade_out}{gain}[audioout]'
    )


# The social target the loudness QA checks: -14 LUFS integrated, true peak at or below -1 dBTP.
# The second pass aims 1 dB under the ceiling so the AAC encode's overshoot stays at or below -1 dBTP.
LOUDNORM_TARGET = {'I': -14.0, 'TP': -2.0, 'LRA': 11.0}
_RESAMPLE = 'aresample=48000:async=1:first_pts=0'


def _loudnorm(extra: str = '') -> str:
    target = LOUDNORM_TARGET
    return f"loudnorm=I={target['I']}:TP={target['TP']}:LRA={target['LRA']}{extra}"


def parse_loudnorm(text: str) -> dict | None:
    """The measured block loudnorm prints with print_format=json, or None."""
    end = text.rfind('}')
    start = text.rfind('{', 0, end)
    if start < 0 or end < 0:
        return None
    try:
        data = json.loads(text[start:end + 1])
        values = {key: float(data[key]) for key in ('input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset')}
    except (KeyError, TypeError, ValueError):
        return None
    # Silence measures -inf / -70; a second pass would only add noise gain.
    if values['input_i'] <= -60 or any(value != value or abs(value) == float('inf') for value in values.values()):
        return None
    return values


def loudnorm_filter(measured: dict | None, prefilter: str = '') -> str:
    """The final mix's audio filter: two-pass loudnorm when measured, else the plain resample.

    ``prefilter`` (plan 5 voice clean-up) runs first, in the measurement pass too.
    """
    head = f'{_RESAMPLE},{prefilter}' if prefilter else _RESAMPLE
    if not measured:
        return head
    second = (
        f":measured_I={measured['input_i']}:measured_TP={measured['input_tp']}"
        f":measured_LRA={measured['input_lra']}:measured_thresh={measured['input_thresh']}"
        f":offset={measured['target_offset']}:linear=true"
    )
    # loudnorm works at 192 kHz; bring it back to the 48 kHz the encode uses.
    return f'{head},{_loudnorm(second)},aresample=48000'


def measure_loudnorm(input_args: list[str], run, timeout: float, prefilter: str = '') -> dict | None:
    """First pass over the joined audio. Any failure keeps the plain mix."""
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    cmd = [get_ffmpeg_path(), '-hide_banner', '-nostats', *input_args, '-map', '0:a:0', '-vn', '-sn', '-dn',
           '-af', ','.join(filter(None, (_RESAMPLE, prefilter, _loudnorm(":print_format=json")))), '-f', 'null', '-']
    try:
        proc = run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return None
    if proc.returncode:
        return None
    return parse_loudnorm(proc.stderr or '')


# ---------------------------------------------------------------------------
# Plan 5: the delivered file must measure -14 LUFS (+-0.5 LU) and at or below -1 dBTP.
# Music layers, the brand outro and the AAC encode all run after the two-pass loudnorm above,
# so the finished file is measured once more and corrected (audio only, picture copied).
# ---------------------------------------------------------------------------
TARGET_I = -14.0
TOLERANCE_LU = 0.5
TRUE_PEAK_CEILING = -1.0
# The limiter aims under the ceiling so AAC overshoot (~0.3 dB) still lands at or below -1 dBTP.
_LIMIT_DB = -1.6


def measure_file(path, run, timeout: float) -> dict | None:
    """Plan 7: the delivered file measured with ebur128 (BS.1770, the meter platforms and QA use).

    loudnorm's own estimate differs by up to ~0.4 LU on short clips, enough to leave a file at
    -15.0 LUFS while the check believed it was -14.6.
    """
    import re
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    cmd = [get_ffmpeg_path(), '-hide_banner', '-nostats', '-i', str(path), '-map', '0:a:0', '-vn', '-sn', '-dn',
           '-af', 'ebur128=peak=true', '-f', 'null', '-']
    try:
        proc = run(cmd, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return None
    text = proc.stderr or ''
    if proc.returncode or 'LUFS' not in text:
        return None
    summary = text[text.rfind('Summary:'):] if 'Summary:' in text else text
    found_i = re.findall(r'I:\s+(-?[\d.]+|-inf) LUFS', summary)
    found_tp = re.findall(r'Peak:\s+(-?[\d.]+|-inf) dBFS', summary)
    found_lra = re.findall(r'LRA:\s+(-?[\d.]+) LU', summary)
    try:
        values = {'input_i': float(found_i[-1]), 'input_tp': float(found_tp[-1]),
                  'input_lra': float(found_lra[-1]) if found_lra else 0.0}
    except (IndexError, ValueError):
        return None
    if values['input_i'] <= -60 or any(abs(v) == float('inf') or v != v for v in values.values()):
        return None
    return values


def loudness_ok(measured: dict | None) -> bool:
    return bool(measured) and abs(measured['input_i'] - TARGET_I) <= TOLERANCE_LU \
        and measured['input_tp'] <= TRUE_PEAK_CEILING


def correction_filter(measured: dict, gain: float | None = None, limit_db: float = _LIMIT_DB) -> str:
    """Exact gain to -14 LUFS; a 4x oversampled limiter only when that gain would push peaks over."""
    gain = TARGET_I - measured['input_i'] if gain is None else gain
    peak_after = measured['input_tp'] + gain
    chain = f'{_RESAMPLE},volume={gain:.2f}dB'
    if peak_after > limit_db:
        limit = 10 ** (limit_db / 20)
        chain += f',aresample=192000,alimiter=limit={limit:.4f}:attack=1:release=60:level=false,aresample=48000'
    return chain


def _summary(measured: dict | None, corrected: int) -> dict:
    if not measured:
        return {'measured': False, 'corrected': corrected}
    return {'measured': True, 'integrated_lufs': round(measured['input_i'], 1),
            'true_peak_dbtp': round(measured['input_tp'], 1), 'lra': round(measured['input_lra'], 1),
            'on_target': loudness_ok(measured), 'corrected': corrected}


def finalize_loudness(path, run, timeout: float, *, bitrate: str = '160k') -> dict:
    """Measure the finished file; re-encode only its audio when it misses -14 LUFS / -1 dBTP.

    Every attempt starts from the file as delivered (no generation loss). After an attempt the gain
    is corrected by what the limiter took away, and the limiter ceiling is lowered by the AAC
    overshoot that was measured. Three attempts at most; any failure keeps the file as it is.
    """
    import os
    from pathlib import Path
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    path = Path(path)
    original = measure_file(path, run, timeout)
    if not original or loudness_ok(original):
        return _summary(original, 0)
    gain, limit_db = TARGET_I - original['input_i'], _LIMIT_DB
    best, best_file, attempts = None, None, 0
    work = path.with_name(f'{path.stem}.loudness{path.suffix}')
    try:
        while attempts < 3:
            attempts += 1
            cmd = [get_ffmpeg_path(), '-v', 'error', '-i', str(path), '-map', '0:v?', '-map', '0:a:0',
                   '-c:v', 'copy', '-af', correction_filter(original, gain, limit_db), '-c:a', 'aac', '-b:a', bitrate,
                   '-movflags', '+faststart', '-y', str(work)]
            try:
                proc = run(cmd, capture_output=True, text=True, timeout=timeout)
            except subprocess.TimeoutExpired:
                break
            if proc.returncode or not work.is_file() or not work.stat().st_size:
                break
            after = measure_file(work, run, timeout)
            if not after:
                break
            if best is None or _closer(after, best):
                best = after
                best_file = path.with_name(f'{path.stem}.loudness-best{path.suffix}')
                os.replace(work, best_file)
            if loudness_ok(after):
                break
            gain += TARGET_I - after['input_i']
            if after['input_tp'] > TRUE_PEAK_CEILING:
                limit_db -= after['input_tp'] - TRUE_PEAK_CEILING + .2
        if best is not None and _closer(best, original):
            os.replace(best_file, path)
            return _summary(best, attempts)
        return _summary(original, 0)
    finally:
        work.unlink(missing_ok=True)
        path.with_name(f'{path.stem}.loudness-best{path.suffix}').unlink(missing_ok=True)


def _closer(candidate: dict, other: dict) -> bool:
    """True-peak safety first, then distance from -14 LUFS."""
    def score(m):
        return (max(0.0, m['input_tp'] - TRUE_PEAK_CEILING), max(0.0, abs(m['input_i'] - TARGET_I) - TOLERANCE_LU))
    return score(candidate) < score(other)
