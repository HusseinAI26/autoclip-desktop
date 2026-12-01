"""Stock footage key (plan 4): the user's own free Pexels key, set in Settings.

Before 1.6.4 stock footage read only a ``PEXELS_API_KEY`` environment variable that a desktop
user cannot set, so "Enable stock footage" silently added nothing. The key now lives next to the
other provider keys in the data folder (``stock-footage.json``); the environment variable still
wins when an operator sets it. The key is never returned to the client, only whether one is set.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
from pathlib import Path

logger = logging.getLogger(__name__)

FILE = 'stock-footage.json'
KEY_PATTERN = re.compile(r'^[A-Za-z0-9]{20,100}$')
_lock = threading.Lock()


def path() -> Path:
    from backend.core.path_utils import get_data_directory
    return get_data_directory() / FILE


def _read() -> dict:
    try:
        data = json.loads(path().read_text(encoding='utf-8'))
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        logger.warning('%s is unreadable; stock footage has no saved key', FILE)
        return {}


def pexels_key() -> str:
    env = os.getenv('PEXELS_API_KEY', '').strip()
    if env:
        return env
    value = _read().get('pexels_api_key')
    return value.strip() if isinstance(value, str) else ''


def status() -> dict:
    env = bool(os.getenv('PEXELS_API_KEY', '').strip())
    return {'provider': 'pexels', 'has_key': bool(pexels_key()), 'source': 'environment' if env else 'settings',
            'signup_url': 'https://www.pexels.com/api/'}


def save_key(key: str | None) -> dict:
    """Store (or with '' / None, remove) the Pexels key. Raises ValueError on an obviously wrong value."""
    value = (key or '').strip()
    if value and not KEY_PATTERN.fullmatch(value):
        raise ValueError('That does not look like a Pexels API key (letters and digits only).')
    with _lock:
        data = _read()
        if value:
            data['pexels_api_key'] = value
        else:
            data.pop('pexels_api_key', None)
        target = path()
        target.parent.mkdir(parents=True, exist_ok=True)
        temp = target.with_suffix('.tmp')
        temp.write_text(json.dumps(data, indent=2), encoding='utf-8')
        os.replace(temp, target)
    return status()


def check_key(key: str, *, http=None) -> bool:
    """One tiny search with the key; True when Pexels accepts it."""
    import httpx
    client = http or httpx.Client(timeout=10, follow_redirects=False)
    try:
        response = client.get('https://api.pexels.com/v1/videos/search', params={'query': 'city', 'per_page': 1},
                              headers={'Authorization': key})
        return response.status_code == 200
    except Exception:  # noqa: BLE001 - network failures count as "not verified"
        return False
    finally:
        if http is None:
            client.close()
