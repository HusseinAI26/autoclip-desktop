"""Clip text follows the transcript language; Chinese transcripts stay unchanged."""
import contextvars
import json

import pytest

from backend.pipeline import clip_finder
from backend.pipeline.concurrency import map_chunks
from backend.utils import llm_client as llm_client_module
from backend.utils import transcript_language as tl

ENGLISH = """1
00:00:00,000 --> 00:00:05,000
You said that we did not have the best year, and that is mostly my fault.

2
00:00:05,000 --> 00:00:10,000
What did you mean by that? I think we have to focus on the work and the people.
"""
CHINESE = """1
00:00:00,000 --> 00:00:05,000
今天我们来聊一聊这家公司过去一年的战略调整和产品方向。
"""


@pytest.fixture
def language():
    tokens = []

    def choose(code):
        tokens.append(tl.set_output_language(code))

    yield choose
    for token in reversed(tokens):
        tl.reset_output_language(token)


@pytest.mark.parametrize('text,expected', [
    (ENGLISH, 'en'),
    (CHINESE, 'zh'),
    ('1\n00:00:00,000 --> 00:00:05,000\n今日はとても良い天気ですね、皆さんはいかがお過ごしですか。\n', 'ja'),
    ('1\n00:00:00,000 --> 00:00:05,000\n오늘 우리는 회사의 전략과 제품 방향에 대해 이야기합니다.\n', 'ko'),
    ('1\n00:00:00,000 --> 00:00:05,000\nСегодня мы поговорим о стратегии компании и её продуктах.\n', 'ru'),
    ('1\n00:00:00,000 --> 00:00:05,000\nEl equipo dijo que la empresa es para los clientes, pero que una parte de los planes es por el mercado y con la gente.\n', 'es'),
    ('1\n00:00:00,000 --> 00:00:01,000\nok\n', None),
])
def test_detects_transcript_language(text, expected):
    assert tl.detect_language(text) == expected


def test_unlisted_latin_language_is_not_given_a_wrong_name():
    italian = '1\n00:00:00,000 --> 00:00:05,000\nGli amici hanno sempre creduto nella squadra perché ogni giorno lavorano molto bene insieme.\n'
    code = tl.detect_language(italian)
    assert code == tl.SAME_AS_TRANSCRIPT
    assert 'same language as the transcript' in tl.language_instruction(code)


@pytest.mark.parametrize('code', ['zh', None])
def test_chinese_and_unknown_prompts_are_unchanged(language, code):
    language(code)
    assert tl.apply_output_language('提示词') == '提示词'
    assert tl.writes_chinese() is True


def test_llm_client_adds_the_instruction_to_every_call(language, monkeypatch):
    seen = []

    class Manager:
        def call(self, prompt, data=None):
            seen.append(prompt)
            return 'ok'

        def call_with_retry(self, prompt, data=None, retries=3):
            seen.append(prompt)
            return 'ok'

    monkeypatch.setattr(llm_client_module, 'get_llm_manager', lambda: Manager())
    language('en')
    client = llm_client_module.LLMClient()
    client.call('p')
    client.call_with_retry('p')
    assert all(p.startswith('p') and 'in English' in p for p in seen) and len(seen) == 2


def test_language_reaches_parallel_chunk_workers(language, monkeypatch):
    monkeypatch.setenv('AUTOCLIP_LLM_CONCURRENCY', '4')
    language('en')
    assert map_chunks(lambda _: tl.output_language(), range(4)) == ['en'] * 4


def _entries():
    return [{'start_time': f'00:00:{i * 5:02d},000', 'end_time': f'00:00:{i * 5 + 5:02d},000',
             'text': f'Sentence number {i} of the interview.'} for i in range(12)]


def _finder_call(title, prompts):
    def call(prompt, payload):
        prompts.append(prompt)
        return {'clips': [{'start': 0, 'end': 11, 'title': title, 'reason': 'Clear point', 'score': 0.9}]}
    return call


def test_clip_finder_accepts_english_titles_for_an_english_transcript(language):
    language('en')
    prompts = []
    clips = clip_finder.find_clips(_entries(), _finder_call('Why focus wins', prompts), threshold=0.1)
    assert clips[0]['generated_title'] == 'Why focus wins'
    assert '都用中文写' not in prompts[0] and 'in English' in prompts[0]


def test_clip_finder_still_requires_chinese_for_chinese_transcripts(language):
    language('zh')
    prompts = []
    with pytest.raises(clip_finder.ClipFinderError):
        clip_finder.find_clips(_entries(), _finder_call('Why focus wins', prompts), threshold=0.1)
    assert '无论原文是什么语言都用中文写' in prompts[0] and 'OUTPUT LANGUAGE' not in prompts[0]


class _TitleClient:
    def __init__(self, replies):
        self.replies, self.prompts = list(replies), []

    def call_with_retry(self, prompt, data=None):
        self.prompts.append(prompt)
        return self.replies.pop(0)

    def parse_json_response(self, text):
        return json.loads(text)


def _title_generator(tmp_path, replies):
    from backend.pipeline.step4_title import TitleGenerator
    prompt = tmp_path / 'title.txt'
    prompt.write_text('标题提示词', encoding='utf-8')
    generator = TitleGenerator(metadata_dir=tmp_path, prompt_files={'title': prompt})
    generator.llm_client = _TitleClient(replies)
    return generator


def _title_clips():
    return [{'id': '1', 'outline': 'Why focus wins', 'content': [], 'recommend_reason': 'r', 'chunk_index': 0},
            {'id': '2', 'outline': 'Leadership change', 'content': [], 'recommend_reason': 'r', 'chunk_index': 0}]


def test_chinese_titles_for_an_english_transcript_are_retried(language, tmp_path):
    language('en')
    generator = _title_generator(tmp_path, ['{"1": "去年表现不佳", "2": "Leaders share the load"}',
                                            '{"1": "Focus beat everything else", "2": "公司领导"}'])
    clips = generator.generate_titles(_title_clips())
    assert [c['generated_title'] for c in clips] == ['Focus beat everything else', 'Leaders share the load']
    assert len(generator.llm_client.prompts) == 2
    assert 'not in Chinese' in generator.llm_client.prompts[1]


def test_titles_that_stay_chinese_fall_back_to_the_topic_name(language, tmp_path):
    language('en')
    generator = _title_generator(tmp_path, ['{"1": "中文一", "2": "中文二"}'] * 3)
    clips = generator.generate_titles(_title_clips())
    assert [c['generated_title'] for c in clips] == ['Why focus wins', 'Leadership change']
    assert len(generator.llm_client.prompts) == 3


def test_a_failed_language_retry_keeps_the_good_titles(language, tmp_path):
    language('en')
    generator = _title_generator(tmp_path, ['{"1": "中文一", "2": "Leaders share the load"}', 'not json'])
    generator.llm_client.parse_json_response = lambda text: json.loads(text)
    clips = generator.generate_titles(_title_clips())
    assert [c['generated_title'] for c in clips] == ['Why focus wins', 'Leaders share the load']


@pytest.mark.parametrize('code', ['zh', None])
def test_chinese_transcripts_make_one_title_call(language, tmp_path, code):
    language(code)
    generator = _title_generator(tmp_path, ['{"1": "中文一", "2": "中文二"}'])
    clips = generator.generate_titles(_title_clips())
    assert [c['generated_title'] for c in clips] == ['中文一', '中文二']
    assert generator.llm_client.prompts == ['标题提示词']


def test_japanese_titles_may_use_kanji(language):
    language('ja')
    assert tl.matches_output_language('今日の話') is True
