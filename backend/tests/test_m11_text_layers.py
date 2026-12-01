import subprocess

import pytest

from backend.services.studio import render
from backend.services.studio.models import Draft, Scene, TextLayer
from backend.tests.test_studio import root, source  # noqa: F401


@pytest.mark.parametrize('kind', ['text', 'quote', 'list', 'lower_third', 'comparison', 'checklist', 'headline', 'counter', 'tag', 'comment', 'stamp', 'social_post', 'editorial'])
def test_text_and_cards_persist_and_appear_at_their_output_time(root, source, kind):
    layer = TextLayer(id='a' * 32, kind=kind, text='Alpha\nBeta', start=.2, duration=.4,
                      color='#FF00FF', size=.1, x=.5, y=.5)
    draft = Draft(id='text', title='Test', scenes=[Scene(id='a', start=0, end=1, video_effect='saturation', video_saturation=0)],
                  original_audio=False, subtitles=False, text_layers=[layer])
    reopened = Draft.model_validate_json(draft.model_dump_json())
    assert reopened.text_layers == [layer]
    render.render_draft('p1', source, reopened, 'm11-text', lambda _: None)
    path = root / 'output' / 'studio' / 'm11-text.mp4'

    def magenta(at):
        frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(path),
                                         '-frames:v', '1', '-vf', 'crop=280:70:20:55', '-pix_fmt', 'rgb24',
                                         '-f', 'rawvideo', '-'])
        assert len(frame) == 280 * 70 * 3
        return sum(r > 180 and g < 70 and b > 160 for r, g, b in zip(frame[::3], frame[1::3], frame[2::3]))

    assert magenta(.35) > max(magenta(.1), magenta(.75)) + 100


def test_m11_catalogue_renders_every_preset(root, source):
    import json
    from pathlib import Path

    catalogue = Path(__file__).resolve().parents[2] / 'frontend/src/features/studio/m11Presets.json'
    presets = json.loads(catalogue.read_text(encoding='utf-8'))
    assert len(presets) == len({item['id'] for item in presets}) == 60
    for offset in range(0, len(presets), 10):
        group = presets[offset:offset + 10]
        layers = [TextLayer(id=f'{item["id"]:032x}', kind=item['kind'], text=item['text'],
                            start=index / 10, duration=.1, motion=item['motion'], counter_target=item.get('counter_target', 100),
                            color='#FF00FF', size=.065)
                  for index, item in enumerate(group)]
        draft = Draft(id='text', title='Test',
                      scenes=[Scene(id='a', start=0, end=1, video_effect='saturation', video_saturation=0)],
                      original_audio=False, subtitles=False, text_layers=layers)
        job = f'm11-catalog-{offset}'
        render.render_draft('p1', source, Draft.model_validate_json(draft.model_dump_json()), job, lambda _: None)
        path = root / 'output' / 'studio' / f'{job}.mp4'
        frames = subprocess.check_output(['ffmpeg', '-v', 'error', '-i', str(path), 
                                          '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
        stride = 320 * 180 * 3
        assert len(frames) == 30 * stride
        for index, item in enumerate(group):
            frame = frames[(index * 3 + 1) * stride:(index * 3 + 3) * stride]
            assert any(r > 125 and g + 45 < min(r, b) and b > 125 for r, g, b in zip(frame[::3], frame[1::3], frame[2::3])), item


def test_background_blur_fills_letterbox_in_export(root, source):
    draft = Draft(id='blur', title='Test', layout='blur', canvas_size=(320, 320),
                  scenes=[Scene(id='a', start=0, end=1)], original_audio=False, subtitles=False)
    render.render_draft('p1', source, draft, 'm11-background-blur', lambda _: None)
    path = root / 'output' / 'studio' / 'm11-background-blur.mp4'
    pixels = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.3', '-i', str(path),
                                      '-frames:v', '1', '-vf', 'crop=320:40:0:0',
                                      '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
    assert len(pixels) == 320 * 40 * 3 and sum(pixels) / len(pixels) > 15
