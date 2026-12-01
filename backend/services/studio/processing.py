"""Optional editing layers for a Studio render."""
import os
import re
from urllib.parse import urlsplit

import httpx


def story_text(rows, fallback):
    for row in rows:
        text = ' '.join((row.get('text') or '').split())
        if text:
            return text
    return fallback


def title_copy(text, style):
    words = text.split()
    if style == 'descriptive':
        return ' '.join(words[:12])[:120].rstrip(' ,!?')
    # A direct quote creates a hook without inventing an event or an outcome.
    return ('“' + ' '.join(words[:8])[:112].rstrip(' ,.!?') + '”') if words else ''


def stock_query(text, suggested=''):
    """Search words for stock footage: the clip picker's suggestion first (plan 4), else transcript words."""
    picked = ' '.join(re.findall(r"[A-Za-z]{3,}", (suggested or '').replace(',', ' ')))[:60].strip()
    if picked:
        return ' '.join(picked.casefold().split()[:4])
    words = re.findall(r"[^\W\d_]{3,}", text.casefold())
    stop = {'the', 'and', 'this', 'that', 'with', 'you', 'your', 'have', 'are', 'was', 'for',
            'just', 'then', 'they', 'said', 'what', 'when', 'like', 'about', 'would', 'into',
            'there', 'here', 'from', 'part', 'clip', 'can', 'not', 'but', 'how'}
    return ' '.join(list(dict.fromkeys(word for word in words if word not in stop))[:4])


def fetch_stock(query, target, *, portrait):
    """Download one short Pexels video without sharing the key with the CDN."""
    from backend.services.studio.stock_settings import pexels_key
    key = pexels_key()
    if not key:
        return {'status': 'skipped', 'reason': 'Add your free Pexels key in Settings → Project defaults'}
    if not query:
        return {'status': 'skipped', 'reason': 'No relevant search terms'}
    try:
        with httpx.Client(timeout=15, follow_redirects=False) as client:
            response = client.get('https://api.pexels.com/v1/videos/search',
                                  params={'query': query, 'orientation': 'portrait' if portrait else 'landscape',
                                          'per_page': 8}, headers={'Authorization': key})
            response.raise_for_status()
            for video in response.json().get('videos', []):
                files = [file for file in video.get('video_files', [])
                         if file.get('file_type') == 'video/mp4' and file.get('width') and file.get('height')]
                files.sort(key=lambda file: abs(min(file['width'], file['height']) - 720))
                for file in files:
                    link = urlsplit(file.get('link', ''))
                    if (link.scheme != 'https' or link.hostname not in {'videos.pexels.com', 'player.vimeo.com'}
                            or link.username or link.password or link.port not in (None, 443)):
                        continue
                    page = urlsplit(video.get('url', ''))
                    if page.scheme != 'https' or page.hostname != 'www.pexels.com' or not page.path.startswith('/video/'):
                        continue
                    with client.stream('GET', link.geturl()) as media:
                        media.raise_for_status()
                        received = 0
                        with target.open('wb') as stream:
                            for chunk in media.iter_bytes():
                                received += len(chunk)
                                if received > 64 * 1024 * 1024:
                                    raise ValueError('Stock download exceeds the per-asset budget')
                                stream.write(chunk)
                        if not received:
                            raise ValueError('Empty stock download')
                    return {'status': 'applied', 'source': page.geturl(),
                            'credit': str((video.get('user') or {}).get('name', 'Pexels'))[:160]}
        return {'status': 'skipped', 'reason': 'No suitable Pexels video'}
    except (httpx.HTTPError, ValueError, TypeError, OSError):
        target.unlink(missing_ok=True)
        return {'status': 'skipped', 'reason': 'Pexels search or download failed'}


def banner_ass(handle, duration):
    from backend.services.studio.packaging_render import _esc, _header, _ts

    text = _esc(' '.join(handle.split()))
    width = min(990, max(280, 105 + len(text) * 32))
    left = (1080 - width) // 2
    right = left + width
    radius, top, bottom = 24, 1660, 1766
    shape = (f'm {left + radius} {top} l {right - radius} {top} '
             f'b {right} {top} {right} {top} {right} {top + radius} '
             f'l {right} {bottom - radius} b {right} {bottom} {right} {bottom} {right - radius} {bottom} '
             f'l {left + radius} {bottom} b {left} {bottom} {left} {bottom} {left} {bottom - radius} '
             f'l {left} {top + radius} b {left} {top} {left} {top} {left + radius} {top}')
    position = r'{\an7\pos(0,0)\bord0\shad0\c&H141414&\alpha&H40&\p1}'
    size = max(8, min(46, int(900 / max(len(text), 1))))
    lyrics = rf'{{\an5\pos(540,1713)\fs{size}\bord0\shad0}}{text}'
    end = _ts(duration)
    return (_header() + f'Dialogue: 0,0:00:00.00,{end},Words,,0,0,0,,{position}{shape}{{\\p0}}\n'
            f'Dialogue: 1,0:00:00.00,{end},Words,,0,0,0,,{lyrics}\n')
