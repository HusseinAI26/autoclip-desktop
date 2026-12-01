"""English-only app (plan 1, item 4): Chinese user messages become English at the boundary.

The backend still holds Chinese literals: model prompts, Chinese-speech rules and messages.
Rewriting all of them in place would change prompts and detection logic, so user-visible text is
translated where it leaves the backend instead:

* JSON API responses: string values under message-like keys (``message``, ``error``, ``detail``,
  ``hint``, ``warnings`` ...). User content such as clip titles and subtitles is never touched.
* Log records: the format string of every log line.

``english_messages.json`` maps the exact Chinese sentence (or a fragment used to build one) to
English. Exact matches win; otherwise known fragments are replaced longest first.
"""
from __future__ import annotations

import json
import logging
import re
from functools import lru_cache
from pathlib import Path

_CJK = re.compile(r'[　-〿一-鿿＀-￯]')
_HAN = re.compile(r'[一-鿿]')
MESSAGE_KEYS = frozenset({
    'message', 'error', 'detail', 'hint', 'warning', 'warnings', 'msg', 'error_message', 'user_message',
    'reason', 'status_text', 'stage_message', 'description_text', 'notice', 'suggestion', 'next_step',
    'failure', 'cause', 'action', 'tip', 'summary_message', 'progress_message', 'current_step_name',
})
# Short names (production types, presets): exact matches only, never a partial rewrite of user titles.
EXACT_KEYS = frozenset({'label', 'type_label', 'display_name', 'goal_label', 'content_label'})
_PUNCT = str.maketrans({'，': ', ', '。': '. ', '：': ': ', '；': '; ', '！': '! ', '？': '? ',
                        '（': ' (', '）': ') ', '「': '"', '」': '"', '、': ', ', '…': '...'})


@lru_cache(maxsize=1)
def _table():
    path = Path(__file__).with_name('english_messages.json')
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        data = {}
    fragments = sorted((key for key in data if len(_HAN.findall(key)) >= 2), key=len, reverse=True)
    pattern = re.compile('|'.join(re.escape(key) for key in fragments)) if fragments else None
    return data, pattern


def has_chinese(text) -> bool:
    return isinstance(text, str) and bool(_HAN.search(text))


def translate(text):
    """English for a backend message; unknown text is returned unchanged."""
    if not has_chinese(text):
        return text
    table, pattern = _table()
    exact = table.get(text) or table.get(text.strip())
    if exact:
        return exact
    if pattern is None:
        return text
    out = pattern.sub(lambda match: table[match.group(0)], text)
    if out == text:
        return text
    if not _HAN.search(out):
        out = re.sub(r'\s{2,}', ' ', out.translate(_PUNCT)).strip()
    return out


def translate_exact(text):
    if not has_chinese(text):
        return text
    table, _ = _table()
    return table.get(text) or table.get(text.strip()) or text


@lru_cache(maxsize=1)
def _log_pattern():
    table, _ = _table()
    keys = sorted((key for key in table if _HAN.search(key)), key=len, reverse=True)
    return re.compile('|'.join(re.escape(key) for key in keys)) if keys else None


def translate_log(text):
    """English for a log line, also when it was built by an f-string from catalogued pieces.

    Every catalogued piece may be used (even one-character ones such as the seconds unit), but the
    result is kept only when no Chinese is left; otherwise the line stays as written."""
    if not has_chinese(text):
        return text
    exact = translate_exact(text)
    if exact is not text:
        return exact
    pattern = _log_pattern()
    if pattern is None:
        return text
    table, _ = _table()
    out = pattern.sub(lambda match: table[match.group(0)], text)
    if _HAN.search(out):
        return text
    return re.sub(r' {2,}', ' ', out.translate(_PUNCT)).strip()


def translate_payload(value, key=None, depth=0):
    """Translate message-like fields inside a JSON value (in place where possible)."""
    if depth > 12:
        return value
    if isinstance(value, dict):
        for name, item in list(value.items()):
            if isinstance(item, str):
                if name in MESSAGE_KEYS:
                    value[name] = translate(item)
                elif name in EXACT_KEYS:
                    value[name] = translate_exact(item)
            else:
                value[name] = translate_payload(item, name, depth + 1)
        return value
    if isinstance(value, list):
        if key in MESSAGE_KEYS:
            return [translate(item) if isinstance(item, str) else translate_payload(item, key, depth + 1) for item in value]
        return [translate_payload(item, key, depth + 1) for item in value]
    if isinstance(value, str) and key in MESSAGE_KEYS:
        return translate(value)
    return value


class EnglishLogFilter(logging.Filter):
    """Translate the message of every log record (arguments stay as they are)."""

    def filter(self, record):
        if isinstance(record.msg, str) and _HAN.search(record.msg):
            # Whole lines only: a half-translated log line is harder to read than either language.
            record.msg = translate_log(record.msg)
        return True


def install_log_filter():
    flt = EnglishLogFilter()
    root = logging.getLogger()
    if not any(isinstance(item, EnglishLogFilter) for item in root.filters):
        root.addFilter(flt)
    for handler in root.handlers:
        if not any(isinstance(item, EnglishLogFilter) for item in handler.filters):
            handler.addFilter(flt)


class EnglishResponseMiddleware:
    """Pure ASGI middleware: rewrite JSON response bodies (up to 8 MB) through ``translate_payload``."""

    LIMIT = 8 * 1024 * 1024

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get('type') != 'http':
            await self.app(scope, receive, send)
            return
        state = {'start': None, 'json': False, 'chunks': [], 'size': 0, 'passthrough': False}

        async def wrapped(message):
            kind = message['type']
            if kind == 'http.response.start':
                headers = dict((k.lower(), v) for k, v in message.get('headers') or [])
                ctype = headers.get(b'content-type', b'').decode('latin-1').lower()
                state['json'] = 'application/json' in ctype and b'content-encoding' not in headers
                if not state['json']:
                    await send(message)
                    state['passthrough'] = True
                    return
                state['start'] = message
                return
            if kind != 'http.response.body' or state['passthrough']:
                await send(message)
                return
            state['chunks'].append(message.get('body', b''))
            state['size'] += len(message.get('body', b''))
            if state['size'] > self.LIMIT:
                await send(state['start'])
                await send({'type': 'http.response.body', 'body': b''.join(state['chunks']), 'more_body': message.get('more_body', False)})
                state['passthrough'] = True
                return
            if message.get('more_body'):
                return
            body = b''.join(state['chunks'])
            if _HAN.search(body.decode('utf-8', 'ignore')):
                try:
                    data = json.loads(body)
                    body = json.dumps(translate_payload(data), ensure_ascii=False).encode('utf-8')
                except ValueError:
                    pass
            start = state['start']
            headers = [(k, v) for k, v in start.get('headers') or [] if k.lower() != b'content-length']
            headers.append((b'content-length', str(len(body)).encode('latin-1')))
            await send({**start, 'headers': headers})
            await send({'type': 'http.response.body', 'body': body})

        await self.app(scope, receive, wrapped)
