"""Claude (Anthropic Messages API) for clip analysis — plan 4.

The rest of the backend speaks OpenAI chat/completions. Anthropic's own protocol is
``POST /v1/messages`` with ``x-api-key``; sending it OpenAI requests only produced 404s,
so the Anthropic preset never worked. This module is the one place that talks to Claude.

It uses the official ``anthropic`` SDK when that package is installed. The 1.6.4 desktop
bundle does not ship it yet, so the same request is then sent directly over HTTP with the
documented headers. Both paths return the joined text blocks of the reply.

The user brings their own key. Nothing here stores, logs or invents a key.
"""
from __future__ import annotations

import logging
from typing import Any, Optional
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

PROTOCOL = 'anthropic-messages'
DEFAULT_BASE_URL = 'https://api.anthropic.com'
API_VERSION = '2023-06-01'
# The cheap default: Claude Haiku 5.5 ($0.10 / $0.50 per million tokens at the time of writing).
CHEAP_MODEL = 'claude-haiku-5-5'
DEFAULT_MAX_TOKENS = 16000
DEFAULT_TIMEOUT = 300.0


class ClaudeRefusal(RuntimeError):
    """Claude declined the request (stop_reason == "refusal")."""


class ClaudeHTTPError(RuntimeError):
    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code


def is_anthropic_protocol(protocol: Optional[str]) -> bool:
    return (protocol or '').strip().lower() == PROTOCOL


def root_url(base_url: Optional[str]) -> str:
    """API root without a trailing ``/v1`` (the SDK and the HTTP path both add it)."""
    base = (base_url or DEFAULT_BASE_URL).strip().rstrip('/')
    if base.endswith('/v1'):
        base = base[:-3]
    return base or DEFAULT_BASE_URL


def messages_url(base_url: Optional[str]) -> str:
    return root_url(base_url) + '/v1/messages'


def request_body(model: str, prompt: str, *, max_tokens: int = DEFAULT_MAX_TOKENS,
                 effort: Optional[str] = 'low') -> dict[str, Any]:
    """One user turn. Effort ``low`` keeps clip picking cheap; no sampling params (they 400 on new API versions)."""
    body: dict[str, Any] = {
        'model': model,
        'max_tokens': int(max_tokens),
        'messages': [{'role': 'user', 'content': prompt}],
    }
    if effort:
        body['output_config'] = {'effort': effort}
    return body


def reply_text(reply: Any) -> str:
    """Joined text blocks from an SDK Message or the raw JSON dict; raises on a refusal."""
    if isinstance(reply, dict):
        stop = reply.get('stop_reason')
        blocks = reply.get('content') or []
        texts = [b.get('text') or '' for b in blocks if isinstance(b, dict) and b.get('type') == 'text']
    else:
        stop = getattr(reply, 'stop_reason', None)
        texts = [getattr(b, 'text', '') or '' for b in (getattr(reply, 'content', None) or [])
                 if getattr(b, 'type', '') == 'text']
    if stop == 'refusal':
        raise ClaudeRefusal('Claude declined this request')
    return ''.join(texts)


def usage_of(reply: Any) -> dict[str, Any]:
    usage = reply.get('usage') if isinstance(reply, dict) else getattr(reply, 'usage', None)
    if usage is None:
        return {}
    get = (lambda k: usage.get(k)) if isinstance(usage, dict) else (lambda k: getattr(usage, k, None))
    prompt, completion = get('input_tokens'), get('output_tokens')
    total = (prompt or 0) + (completion or 0) if (prompt is not None or completion is not None) else None
    return {'prompt_tokens': prompt, 'completion_tokens': completion, 'total_tokens': total}


def _sdk():
    try:
        import anthropic  # type: ignore
        return anthropic
    except ImportError:
        return None


def create(api_key: str, model: str, prompt: str, *, base_url: Optional[str] = None,
           max_tokens: int = DEFAULT_MAX_TOKENS, effort: Optional[str] = 'low',
           timeout: float = DEFAULT_TIMEOUT, http=None) -> tuple[str, dict[str, Any]]:
    """Send one prompt to Claude. Returns ``(text, usage)``.

    ``http`` is a test seam: an object with ``post(url, json=, headers=, timeout=)``.
    """
    if not (api_key or '').strip():
        raise ClaudeHTTPError(401, 'Add your Anthropic API key in Settings → Providers')
    body = request_body(model, prompt, max_tokens=max_tokens, effort=effort)
    sdk = None if http is not None else _sdk()
    if sdk is not None:
        client = sdk.Anthropic(api_key=api_key, base_url=root_url(base_url), timeout=timeout, max_retries=2)
        # Streaming keeps a long reply from tripping an idle-socket timeout.
        with client.messages.stream(**body) as stream:
            message = stream.get_final_message()
        return reply_text(message), usage_of(message)
    headers = {'x-api-key': api_key, 'anthropic-version': API_VERSION, 'content-type': 'application/json'}
    if http is None:
        import httpx
        with httpx.Client(timeout=timeout) as client:
            response = client.post(messages_url(base_url), json=body, headers=headers)
    else:
        response = http.post(messages_url(base_url), json=body, headers=headers, timeout=timeout)
    status = int(getattr(response, 'status_code', 0) or 0)
    if status >= 400:
        try:
            detail = (response.json().get('error') or {}).get('message') or ''
        except Exception:  # noqa: BLE001 - a non-JSON error body
            detail = ''
        raise ClaudeHTTPError(status, f'Claude request failed (HTTP {status}) {detail}'.strip())
    data = response.json()
    return reply_text(data), usage_of(data)


def host_of(base_url: Optional[str]) -> str:
    return urlparse(root_url(base_url)).hostname or ''
