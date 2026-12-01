"""Project-local assets. Drafts refer to immutable media by ID."""
import hashlib
import json
import math
import os
import re
import subprocess
import tempfile
import uuid
from pathlib import Path

from PIL import Image

from backend.services.studio import store
from backend.utils.ffmpeg_utils import get_ffprobe_path

MAX_BYTES = 256 * 1024 * 1024
FORMATS = {
    '.mp4': ('mov', 'video/mp4'), '.mov': ('mov', 'video/quicktime'),
    '.webm': ('matroska', 'video/webm'),
    '.mp3': ('mp3', 'audio/mpeg'), '.wav': ('wav', 'audio/wav'),
    '.m4a': ('mov', 'audio/mp4'), '.aac': ('aac', 'audio/aac'),
    '.ogg': ('ogg', 'audio/ogg'), '.oga': ('ogg', 'audio/ogg'), '.opus': ('ogg', 'audio/ogg'),
    '.flac': ('flac', 'audio/flac'),
    '.png': ('image2', 'image/png'), '.jpg': ('image2', 'image/jpeg'), '.jpeg': ('image2', 'image/jpeg'),
}


def _directory(project_id):
    return store.directory(project_id) / 'studio-media'


def _metadata(directory, asset_id):
    if not re.fullmatch(r'[a-f0-9]{32}', asset_id):
        raise ValueError('Invalid asset ID.')
    path = directory / f'{asset_id}.json'
    if not path.is_file():
        raise FileNotFoundError('Media asset was not found.')
    return json.loads(path.read_text(encoding='utf-8'))


def _file(directory, item):
    return directory / (item['id'] + item['extension'])


def _public(directory, item):
    return {key: val for key, val in item.items() if key != 'sha256'} | {
        'missing': not _file(directory, item).is_file(),
    }


def list_assets(project_id):
    directory = _directory(project_id)
    return [_public(directory, _metadata(directory, path.stem))
            for path in sorted(directory.glob('*.json')) if re.fullmatch(r'[a-f0-9]{32}', path.stem)]


def supports_role(kind, role):
    if role == 'sound':
        return kind == 'audio'
    if role in ('logo', 'banner', 'sticker'):
        return kind == 'image'
    return kind in ('image', 'video')


def validate_layers(project_id, layers):
    directory = _directory(project_id)
    for layer in layers:
        item = _metadata(directory, layer.asset_id)
        if not supports_role(item['kind'], layer.role):
            raise ValueError('A media layer references an incompatible asset.')


def resolve(project_id, asset_id):
    directory = _directory(project_id)
    item = _metadata(directory, asset_id)
    path = _file(directory, item)
    if not path.is_file():
        raise FileNotFoundError('Media file is missing. Relink it in the media library.')
    return item, path


def _inspect(path, extension):
    demuxer, mime = FORMATS[extension]
    kind = mime.split('/')[0]
    if kind == 'image':
        try:
            with Image.open(path) as image:
                expected = 'PNG' if extension == '.png' else 'JPEG'
                if image.format != expected or max(image.size) > 4096 or getattr(image, 'is_animated', False):
                    raise ValueError('Use a static PNG or JPEG up to 4096 pixels per side.')
                width, height = image.size
                image.verify()
        except (OSError, Image.DecompressionBombError) as error:
            raise ValueError('Could not read the image.') from error
        return {'kind': kind, 'duration': None, 'width': width, 'height': height}
    try:
        result = subprocess.run([get_ffprobe_path(), '-v', 'error', '-protocol_whitelist', 'file',
                                 '-f', demuxer, '-show_streams', '-show_format', '-of', 'json', str(path)],
                                check=True, capture_output=True, timeout=15)
        info = json.loads(result.stdout)
        stream = next(stream for stream in info['streams'] if stream['codec_type'] == kind
                      and not stream.get('disposition', {}).get('attached_pic'))
        duration = float(stream.get('duration') or info['format']['duration'])
        width, height = stream.get('width'), stream.get('height')
    except (subprocess.SubprocessError, StopIteration, KeyError, TypeError, ValueError) as error:
        raise ValueError('Could not read the media file.') from error
    if not math.isfinite(duration) or duration <= 0 or (kind == 'video' and not (
            width and height and max(width, height) <= 4096)):
        raise ValueError('Media must have a readable duration and dimensions up to 4096 pixels per side.')
    return {'kind': kind, 'duration': duration, 'width': width, 'height': height}


def _write_metadata(directory, item):
    with tempfile.NamedTemporaryFile(dir=directory, encoding='utf-8', mode='w', suffix='.tmp', delete=False) as staged:
        temporary = Path(staged.name)
        json.dump(item, staged, ensure_ascii=False)
    try:
        os.replace(temporary, directory / f"{item['id']}.json")
    finally:
        temporary.unlink(missing_ok=True)


def ingest(project_id, stream, filename, *, relink=None, provenance=None):
    name = Path((filename or '').replace('\\', '/')).name[:240]
    extension = Path(name).suffix.lower()
    if extension not in FORMATS:
        raise ValueError('Choose an MP4, MOV, WebM, PNG, JPEG, MP3, WAV, M4A, AAC, Ogg, Opus, or FLAC file.')
    directory = _directory(project_id)
    directory.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        digest = hashlib.sha256()
        size = 0
        with tempfile.NamedTemporaryFile(dir=directory, suffix=extension, delete=False) as staged:
            temporary = Path(staged.name)
            while chunk := stream.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_BYTES:
                    raise ValueError('Media files must be 256 MiB or smaller.')
                digest.update(chunk)
                staged.write(chunk)
        sha256 = digest.hexdigest()
        if relink:
            item = _metadata(directory, relink)
            if item['sha256'] != sha256:
                raise ValueError('Relink requires the original file contents. Import a new asset to replace it.')
            with store.lock:
                if not _file(directory, item).is_file():
                    os.replace(temporary, _file(directory, item))
            return _public(directory, item)
        item = {'id': uuid.uuid4().hex, 'name': name, 'extension': extension, 'size': size, 'sha256': sha256,
                'notes': '', 'favorite': False, 'source': None, 'credit': None, 'license_url': None,
                'provider': 'local', 'license_label': '',
                **_inspect(temporary, extension), **(provenance or {})}
        with store.lock:
            os.replace(temporary, _file(directory, item))
            try:
                _write_metadata(directory, item)
            except BaseException:
                _file(directory, item).unlink(missing_ok=True)
                raise
        return _public(directory, item)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def update(project_id, asset_id, values):
    directory = _directory(project_id)
    with store.lock:
        item = _metadata(directory, asset_id)
        if item.get('provider', 'local') != 'local' and 'license_label' in values:
            raise ValueError('Provider license information is read-only.')
        item.update(values)
        _write_metadata(directory, item)
    return _public(directory, item)
