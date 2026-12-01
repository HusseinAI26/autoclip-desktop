"""Plan 7: originality check, learning from kept/removed clips, English post copy for 16:9."""
import json

from backend.services.studio import clip_feedback, originality, store
from backend.services.studio.post_copy import RULES
from backend.tests.test_studio import root  # noqa: F401


def _draft(i, start, end, **extra):
    return {'id': f'd{i}', 'scenes': [{'start': start, 'end': end}], 'subtitles': True, 'hook': 'Big win',
            'generation_options': {'captions': True, 'clip_type': 'stream'}, **extra}


def test_originality_rewards_voice_camera_and_edits_and_flags_repeats():
    words = [{'text': 'w', 'start': t / 2, 'end': t / 2 + .45} for t in range(0, 60)]  # talking ~90 % of 0-30 s
    good = _draft(1, 0, 30, clip_layout='stream_facecam', facecam_region=(0, .4, .2, .2), color_filter='gaming')
    result = originality.check(good, [], words)
    assert result['level'] == 'good' and result['passed'] == 5
    silent = _draft(2, 100, 190, subtitles=False, hook='', clip_layout=None)
    flagged = originality.check(silent, [_draft(3, 110, 180)], [])
    ids = {c['id']: c['ok'] for c in flagged['checks']}
    assert flagged['level'] == 'risky'
    assert ids == {'voice': False, 'visible': False, 'edits': False, 'uncut': False, 'repeat': False}
    assert 'youtube' in flagged['rules'] and flagged['rules']['youtube'].startswith('https://support.google.com/youtube')


def test_feedback_learns_lengths_and_signals_and_resets(root):
    pid = 'p1'
    meta = store.directory(pid) / 'metadata'
    meta.mkdir(parents=True, exist_ok=True)
    picks = [{'start_time_seconds': 0, 'end_time_seconds': 25, 'signals': ['laugh']},
             {'start_time_seconds': 100, 'end_time_seconds': 160, 'signals': ['motion']}]
    (meta / 'step4_titles.json').write_text(json.dumps(picks), encoding='utf-8')
    assert clip_feedback.guidance() == ''
    for i in range(3):
        clip_feedback.record(pid, {'id': f'k{i}', 'scenes': [{'start': 1, 'end': 20 + i}]}, 'kept')
    for i in range(2):
        clip_feedback.record(pid, {'id': f'r{i}', 'scenes': [{'start': 100 + i * 5, 'end': 160}]}, 'removed')
    # A second choice on the same clip replaces the first.
    clip_feedback.record(pid, {'id': 'k0', 'scenes': [{'start': 1, 'end': 20}]}, 'kept')
    info = clip_feedback.summary()
    assert (info['kept'], info['removed'], info['ready']) == (3, 2, True)
    assert info['liked'] == ['laugh'] and info['disliked'] == ['motion']
    text = clip_feedback.guidance()
    assert 'laughter' in text and 'fast action' in text and ' s' in text
    assert clip_feedback.reset()['kept'] == 0 and clip_feedback.guidance() == ''


def test_learned_guidance_reaches_the_clip_finder(monkeypatch):
    from backend.services import simple_pipeline_adapter as adapter
    monkeypatch.setattr(clip_feedback, 'guidance', lambda: 'Learned: keep laughs.')
    assert adapter._learned('Rank reactions.') == 'Rank reactions. Learned: keep laughs.'
    assert adapter._learned('') == 'Learned: keep laughs.'


def test_commentary_uses_stream_lengths_and_16x9_post_copy_follows_the_source_language():
    from backend.pipeline import moment_finder
    assert moment_finder._kind('commentary') == 'stream'
    assert RULES['original'].language == 'source'


def test_platform_versions_of_one_clip_count_once(root):
    for draft_id in ('tiktok-v', 'shorts-v', 'wide-v'):
        clip_feedback.record('p1', {'id': draft_id, 'scenes': [{'start': 5, 'end': 25}]}, 'kept')
    assert clip_feedback.summary()['kept'] == 1
