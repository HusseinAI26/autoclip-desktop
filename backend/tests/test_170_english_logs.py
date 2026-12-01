"""1.7.0 item 5: every Chinese developer log message reaches the log in English.

Source files keep their Chinese literals (prompts and rules are never rewritten); the English comes
from english_messages.json through english.EnglishLogFilter. scripts/untranslated_logs.py lists any
new log message that is missing from the catalogue, and this test keeps that list empty.
"""
import importlib.util
import logging
from pathlib import Path

from backend.core import english

ROOT = Path(__file__).resolve().parents[2]


def _scanner():
    spec = importlib.util.spec_from_file_location('untranslated_logs', ROOT / 'scripts' / 'untranslated_logs.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_no_log_message_stays_chinese():
    total, missing = _scanner().scan()
    assert total > 1000  # the scanner really reads the backend
    assert missing == [], missing[:5]


def test_fstring_log_line_comes_out_english():
    project, count = 'abc123', 4
    record = logging.LogRecord('x', logging.INFO, __file__, 1, f'开始保存项目 {project}，共{count}个块', None, None)
    english.EnglishLogFilter().filter(record)
    message = record.getMessage()
    assert not english.has_chinese(message), message
    assert 'abc123' in message and '4' in message


def test_half_translated_lines_stay_as_written():
    text = '开始保存项目 abc 这是一个没有收录的句子'
    assert english.translate_log(text) == text


def test_prompts_are_not_touched_by_the_scanner():
    # Only logger calls are read; a prompt constant elsewhere keeps its Chinese.
    from backend.services.studio import intelligence
    import inspect
    assert english.has_chinese(inspect.getsource(intelligence.text_json))
