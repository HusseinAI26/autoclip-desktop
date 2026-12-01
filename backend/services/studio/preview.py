"""Local H.264 preview proxy; source media is immutable.

Plan 5: the copy is a light proxy (at most 720p, 30 fps, a keyframe every second so scrubbing
seeks instantly), encoded on the hardware encoder when it works. ``status`` says whether the source
is heavy enough that the editor should prepare it on its own (AV1/HEVC/VP9, above 1080p, above
30 fps or above 12 Mbps), and reports real encode progress with a remaining-time estimate.
"""
from backend.core.failure_codes import UserFacingError
from concurrent.futures import ThreadPoolExecutor
import hashlib
from pathlib import Path
import json
import subprocess
import threading
import time
import uuid

from backend.core import project_cancellation
from backend.core.sentry_setup import capture_studio_exception
from backend.services.studio import jobs, store
from backend.utils.ffmpeg_utils import get_ffmpeg_path

_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix='source-preview')
_lock = threading.RLock()
_states = {}


def _paths(project_id):
    source = jobs.source(project_id)
    stat = source.stat()
    identity = f'{source.resolve()}:{stat.st_size}:{stat.st_mtime_ns}'
    token = hashlib.sha256(identity.encode()).hexdigest()[:24]
    output = store.directory(project_id) / 'output' / 'preview' / f'{token}.mp4'
    return source, output, token


_LIGHT_CODECS = {'h264'}
_probes: dict[str, dict] = {}


def _probe(source: Path, token: str) -> dict:
    if token in _probes:
        return _probes[token]
    from backend.utils.ffmpeg_utils import get_ffprobe_path
    info = {}
    try:
        proc = subprocess.run([get_ffprobe_path(), '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                               'stream=codec_name,height,avg_frame_rate,bit_rate:format=duration,bit_rate', '-of', 'json', str(source)],
                              capture_output=True, text=True, timeout=30)
        data = json.loads(proc.stdout or '{}')
        stream = (data.get('streams') or [{}])[0]
        num, _, den = str(stream.get('avg_frame_rate') or '0/1').partition('/')
        info = {'codec': stream.get('codec_name') or '', 'height': int(stream.get('height') or 0),
                'fps': round(float(num) / float(den or 1), 2) if float(den or 1) else 0,
                'bitrate': int(stream.get('bit_rate') or (data.get('format') or {}).get('bit_rate') or 0),
                'duration': float((data.get('format') or {}).get('duration') or 0)}
    except (OSError, ValueError, subprocess.SubprocessError, ZeroDivisionError):
        info = {}
    _probes[token] = info
    return info


def heavy_source(info: dict) -> bool:
    """Sources the editor should not scrub directly: AV1/HEVC/VP9, >1080p, >30 fps or >12 Mbps."""
    if not info:
        return False
    return (info.get('codec', 'h264') not in _LIGHT_CODECS or info.get('height', 0) > 1080
            or info.get('fps', 0) > 31 or info.get('bitrate', 0) > 12_000_000)


def status(project_id):
    source, output, token = _paths(project_id)
    with _lock:
        if output.is_file() and output.stat().st_size:
            return {'status': 'completed', 'version': token}
        current = _states.get(token, {'status': 'idle'})
        # A deleted cache must be regeneratable in the same backend process.
        state = {'status': 'idle'} if current['status'] == 'completed' else dict(current)
    if state['status'] == 'idle':
        state['recommended'] = heavy_source(_probe(source, token))
    return state


def start(project_id):
    with _lock:
        source, output, token = _paths(project_id)
        current = status(project_id)
        if current['status'] in ('queued', 'running', 'completed'):
            return current
        if any(s['status'] in ('queued', 'running') for s in _states.values()):
            raise UserFacingError('已有兼容预览正在生成，请稍后重试')
        while len(_states) >= 64:
            del _states[next(iter(_states))]
        _states[token] = {'status': 'queued', 'project_id': project_id}
        try:
            _executor.submit(_convert, project_id, source, output, token)
        except Exception:
            _states.pop(token, None)
            raise UserFacingError('兼容预览未能启动，请重试') from None
        return dict(_states[token])


def ready_file(project_id):
    _, output, _ = _paths(project_id)
    if not output.is_file() or not output.stat().st_size:
        raise FileNotFoundError('兼容预览尚未生成')
    return output


def _convert(project_id: str, source: Path, output: Path, token: str):
    temporary = output.with_name(f'{output.stem}.{uuid.uuid4().hex}.tmp.mp4')
    with _lock:
        _states[token] = {'status': 'running', 'project_id': project_id}
    try:
        with project_cancellation.bind(project_id):
            project_cancellation.checkpoint(project_id)
            output.parent.mkdir(parents=True, exist_ok=True)
            from backend.services import render_limits, video_encoder
            from backend.services.studio.encode_progress import watched
            length = _probe(source, token).get('duration') or 0
            head = [get_ffmpeg_path(), '-nostdin', '-v', 'error', *render_limits.input_args(), '-i', str(source),
                    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
                    '-vf', "fps=30,scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1"]
            started = time.monotonic()

            def report(fraction):
                elapsed = time.monotonic() - started
                eta = round(elapsed * (1 - fraction) / fraction) if fraction >= .03 else None
                with _lock:
                    if _states.get(token, {}).get('status') == 'running':
                        _states[token] = {'status': 'running', 'project_id': project_id,
                                          'percent': round(fraction * 100), 'eta_seconds': eta}

            def build(name):
                # A light proxy: ~1.2 Mbps 720p, one keyframe per second for instant seeking.
                codec = video_encoder.quality_args(1280, 720, 'compact', name)
                return [*head, *codec, '-g', '30', *render_limits.output_args(), '-c:a', 'aac', '-b:a', '128k',
                        '-movflags', '+faststart', '-y', str(temporary)]

            def run(full):
                full, priority = render_limits.low_priority(full)
                with watched(full, output.with_suffix('.progress'), length, report) as command:
                    return project_cancellation.run(command, capture_output=True, timeout=max(900, length * 2), **priority)

            proc = video_encoder.run_with_fallback(build, run)
            if proc.returncode:
                raise subprocess.CalledProcessError(proc.returncode, proc.args)
            project_cancellation.checkpoint(project_id)
            if not temporary.is_file() or not temporary.stat().st_size:
                raise ValueError('empty preview')
            if not source.exists() or not output.parent.exists():
                raise FileNotFoundError('source removed')
            temporary.replace(output)
            with _lock:
                _states[token] = {'status': 'completed', 'version': token}
    except project_cancellation.ProjectDeleted:
        with _lock:
            _states.pop(token, None)
    except project_cancellation.JobStopped:
        with _lock:
            _states[token] = {'status': 'cancelled'}
    except Exception as error:
        capture_studio_exception(error, 'render')
        with _lock:
            _states[token] = {'status': 'failed', 'error': '兼容预览生成失败，请检查视频文件后重试'}
    finally:
        temporary.unlink(missing_ok=True)
