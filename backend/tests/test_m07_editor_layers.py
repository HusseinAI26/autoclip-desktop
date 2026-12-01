import io
import subprocess

from PIL import Image, ImageChops, ImageStat

from backend.services.studio import render, title_art
from backend.services.studio.models import Draft
from backend.tests.test_studio import client, root, source  # noqa: F401
from backend.services.publish_export import SUBTITLE_STYLES, transform_subtitle_style


def test_caption_style_transform_scales_size_and_rotation_without_changing_defaults():
    style = SUBTITLE_STYLES['clean']
    assert transform_subtitle_style(style) == style
    changed = transform_subtitle_style(style, scale=1.5, rotation=-18)
    assert 'Fontsize=24.0' in changed and 'Outline=3.0' in changed and 'MarginV=72.0' in changed
    assert 'Angle=-18' in changed


def test_saved_title_and_caption_anchors_render_after_reopening(client, root, source):
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                    'color=0x404040:s=320x180:r=30:d=3', '-y', str(source)], check=True)
    response = client.post('/studio/p1/drafts', json={'clip_ids': ['c1'], 'title': 'Layer position check'})
    assert response.status_code == 200, response.text
    edit = response.json()
    edit.update(aspect='portrait', layout='crop', hook='FRAME CHECK', title_style='comic', title_motion=False,
                title_y=.21, title_scale=1.4, title_rotation=27, title_visible=True, original_audio=False, subtitles=True,
                caption_scale=1.3, caption_rotation=12,
                caption_cues=[{'start': 0, 'end': .9, 'text': 'Caption'}],
                generation_options={'caption_position': [.65, .73], 'caption_mode': 'karaoke'})
    path = f"/studio/p1/drafts/{edit['id']}"
    saved = client.put(path, json=edit)
    assert saved.status_code == 200, saved.text
    state = client.get('/studio/p1').json()
    reopened = Draft.model_validate(next(row for row in state['drafts'] if row['id'] == edit['id']))
    assert reopened.revision == edit['revision'] + 1
    assert reopened.title_y == .21
    assert reopened.title_scale == 1.4 and reopened.title_rotation == 27 and reopened.title_visible
    assert reopened.caption_scale == 1.3 and reopened.caption_rotation == 12
    assert reopened.generation_options.caption_position == (.65, .73)

    render.render_draft('p1', source, reopened, 'm07-two-layers', lambda _: None)
    output = root / 'output' / 'studio' / 'm07-two-layers.mp4'
    png = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.3', '-i', str(output),
                                   '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
    actual = Image.open(io.BytesIO(png)).convert('RGB')
    title = Image.open(io.BytesIO(title_art.png_bytes(reopened.hook, reopened.title_style, 1080, 1920,
                                                      **title_art.options_for(reopened))))
    expected = Image.new('RGBA', actual.size, (64, 64, 64, 255))
    expected.alpha_composite(title)
    box = title.getbbox()
    assert max(ImageStat.Stat(ImageChops.difference(actual.crop(box), expected.convert('RGB').crop(box))).mean) < 8
    caption_area = actual.crop((0, 960, 1080, 1920)).convert('L')
    text_box = caption_area.point(lambda value: 255 if value > 170 else 0).getbbox()
    assert text_box is not None
    assert abs((text_box[0] + text_box[2]) / 2 - 1080 * .65) < 70
    assert abs((text_box[1] + text_box[3]) / 2 + 960 - 1920 * .73) < 70

    hidden = reopened.model_copy(update={'title_visible': False})
    render.render_draft('p1', source, hidden, 'm07-hidden-title', lambda _: None)
    hidden_png = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.3', '-i',
                                          str(root / 'output' / 'studio' / 'm07-hidden-title.mp4'),
                                          '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
    hidden_frame = Image.open(io.BytesIO(hidden_png)).convert('RGB')
    flat = Image.new('RGB', hidden_frame.size, (64, 64, 64))
    assert max(ImageStat.Stat(ImageChops.difference(hidden_frame.crop(box), flat.crop(box))).mean) < 8

