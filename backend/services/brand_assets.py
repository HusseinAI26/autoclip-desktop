"""Brand assets for the Home page (reference "Brand Assets"): a square logo and a wide banner.

Files live in <data>/brand/{logo,banner}.<ext>; one image per kind, replaced on upload.
"""
from __future__ import annotations

from pathlib import Path

KINDS = ('logo', 'banner')
TYPES = {'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif'}
MAX_BYTES = 10 * 1024 * 1024


def directory() -> Path:
    from backend.core.path_utils import get_data_directory
    path = get_data_directory() / 'brand'
    path.mkdir(parents=True, exist_ok=True)
    return path


def find(kind: str) -> Path | None:
    if kind not in KINDS:
        raise ValueError(f'Unknown brand asset: {kind}')
    return next((path for path in directory().glob(f'{kind}.*') if path.suffix in TYPES.values()), None)


def listing() -> dict[str, dict | None]:
    out = {}
    for kind in KINDS:
        path = find(kind)
        out[kind] = {'updated': int(path.stat().st_mtime)} if path else None
    return out


def save(kind: str, content_type: str, data: bytes) -> dict:
    if kind not in KINDS:
        raise ValueError(f'Unknown brand asset: {kind}')
    extension = TYPES.get((content_type or '').split(';')[0].strip().lower())
    if not extension:
        raise ValueError('Choose a PNG, JPG, WebP or GIF image.')
    if not data or len(data) > MAX_BYTES:
        raise ValueError('The image must be under 10 MB.')
    for old in directory().glob(f'{kind}.*'):
        old.unlink(missing_ok=True)
    target = directory() / f'{kind}{extension}'
    temporary = target.with_suffix(target.suffix + '.tmp')
    temporary.write_bytes(data)
    temporary.replace(target)
    return listing()


def remove(kind: str) -> dict:
    path = find(kind)
    if path:
        path.unlink(missing_ok=True)
    return listing()
