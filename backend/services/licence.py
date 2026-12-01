"""Plan 8: offline licence activation with signed keys (Ed25519, no server needed).

A licence key is ``AC1.<payload>.<signature>`` (base64url): the payload is JSON
``{"name", "email", "plan", "seats", "expires"}`` signed with the seller's private key. The app only
holds the seller's PUBLIC key (``backend/assets/licence_public_key.txt``), so keys cannot be forged
from the app. The seller creates the key pair and signs keys with ``scripts/licence_tool.py``.

Until a public key is configured, this is a developer build: activation is shown as "not set up" and
nothing is locked. Whether and how an unlicensed copy is limited is the seller's decision
(``enforced()`` is the switch for that); this module only answers "is this copy licensed".
"""
from __future__ import annotations

import base64
import json
import time
from pathlib import Path
from typing import Any

PREFIX = 'AC1'
PUBLIC_KEY_FILE = Path(__file__).resolve().parents[1] / 'assets' / 'licence_public_key.txt'


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def _b64e(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip('=')


def public_key_text() -> str:
    try:
        return PUBLIC_KEY_FILE.read_text(encoding='utf-8').strip()
    except OSError:
        return ''


def _store() -> Path:
    from backend.core.path_utils import get_data_directory
    return get_data_directory() / 'licence.json'


def verify(key: str, public_key: str | None = None, now: float | None = None) -> dict[str, Any]:
    """Payload of a valid key; raises ValueError with a plain reason otherwise."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    public_key = public_key if public_key is not None else public_key_text()
    if not public_key:
        raise ValueError('This build has no licence key set up.')
    parts = (key or '').strip().split('.')
    if len(parts) != 3 or parts[0] != PREFIX:
        raise ValueError('This is not an AutoClip licence key.')
    try:
        payload_raw, signature = _b64d(parts[1]), _b64d(parts[2])
        Ed25519PublicKey.from_public_bytes(_b64d(public_key)).verify(signature, payload_raw)
        payload = json.loads(payload_raw)
    except (InvalidSignature, ValueError, TypeError):
        raise ValueError('This licence key is not valid.') from None
    expires = payload.get('expires')
    if expires and float(expires) < (now if now is not None else time.time()):
        raise ValueError('This licence key has expired.')
    return payload


def status() -> dict[str, Any]:
    configured = bool(public_key_text())
    if not configured:
        return {'configured': False, 'active': False, 'message': 'Developer build: licence activation is not set up.'}
    try:
        saved = json.loads(_store().read_text(encoding='utf-8'))
        payload = verify(saved.get('key', ''))
    except (OSError, ValueError, TypeError):
        return {'configured': True, 'active': False, 'message': 'Not activated. Paste your licence key.'}
    return {'configured': True, 'active': True, 'name': payload.get('name', ''), 'plan': payload.get('plan', 'standard'),
            'expires': payload.get('expires'), 'message': 'Activated.'}


def activate(key: str) -> dict[str, Any]:
    verify(key)
    target = _store()
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({'key': key.strip(), 'activated_at': int(time.time())}), encoding='utf-8')
    return status()


def deactivate() -> dict[str, Any]:
    _store().unlink(missing_ok=True)
    return status()


def enforced() -> bool:
    """True only when the seller configured a key AND this copy is not activated."""
    current = status()
    return current['configured'] and not current['active']


# Seller side (used by scripts/licence_tool.py; never needed inside the app)
def new_key_pair() -> tuple[str, str]:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    private = Ed25519PrivateKey.generate()
    raw_private = private.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
    raw_public = private.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    return _b64e(raw_private), _b64e(raw_public)


def sign(private_key: str, payload: dict[str, Any]) -> str:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    raw = json.dumps(payload, separators=(',', ':'), ensure_ascii=False).encode()
    signature = Ed25519PrivateKey.from_private_bytes(_b64d(private_key)).sign(raw)
    return f'{PREFIX}.{_b64e(raw)}.{_b64e(signature)}'
