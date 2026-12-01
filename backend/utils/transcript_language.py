"""Write clip text (topics, titles, reasons, collections) in the transcript's language.

The pipeline prompts are Chinese and do not name an output language, so small models
answer in Chinese even for English speech. The adapter detects the transcript language
once and every ``LLMClient`` call in that pipeline run appends one instruction.
Chinese transcripts get no instruction, so their behaviour is unchanged.
"""
from __future__ import annotations

import contextvars
import re
from pathlib import Path
from typing import Optional

_output_language: contextvars.ContextVar[Optional[str]] = contextvars.ContextVar(
    'autoclip_output_language', default=None)

LANGUAGE_NAMES = {
    'en': 'English', 'es': 'Spanish', 'fr': 'French', 'pt': 'Portuguese', 'de': 'German',
    'ja': 'Japanese', 'ko': 'Korean', 'ru': 'Russian',
}

SAME_AS_TRANSCRIPT = 'same'

_TIMING = re.compile(r'^\s*\d+\s*$|-->', re.MULTILINE)
_HAN = re.compile(r'[一-鿿]')
_KANA = re.compile(r'[぀-ヿ]')
_HANGUL = re.compile(r'[가-힯]')
_CYRILLIC = re.compile(r'[Ѐ-ӿ]')
_LATIN = re.compile(r'[A-Za-zÀ-ɏ]')
_WORD = re.compile(r"[a-zÀ-ɏ']+")
_STOPWORDS = {
    'en': {'the', 'and', 'is', 'to', 'of', 'you', 'that', 'it', 'we', 'what', 'this', 'have'},
    'es': {'el', 'la', 'que', 'de', 'y', 'los', 'es', 'por', 'una', 'pero', 'para', 'con'},
    'fr': {'le', 'la', 'les', 'et', 'est', 'que', 'des', 'une', 'pas', 'pour', 'vous', 'nous'},
    'pt': {'o', 'que', 'não', 'uma', 'os', 'é', 'para', 'com', 'você', 'mas', 'isso', 'do'},
    'de': {'der', 'die', 'und', 'ist', 'nicht', 'das', 'ich', 'sie', 'wir', 'mit', 'ein', 'auch'},
}


def detect_language(text: str) -> Optional[str]:
    """Best-effort script/language code for subtitle text; None when there is too little text."""
    body = '\n'.join(line for line in (text or '').splitlines() if not _TIMING.search(line))
    han, kana, hangul = len(_HAN.findall(body)), len(_KANA.findall(body)), len(_HANGUL.findall(body))
    cyr, latin = len(_CYRILLIC.findall(body)), len(_LATIN.findall(body))
    total = han + kana + hangul + cyr + latin
    if total < 20:
        return None
    if kana and kana * 10 >= han:
        return 'ja'
    if hangul * 3 >= total:
        return 'ko'
    if han * 3 >= total:
        return 'zh'
    if cyr * 2 >= total:
        return 'ru'
    if latin * 2 < total:
        return None
    words = _WORD.findall(body.lower())
    votes = {code: sum(1 for w in words if w in stop) for code, stop in _STOPWORDS.items()}
    ranked = sorted(votes, key=votes.get, reverse=True)
    best, runner_up = votes[ranked[0]], votes[ranked[1]]
    # A close vote is probably a language without a list (Italian...): do not name the wrong one.
    if best >= max(3, len(words) * 0.05) and best >= runner_up * 1.5:
        return ranked[0]
    return SAME_AS_TRANSCRIPT


def detect_srt_language(srt_path: Path | str | None) -> Optional[str]:
    try:
        return detect_language(Path(srt_path).read_text(encoding='utf-8', errors='ignore')[:200_000])
    except (OSError, TypeError, ValueError):
        return None


def set_output_language(code: Optional[str]) -> contextvars.Token:
    return _output_language.set(code)


def reset_output_language(token: contextvars.Token) -> None:
    _output_language.reset(token)


def output_language() -> Optional[str]:
    return _output_language.get()


def language_instruction(code: Optional[str]) -> str:
    """Instruction appended to a pipeline prompt; empty for Chinese or unknown."""
    if not code or code == 'zh':
        return ''
    name = LANGUAGE_NAMES.get(code)
    target = name or 'the same language as the transcript'
    lead = f'The transcript is in {name}. ' if name else ''
    return (
        f"\n\nOUTPUT LANGUAGE: {lead}Write every human-readable value "
        f"(topic names, subtopics, titles, summaries, reasons, collection names) in {target}. "
        "Do not translate into Chinese. Keep JSON keys, field names and the output format exactly as specified above."
    )


def writes_chinese() -> bool:
    """True when pipeline text stays Chinese: Chinese or undetected transcript."""
    return output_language() in (None, 'zh')


def matches_output_language(text: str) -> bool:
    """False when Chinese text came back for a transcript in another language."""
    code = output_language()
    return code in (None, 'zh', 'ja') or not _HAN.search(text or '')


def language_retry_instruction() -> str:
    name = LANGUAGE_NAMES.get(output_language()) or 'the same language as the transcript'
    return (
        f"\n\nThe previous answer was rejected because it used Chinese. Ignore the language of any "
        f"examples above. Write every title in {name}, not in Chinese."
    )


def apply_output_language(prompt: str) -> str:
    return prompt + language_instruction(output_language())
