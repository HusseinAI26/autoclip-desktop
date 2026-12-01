"""Search and import from explicitly supported media providers."""
import html
import os
import re
import tempfile
from pathlib import PurePosixPath
from urllib.parse import urlsplit

import httpx

from backend.services.studio import media_library

PEXELS = 'https://api.pexels.com/v1/videos'
COMMONS = 'https://commons.wikimedia.org/w/api.php'
LICENSE = 'https://www.pexels.com/license/'
DOWNLOAD_LIMIT = 64 * 1024 * 1024
USER_AGENT = 'AutoClip/1.5 (https://github.com/zhouxiaoka/autoclip)'
COMMONS_FIELDS = {
    'action': 'query', 'format': 'json', 'formatversion': 2, 'prop': 'imageinfo',
    'iiprop': 'url|mime|size|extmetadata', 'iiextmetadatafilter': 'LicenseUrl|LicenseShortName|Artist',
}


class Unavailable(ValueError):
    pass


def _safe_url(value, hosts, prefix='/'):
    if not isinstance(value, str):
        return None
    try:
        url = urlsplit(value)
        if (url.scheme == 'https' and url.hostname in hosts and not url.username and not url.password
                and url.port in (None, 443) and url.path.startswith(prefix)):
            return url.geturl()
    except ValueError:
        pass
    return None


def _text(value):
    return ' '.join(html.unescape(re.sub(r'<[^>]*>', '', str(value or ''))).split())[:240]


def _pexels_item(row):
    source = _safe_url(row.get('url'), {'www.pexels.com'}, '/video/')
    if not source or not isinstance(row.get('id'), int):
        return None
    candidates = []
    for file in row.get('video_files', []):
        media = _safe_url(file.get('link'), {'videos.pexels.com', 'player.vimeo.com'})
        width, height = file.get('width'), file.get('height')
        if (media and file.get('file_type') == 'video/mp4' and isinstance(width, int)
                and isinstance(height, int) and 0 < min(width, height) <= max(width, height) <= 4096):
            candidates.append((abs(min(width, height) - 720), media))
    if not candidates:
        return None
    return {'id': row['id'], 'name': 'Pexels ' + str(row['id']) + '.mp4', 'source': source,
            'preview': min(candidates)[1], 'credit': _text((row.get('user') or {}).get('name')) or 'Pexels',
            'duration': row.get('duration'), 'license_url': LICENSE, 'license_label': 'Pexels License',
            'provider': 'pexels'}


def _commons_item(row):
    if row.get('ns') != 6 or not isinstance(row.get('pageid'), int) or not row.get('imageinfo'):
        return None
    info = row['imageinfo'][0]
    source = _safe_url(info.get('descriptionurl'), {'commons.wikimedia.org'}, '/wiki/File:')
    media = _safe_url(info.get('url'), {'upload.wikimedia.org'}, '/wikipedia/commons/')
    if (not source or not media or not str(info.get('mime')).startswith(('audio/', 'application/ogg'))
            or not isinstance(info.get('size'), int) or not 0 < info['size'] <= DOWNLOAD_LIMIT):
        return None
    path = PurePosixPath(urlsplit(media).path)
    extension = path.suffix.lower()
    if extension not in media_library.FORMATS or not media_library.FORMATS[extension][1].startswith('audio/'):
        return None
    metadata = info.get('extmetadata') or {}
    license_value = (metadata.get('LicenseUrl') or {}).get('value', '')
    if license_value.startswith('http://creativecommons.org/'):
        license_value = 'https://' + license_value[len('http://'):]
    license_url = _safe_url(license_value, {'creativecommons.org'})
    if not license_url or not re.fullmatch(r'/(?:licenses/by/(?:2[.][05]|3[.]0|4[.]0)|publicdomain/zero/1[.]0)/?',
                                           urlsplit(license_url).path):
        return None
    credit = _text((metadata.get('Artist') or {}).get('value'))
    if not credit and '/licenses/by/' in license_url:
        return None
    name = row.get('title', '').removeprefix('File:').replace('/', '_').replace('\\', '_')
    return {'id': row['pageid'], 'name': (PurePosixPath(name).stem[:225] or 'Wikimedia audio') + extension,
            'source': source, 'preview': media, 'credit': credit, 'duration': None,
            'license_url': license_url, 'license_label': _text((metadata.get('LicenseShortName') or {}).get('value')),
            'provider': 'commons'}


def _provider_client(provider, timeout):
    from backend.services.studio.stock_settings import pexels_key
    key = pexels_key() if provider == 'pexels' else ''
    if provider == 'pexels' and not key:
        raise Unavailable('Add your free Pexels key in Settings → Project defaults to search stock videos.')
    try:
        client = httpx.Client(timeout=timeout, follow_redirects=False, headers={'User-Agent': USER_AGENT})
    except ImportError:
        raise Unavailable('The media provider cannot use the configured proxy.') from None
    return client, key


def _request(client, provider, *, query=None, remote_id=None, key=''):
    if provider == 'pexels':
        endpoint = f'{PEXELS}/videos/{remote_id}' if remote_id else f'{PEXELS}/search'
        response = client.get(endpoint, headers={'Authorization': key},
                              params=None if remote_id else {'query': query, 'per_page': 12})
        response.raise_for_status()
        data = response.json()
        rows = [data] if remote_id else data.get('videos', [])
        pick = _pexels_item
    else:
        params = COMMONS_FIELDS | ({'pageids': remote_id} if remote_id else {
            'generator': 'search', 'gsrnamespace': 6, 'gsrlimit': 20, 'gsrsearch': f'filetype:audio {query}',
        })
        response = client.get(COMMONS, params=params)
        response.raise_for_status()
        data = response.json()
        if 'error' in data:
            raise Unavailable('Wikimedia Commons returned an API error.')
        rows = data.get('query', {}).get('pages', [])
        if not remote_id:
            rows = sorted(rows, key=lambda row: row.get('index', 0))
        pick = _commons_item
    return [item for row in rows if (item := pick(row)) and (not remote_id or item['id'] == remote_id)]


def search(provider, query):
    if not (query := query.strip()):
        raise ValueError('Enter a search term.')
    client, key = _provider_client(provider, timeout=12)
    with client:
        return _request(client, provider, query=query, key=key)


def import_asset(project_id, provider, remote_id):
    client, key = _provider_client(provider, timeout=20)
    with client:
        matches = _request(client, provider, remote_id=remote_id, key=key)
        if not matches:
            raise FileNotFoundError('No supported media is available for this result.')
        item = matches[0]
        with client.stream('GET', item['preview']) as response, tempfile.TemporaryFile() as staged:
            response.raise_for_status()
            received = 0
            for chunk in response.iter_bytes(chunk_size=1024 * 1024):
                received += len(chunk)
                if received > DOWNLOAD_LIMIT:
                    raise ValueError('Provider files must be 64 MiB or smaller.')
                staged.write(chunk)
            if not received:
                raise Unavailable('The provider returned an empty file.')
            staged.seek(0)
            provenance = {key: item[key] for key in ('source', 'credit', 'license_url', 'license_label', 'provider')}
            return media_library.ingest(project_id, staged, item['name'], provenance=provenance)
