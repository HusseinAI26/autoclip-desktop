"""Read-only source validation and local preview. Never creates a project."""
import base64
import math
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import urlsplit

from backend.services.publish_export import _probe
from backend.utils.ffmpeg_utils import get_ffmpeg_path


def supported_url(value):
    try:
        parsed = urlsplit(value.strip())
        host = (parsed.hostname or '').lower()
        return (parsed.scheme == 'https' and not parsed.username and not parsed.password
                and parsed.port in (None, 443) and not any(c.isspace() for c in value)
                and any(host == d or host.endswith('.' + d) for d in (
                    'youtube.com', 'youtu.be', 'twitch.tv', 'kick.com', 'bilibili.com', 'b23.tv')))
    except ValueError:
        return False


def inspect_upload(stream, filename):
    if Path(filename or '').suffix.lower() not in ('.mp4', '.mov', '.mkv', '.webm', '.avi'):
        raise ValueError('Choose an MP4, MOV, MKV, WEBM or AVI video.')
    # TemporaryDirectory cleans both successful and failed probes, including MKV/MOV.
    with tempfile.TemporaryDirectory(prefix='autoclip-preview-') as folder:
        path = Path(folder) / 'source.media'
        stream.seek(0)
        try:
            with path.open('wb') as output:
                shutil.copyfileobj(stream, output)
            meta = _probe(path)
            duration = meta.get('duration') or 0
            if not math.isfinite(duration) or duration <= 0 or not meta.get('width') or not meta.get('height'):
                raise ValueError('Cannot read a video stream and duration from this file.')
            thumbnail = None
            try:
                image = subprocess.check_output([
                    get_ffmpeg_path(), '-v', 'error', '-i', str(path), '-frames:v', '1',
                    '-vf', 'scale=960:540:force_original_aspect_ratio=decrease',
                    '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
                ], stderr=subprocess.DEVNULL, timeout=20)
                if image:
                    thumbnail = 'data:image/jpeg;base64,' + base64.b64encode(image).decode('ascii')
            except (OSError, subprocess.SubprocessError):
                pass  # Valid metadata is usable even when thumbnail decoding fails.
            from backend.services.studio import facecam_detect
            token = None
            try:
                token = facecam_detect.keep_inspected(path)
            except OSError:
                pass  # the layout editor then falls back to the thumbnail
            return {**meta, 'title': Path(filename or 'Video').stem, 'thumbnail': thumbnail,
                    'inspect_token': token, 'layout_key': facecam_detect.source_key(filename=filename)}
        finally:
            stream.seek(0)
