"""Plan 3: colour looks previewed through the export's own ffmpeg chain.

The before/after thumbnails in the wizard and the editor are the same frame passed
through ``publish_export.picture_color_filter`` - the filter the render burns - so a
look can never preview one way and export another.
"""
import base64
import subprocess

from backend.services.publish_export import LOOKS, picture_color_filter
from backend.utils.ffmpeg_utils import get_ffmpeg_path

MAX_FRAME_BYTES = 4 * 1024 * 1024


def graded_jpeg(jpeg: bytes, look: str, width: int = 360) -> bytes:
    if look not in LOOKS:
        raise ValueError('Unknown look')
    if not jpeg or len(jpeg) > MAX_FRAME_BYTES:
        raise ValueError('Frame is missing or too large')
    chain = f'scale={int(width)}:-2'
    grade = picture_color_filter(look)
    if grade:
        chain += ',' + grade
    done = subprocess.run([get_ffmpeg_path(), '-v', 'error', '-f', 'image2pipe', '-i', 'pipe:0',
                           '-vf', chain, '-frames:v', '1', '-q:v', '3', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'],
                          input=jpeg, capture_output=True, timeout=30, check=False)
    if done.returncode or not done.stdout:
        raise ValueError('The look preview could not be drawn')
    return done.stdout


def data_url(jpeg: bytes) -> str:
    return 'data:image/jpeg;base64,' + base64.b64encode(jpeg).decode('ascii')


def from_data_url(url: str) -> bytes:
    head, _, payload = (url or '').partition(',')
    if not head.startswith('data:image/') or ';base64' not in head:
        raise ValueError('Expected a base64 image')
    return base64.b64decode(payload, validate=True)


def previews(frame_url: str, looks=LOOKS, width: int = 360) -> dict:
    frame = from_data_url(frame_url)
    return {look: data_url(graded_jpeg(frame, look, width)) for look in looks}
