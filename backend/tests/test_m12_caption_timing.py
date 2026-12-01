from pathlib import Path
import subprocess

import pytest
from pydantic import ValidationError

from backend.services.studio import render
from backend.services.studio.models import Draft, DraftCaption, GenerationOptions, Scene
from backend.services.studio.packaging_render import positioned_caption_events
from backend.tests.test_studio import root, source  # noqa: F401


@pytest.mark.parametrize('encoder', ['machine', 'x264'])
@pytest.mark.parametrize('mode', ['karaoke', 'word_pop'])
def test_manual_word_timing_renders_highlight_at_each_clock_position(root, source, mode, encoder, monkeypatch):
    # 1.7.0: on libx264 the karaoke word kept a pink tint for 4 frames after its highlight (chroma
    # quantisation on thin white letters). It depended on which encoder an earlier test left chosen;
    # both encoders are now checked on purpose, with the same strict any-pixel rule.
    if encoder == 'x264':
        monkeypatch.setenv('AUTOCLIP_VIDEO_ENCODER', 'x264')
    text = 'أهلاً AutoClip اليوم'
    words = [{'start': start, 'end': start + .12, 'text': token}
             for start, token in zip([.12, .39, .69], text.split())]
    draft = Draft(id='m12', title='Caption test', scenes=[Scene(id='a', start=0, end=1,
                  video_effect='saturation', video_saturation=0)], original_audio=True,
                  subtitles=True, caption_cues=[DraftCaption(start=.1, end=.9, text=text, words=words)],
                  generation_options=GenerationOptions(caption_mode=mode, caption_style_configured=True,
                                                      highlight_color='#FF00FF', caption_background=True))
    reopened = Draft.model_validate_json(draft.model_dump_json())
    assert reopened.caption_cues[0].words[1].start == .39
    render.render_draft('p1', source, reopened, f'm12-{mode}', lambda _: None)
    path = root / 'output' / 'studio' / f'm12-{mode}.mp4'
    for time, visible in [(0.04, False), (.17, True), (.29, False), (.45, True), (.60, False), (.71, True), (.94, False)]:
        frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(time), '-i', str(path),
                                         '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
        assert frame
        saturated = any(r > 95 and g + 24 < min(r,b) and b > 95 for r,g,b in zip(frame[::3], frame[1::3], frame[2::3]))
        assert saturated == visible, (mode, time)
    streams = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type',
                                       '-of', 'csv=p=0', str(path)], text=True)
    assert 'audio' in streams


def test_no_word_timing_uses_plain_fallback_even_in_stream():
    scene = Scene(id='s', start=0, end=2)
    row = {'start_time': '00:00:00,200', 'end_time': '00:00:01,900', 'text': 'unverified word timing'}
    events = positioned_caption_events(scene, [row], GenerationOptions(
        clip_type='stream', caption_style_configured=True, caption_mode='word_pop'))
    assert 'unverified word timing' in events and r'\t(' not in events and r'\c&H' not in events


def test_invalid_manual_word_intervals_are_rejected():
    with pytest.raises(ValidationError, match='contained in the cue'):
        DraftCaption(start=1, end=2, text='hello', words=[{'start': 1, 'end': 3, 'text': 'hello'}])




def test_captions_follow_stream_trimming_and_silence_cut(root, source):
    from backend.services.studio.clip_layout import cut_silent_spans

    ranges = cut_silent_spans([{'id': 'take', 'start': .25, 'end': 2.25}],
                              lambda *_: [(.7, 1.6)])
    assert len(ranges) == 2
    scenes = [Scene.model_validate({**span, 'video_effect': 'saturation', 'video_saturation': 0}) for span in ranges]
    words = [{'start': at, 'end': at + .18, 'text': word}
             for at, word in [(.40, 'one'), (1.02, 'removed'), (1.78, 'two')]]
    draft = Draft(id='stream', title='Stream', scenes=scenes, original_audio=True, clip_layout='stream_facecam',
                  facecam_region=(0, 0, .35, .40), subtitles=True,
                  caption_cues=[DraftCaption(start=.3, end=2, text='one removed two', words=words)],
                  generation_options=GenerationOptions(clip_type='stream', cut_silence=True,
                    caption_style_configured=True, caption_mode='word_pop', highlight_color='#FF00FF'))
    render.render_draft('p1', source, draft, 'stream-captions', lambda _: None)

    after_cut = (scenes[0].end - scenes[0].start) + (1.82 - scenes[1].start)
    for time, present in ((.21, True), (.44, False), (after_cut, True)):
        path = root / 'output' / 'studio' / 'stream-captions.mp4'
        frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(time), '-i', str(path),
                                         '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
        assert frame
        assert any(r > 95 and g + 24 < min(r, b) and b > 95
                   for r, g, b in zip(frame[::3], frame[1::3], frame[2::3])) == present
