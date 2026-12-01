"""Plan 3: short caption lines, stronger Whisper, looks for every clip type, image stickers, one engine."""
import inspect
import io
import subprocess
from pathlib import Path

import pytest
from PIL import Image

from backend.pipeline.quality import to_seconds, to_srt_time
from backend.services.publish_export import LOOK_FILTERS, LOOKS, picture_color_filter
from backend.services.studio.models import Draft, GenerationOptions, MediaLayer, Scene
from backend.utils.word_timing import split_cues, valid_words
from backend.tests.test_studio import root, source  # noqa: F401


def _words(text, start, step=.3, length=.25):
    return [{'text': (' ' if i else '') + word, 'start': start + i * step, 'end': start + i * step + length}
            for i, word in enumerate(text.split())]


def test_long_whisper_sentence_becomes_short_lines_with_exact_words():
    text = 'Why like bro you like you see how rock oh like this is crazy man what is going on here today'
    words = _words(text, 0)
    words[5] = {**words[5], 'end': words[5]['start'] + 9}  # Whisper stretches a word over silence
    for later in words[6:]:
        later['start'] += 9
        later['end'] += 9
    segment = {'start': 0, 'end': words[-1]['end'], 'text': ''.join(w['text'] for w in words), 'words': words}
    lines = split_cues([segment])
    assert len(lines) >= 4
    assert all(line['end'] - line['start'] <= 2.5 + 1e-9 for line in lines)
    assert all(valid_words(line) for line in lines)
    assert ' '.join(line['text'] for line in lines).split() == text.split()


def test_sentence_without_word_timing_is_split_evenly():
    lines = split_cues([{'start': 10, 'end': 40, 'text': 'one two three four five six seven eight nine ten'}])
    assert all(line['end'] - line['start'] <= 3 for line in lines)
    assert lines[0]['start'] == 10 and abs(lines[-1]['end'] - 40) < 1e-6
    assert ' '.join(line['text'] for line in lines) == 'one two three four five six seven eight nine ten'


def test_render_entries_are_short_for_old_transcripts():
    from backend.services.studio.render import short_caption_entries
    rows = [{'start_time': to_srt_time(0), 'end_time': to_srt_time(31.4), 'text': 'a b c d e f g h i j k l m n'},
            {'start_time': to_srt_time(32), 'end_time': to_srt_time(33), 'text': 'short'}]
    out = short_caption_entries(rows)
    assert len(out) > 3
    assert all(to_seconds(r['end_time']) - to_seconds(r['start_time']) <= 3 for r in out)
    assert out[-1]['text'] == 'short'


def test_stronger_downloaded_model_replaces_base(monkeypatch):
    from backend.services import whisper_model_manager as wmm

    class Manager:
        def __init__(self, have):
            self.have = have

        def get_local_model_path(self, name):
            return 'x' if name in self.have else None

    monkeypatch.setattr(wmm, 'get_model_manager', lambda: Manager({'base', 'small'}))
    assert wmm.stronger_downloaded_model('base') == 'small'
    assert wmm.stronger_downloaded_model('medium') == 'medium'
    monkeypatch.setattr(wmm, 'get_model_manager', lambda: Manager({'base'}))
    assert wmm.stronger_downloaded_model('base') == 'base'
    assert wmm.usable_downloaded_model('small') == 'base'
    monkeypatch.setattr(wmm, 'get_model_manager', lambda: Manager(set()))
    assert wmm.usable_downloaded_model('small') is None
    assert 'large-v3-turbo' in wmm._MODELS


def test_default_transcription_model_is_stronger_than_base():
    from backend.services.ai_model_settings import Transcription
    assert Transcription().model == 'small'
    assert Transcription(model='large-v3-turbo').model == 'large-v3-turbo'


@pytest.mark.parametrize('look', [look for look in LOOKS if look != 'original'])
def test_every_look_is_a_valid_ffmpeg_chain(look):
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    done = subprocess.run([get_ffmpeg_path(), '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:d=0.1',
                           '-vf', picture_color_filter(look), '-frames:v', '1', '-f', 'null', '-'], capture_output=True)
    assert done.returncode == 0, done.stderr


def test_look_preview_uses_the_export_chain():
    from backend.services.studio import looks
    from backend.utils.ffmpeg_utils import get_ffmpeg_path
    jpeg = subprocess.run([get_ffmpeg_path(), '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=0.1', '-frames:v', '1',
                           '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], capture_output=True, check=True).stdout
    out = looks.previews(looks.data_url(jpeg), ['original', 'mono'], 160)
    mono = Image.open(io.BytesIO(looks.from_data_url(out['mono']))).convert('RGB')
    assert mono.width == 160
    assert max(max(p) - min(p) for p in mono.getdata()) < 20
    with pytest.raises(ValueError):
        looks.graded_jpeg(jpeg, 'sepia')


def test_wizard_caption_size_and_look_reach_each_clip():
    from backend.services.studio.jobs import _wizard_look
    value = _wizard_look({'id': 'x'}, GenerationOptions(caption_size=1.3, color_look='cinematic'))
    assert value['caption_scale'] == 1.3 and value['color_filter'] == 'cinematic'
    assert _wizard_look({'id': 'x'}, GenerationOptions()) == {'id': 'x'}
    with pytest.raises(ValueError):
        GenerationOptions(color_look='sepia')


def test_template_scene_graph_carries_the_users_look():
    from backend.services.studio import packaging_render
    draft = Draft(id='d', title='t', scenes=[Scene(id='a', start=0, end=1)], color_filter='warm')
    graph, label = packaging_render.scene_video_graph(draft, draft.scenes[0], 0, Path('x.ass'), 1080, 1920,
                                                      color_grade=picture_color_filter('warm'))
    assert LOOK_FILTERS['warm'] in graph and label == 'packaged'


def test_render_applies_look_on_the_template_paths():
    from backend.services.studio import render
    code = inspect.getsource(render._encode_draft)
    assert 'color_grade=picture_color_filter(color_filter)' in code
    assert "[{label}]{look}[lookgraded]" in code


def test_image_sticker_sits_where_the_user_put_it(root, source):
    from backend.services.studio import media_library, render
    image = io.BytesIO()
    Image.new('RGBA', (64, 64), (255, 0, 255, 255)).save(image, 'PNG')
    image.seek(0)
    asset = media_library.ingest('p1', image, 'sticker-flame.png')
    sticker = MediaLayer(id='b' * 32, asset_id=asset['id'], role='sticker', start=0, duration=1,
                         sticker_size=.2, sticker_x=.2, sticker_y=.25)
    draft = Draft(id='stk', title='Sticker', scenes=[Scene(id='a', start=0, end=1, video_effect='saturation', video_saturation=0)],
                  original_audio=False, subtitles=False, media_layers=[sticker])
    render.render_draft('p1', source, draft, 'p3-sticker', lambda _: None)
    path = root / 'output' / 'studio' / 'p3-sticker.mp4'
    png = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.5', '-i', str(path), '-frames:v', '1',
                                   '-c:v', 'png', '-f', 'image2pipe', '-'])
    frame = Image.open(io.BytesIO(png)).convert('RGB')
    hits = [(i % frame.width, i // frame.width) for i, (r, g, b) in enumerate(frame.getdata()) if r > 180 and g < 70 and b > 160]
    assert hits
    cx = sum(x for x, _ in hits) / len(hits) / frame.width
    cy = sum(y for _, y in hits) / len(hits) / frame.height
    assert abs(cx - .2) < .04 and abs(cy - .25) < .05


def test_exact_frame_draft_is_the_moment_on_the_output_clock():
    from backend.services.studio.exact_frame import still_draft
    from backend.services.studio.models import TextLayer
    draft = Draft(id='d', title='t', scenes=[Scene(id='a', start=10, end=12), Scene(id='b', start=30, end=35)],
                  text_layers=[TextLayer(id='c' * 32, text='hi', start=2.5, duration=2)], hook='Hook', title_duration=4)
    still = still_draft(draft, 3)
    assert len(still.scenes) == 1 and still.scenes[0].id == 'b'
    assert abs(still.scenes[0].start - 31) < 1e-6 and still.scenes[0].end <= 31.4 + 1e-9
    assert still.text_layers and still.text_layers[0].start == 0
    assert still.title_visible and abs(still.title_duration - 1) < 1e-6
    assert still_draft(draft, 4.2).title_visible is False


def test_exact_frame_renders_through_the_exporter(root, source, monkeypatch):
    from backend.services.studio import exact_frame, jobs, store
    monkeypatch.setattr(jobs, 'source', lambda _pid: source)
    draft = Draft(id='ef', title='t', scenes=[Scene(id='a', start=0, end=3)], original_audio=False, subtitles=False,
                  color_filter='mono')
    frame = Image.open(io.BytesIO(exact_frame.render_frame('p1', draft, 1.5))).convert('RGB')
    assert max(max(p) - min(p) for p in frame.getdata()) < 24  # the mono look of the export
    assert not list((store.directory('p1') / 'output' / 'studio').glob('exactframe*'))


def test_zero_length_whisper_word_keeps_karaoke(tmp_path):
    from backend.utils.word_timing import load_word_timing, write_word_timing
    words = [{'text': ' We', 'start': 39.78, 'end': 39.9}, {'text': ' need', 'start': 39.9, 'end': 39.9},
             {'text': ' bark.', 'start': 40.0, 'end': 40.32}]
    lines = split_cues([{'start': 39.78, 'end': 40.32, 'text': ' We need bark.', 'words': words}])
    assert lines[0]['words'] and valid_words(lines[0])
    srt = tmp_path / 'a.srt'
    srt.write_text('1\n00:00:39,780 --> 00:00:40,320\nWe need bark.\n', encoding='utf-8')
    write_word_timing(srt, lines + [{'start': 50, 'end': 51, 'text': 'no words'}])
    timed = load_word_timing(srt)
    assert timed and len(timed) == 1  # the plain line is left out, karaoke stays for the rest
