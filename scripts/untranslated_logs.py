"""List developer log messages that still read as Chinese after backend/core/english.py.

Read-only: it parses every backend module with ``ast`` and looks at the first argument of
``logger.debug/info/warning/error/exception/critical`` calls (plain strings and the fixed parts of
f-strings). Source files are never rewritten here; English goes into
backend/core/english_messages.json, which english.py applies to every log record.

    python scripts/untranslated_logs.py            # summary
    python scripts/untranslated_logs.py --list     # every untranslated piece as JSON
"""
from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.core import english  # noqa: E402

LEVELS = {'debug', 'info', 'warning', 'warn', 'error', 'exception', 'critical', 'log'}


def _is_logger(node: ast.AST) -> bool:
    if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in LEVELS):
        return False
    target = node.func.value
    name = target.id if isinstance(target, ast.Name) else target.attr if isinstance(target, ast.Attribute) else ''
    return 'log' in name.lower()


def pieces(tree: ast.AST):
    """(line, kind, text) for every Chinese string piece of a log message."""
    for node in ast.walk(tree):
        if not _is_logger(node) or not node.args:
            continue
        arg = node.args[1] if node.func.attr == 'log' and len(node.args) > 1 else node.args[0]
        if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
            yield node.lineno, 'template', arg.value
        elif isinstance(arg, ast.JoinedStr):
            # The whole line as it is logged, with a sample value in every {...}.
            yield node.lineno, 'fstring', ''.join(part.value if isinstance(part, ast.Constant) else '7'
                                                  for part in arg.values)
        elif isinstance(arg, ast.BinOp):  # "..." % args or "a" + b
            for sub in ast.walk(arg):
                if isinstance(sub, ast.Constant) and isinstance(sub.value, str):
                    yield node.lineno, 'concat-part', sub.value


def scan(root: Path = ROOT / 'backend'):
    total, missing = 0, []
    for path in sorted(root.rglob('*.py')):
        if 'tests' in path.parts:
            continue
        try:
            tree = ast.parse(path.read_text(encoding='utf-8'))
        except (SyntaxError, UnicodeDecodeError):
            continue
        for line, kind, text in pieces(tree):
            if not english.has_chinese(text):
                continue
            total += 1
            if english.has_chinese(english.translate_log(text)):
                missing.append({'file': str(path.relative_to(ROOT)).replace('\\', '/'), 'line': line, 'kind': kind, 'text': text})
    return total, missing


if __name__ == '__main__':
    total, missing = scan()
    if '--list' in sys.argv:
        sys.stdout.reconfigure(encoding='utf-8')
        print(json.dumps(missing, ensure_ascii=False, indent=1))
    else:
        print(f'Chinese log pieces: {total}; still Chinese after translation: {len(missing)}; '
              f'unique texts: {len({m["text"] for m in missing})}')
