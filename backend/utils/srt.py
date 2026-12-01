"""Plan 8: a small SRT reader/writer of our own, replacing the GPL-3 `pysrt` package.

Only what AutoClip uses: ``open`` / ``from_string`` -> ``SubRipFile`` (a list of ``SubRipItem``
with ``index``, ``start``, ``end``, ``text``), ``SubRipTime`` with ``ordinal`` (milliseconds),
``hours``/``minutes``/``seconds``/``milliseconds``, ``shift(seconds=)`` and ``str()`` as
``HH:MM:SS,mmm``, and ``SubRipFile.save``. Same names as pysrt, so call sites only change the
import. Parsing is lenient like pysrt: unreadable blocks are skipped.
"""
from __future__ import annotations

import re
from pathlib import Path

_TIME = re.compile(r'(\d+):(\d{1,2}):(\d{1,2})(?:[,.](\d{1,3}))?')
_ARROW = re.compile(r'^\s*(\S+)\s*-->\s*(\S+)')


class SubRipTime:
    def __init__(self, hours: float = 0, minutes: float = 0, seconds: float = 0, milliseconds: float = 0):
        self.ordinal = int(round(((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds))

    @classmethod
    def from_ordinal(cls, ordinal: int) -> 'SubRipTime':
        time = cls()
        time.ordinal = int(ordinal)
        return time

    @classmethod
    def from_string(cls, text: str) -> 'SubRipTime':
        match = _TIME.fullmatch(text.strip())
        if not match:
            raise ValueError(f'Invalid SRT time: {text!r}')
        h, m, s, ms = match.groups()
        return cls(int(h), int(m), int(s), int((ms or '0').ljust(3, '0')[:3]))

    @property
    def hours(self) -> int:
        return self.ordinal // 3_600_000

    @property
    def minutes(self) -> int:
        return self.ordinal // 60_000 % 60

    @property
    def seconds(self) -> int:
        return self.ordinal // 1000 % 60

    @property
    def milliseconds(self) -> int:
        return self.ordinal % 1000

    def shift(self, hours: float = 0, minutes: float = 0, seconds: float = 0, milliseconds: float = 0) -> None:
        self.ordinal += int(round(((hours * 60 + minutes) * 60 + seconds) * 1000 + milliseconds))

    def __str__(self) -> str:
        value = max(0, self.ordinal)
        return f'{value // 3_600_000:02d}:{value // 60_000 % 60:02d}:{value // 1000 % 60:02d},{value % 1000:03d}'

    def __repr__(self) -> str:
        return f'SubRipTime({self})'

    def __eq__(self, other) -> bool:
        return isinstance(other, SubRipTime) and other.ordinal == self.ordinal

    def __lt__(self, other) -> bool:
        return self.ordinal < other.ordinal


class SubRipItem:
    def __init__(self, index: int = 0, start: SubRipTime | None = None, end: SubRipTime | None = None, text: str = ''):
        self.index = index
        self.start = start if start is not None else SubRipTime()
        self.end = end if end is not None else SubRipTime()
        self.text = text

    def shift(self, *args, **kwargs) -> None:
        self.start.shift(*args, **kwargs)
        self.end.shift(*args, **kwargs)

    def __str__(self) -> str:
        return f'{self.index}\n{self.start} --> {self.end}\n{self.text}\n'


class SubRipFile(list):
    def save(self, path, encoding: str = 'utf-8') -> None:
        Path(path).write_text('\n'.join(str(item) for item in self), encoding=encoding)

    @property
    def text(self) -> str:
        return '\n'.join(item.text for item in self)


def from_string(source: str) -> SubRipFile:
    out = SubRipFile()
    lines = source.lstrip('﻿').replace('\r\n', '\n').replace('\r', '\n').split('\n')
    i = 0
    while i < len(lines):
        match = _ARROW.match(lines[i])
        if not match:
            i += 1
            continue
        try:
            start, end = SubRipTime.from_string(match.group(1)), SubRipTime.from_string(match.group(2))
        except ValueError:
            i += 1
            continue
        index_line = lines[i - 1].strip() if i > 0 else ''
        index = int(index_line) if index_line.isdigit() else len(out) + 1
        text_lines = []
        i += 1
        while i < len(lines) and lines[i].strip() != '':
            if _ARROW.match(lines[i]):
                break
            text_lines.append(lines[i])
            i += 1
        # A trailing number line belongs to the next cue (its index), not to this text.
        if text_lines and text_lines[-1].strip().isdigit() and i < len(lines) and _ARROW.match(lines[i]):
            text_lines.pop()
        out.append(SubRipItem(index, start, end, '\n'.join(text_lines)))
    return out


def open(path, encoding: str = 'utf-8') -> SubRipFile:  # noqa: A001 - mirrors pysrt.open
    with Path(path).open('r', encoding=encoding) as handle:
        return from_string(handle.read())
