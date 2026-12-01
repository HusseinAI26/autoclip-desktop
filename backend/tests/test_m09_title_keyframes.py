import io
import json
import subprocess
import time
from pathlib import Path

from PIL import Image, ImageChops, ImageStat

from backend.services.studio import keyframes, render
from backend.services.studio.models import Draft, Scene
from backend.tests.test_studio import client, root, source  # noqa: F401


def test_scalar_keyframe_interpolation_and_ffmpeg_expression():
    frames = [{'time': 0, 'value': .1}, {'time': 2, 'value': .5, 'easing': 'ease_in'}]
    assert abs(keyframes.evaluate_scalar(frames, 1, .2) - .2) < 1e-8
    assert abs(keyframes.evaluate_scalar(frames, 3, .2) - .5) < 1e-8
    expression = keyframes.ffmpeg_scalar_expression(frames, .2)
    assert expression and 'if(lt(t,2.00000000)' in expression and '(t-0.00000000)/2.00000000' in expression


def test_title_position_keyframes_persist_and_match_rendered_frame_centers(client, root, source):
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                    'color=0x404040:s=320x180:r=30:d=3', '-y', str(source)], check=True)
    response = client.post('/studio/p1/drafts', json={'clip_ids': ['c1'], 'title': 'Keyframe parity'})
    assert response.status_code == 200, response.text
    edit = response.json()
    edit.update(aspect='portrait', layout='crop', hook='FRAME', title_style='comic', title_motion=False, title_x=.67, title_scale=1,
                title_duration=.9, title_y=.12, title_x_keyframes=[
                    {'time': 0, 'value': .67}, {'time': .8, 'value': .85, 'easing': 'ease_in'},
                ], title_rotation_keyframes=[
                    {'time': 0, 'value': 0}, {'time': .8, 'value': 35, 'easing': 'ease_in'},
                ], title_y_keyframes=[
                    {'time': 0, 'value': .15, 'easing': 'linear'},
                    {'time': .8, 'value': .28, 'easing': 'ease_in'},
                ], original_audio=False, subtitles=False)
    path = f"/studio/p1/drafts/{edit['id']}"
    saved = client.put(path, json=edit)
    assert saved.status_code == 200, saved.text
    state = client.get('/studio/p1').json()
    reopened = Draft.model_validate(next(row for row in state['drafts'] if row['id'] == edit['id']))
    assert [point.time for point in reopened.title_y_keyframes] == [0, .8]

    render.render_draft('p1', source, reopened, 'm09-title-keyframes', lambda _: None)
    output = root / 'output' / 'studio' / 'm09-title-keyframes.mp4'

    def title_centroid(timestamp):
        png = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(timestamp), '-i', str(output),
                                       '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
        frame = Image.open(io.BytesIO(png)).convert('RGB')
        diff = ImageChops.difference(frame, Image.new('RGB', frame.size, (64, 64, 64))).convert('L')
        mask = diff.point(lambda value: 255 if value > 20 else 0)
        bbox = mask.getbbox()
        assert bbox is not None
        return (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2, frame.width, bbox[3] - bbox[1], bbox[2] - bbox[0]

    early_x, early_y, width, _, early_width = title_centroid(.1)
    middle_x, middle_y, _, _, _ = title_centroid(.4)
    late_x, late_y, _, _, late_width = title_centroid(.7)
    assert abs(early_x - width * .67) < 60, (early_x, width)
    assert late_x > early_x + 100, (early_x, late_x)
    assert late_y > early_y + 200, (early_y, late_y)
    assert early_x < middle_x < late_x
    assert early_y < middle_y < late_y
    assert abs(late_width - early_width) > early_width * .2, (early_width, late_width)


def test_duplicate_title_keyframe_times_are_rejected():
    with __import__('pytest').raises(ValueError, match='unique times'):
        Draft.model_validate({'id': 'bad', 'title': 'bad', 'hook': '', 'scenes': [
            {'id': 's', 'label': 'scene', 'start': 0, 'end': 1}],
            'title_y_keyframes': [{'time': 1, 'value': .2}, {'time': 1, 'value': .4}]})


def test_studio_export_matches_editor_preview_fixture(client, root, source):
    fixture = Path(__file__).resolve().parents[2] / 'frontend' / 'tests' / 'fixtures' / 'm09-preview-draft.json'
    edit = json.loads(fixture.read_text(encoding='utf-8'))
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=30:d=3',
                    '-y', str(source)], check=True)
    base = '/studio/p1'
    created = client.post(base + '/drafts', json={'clip_ids': ['c1', 'c2'], 'title': edit['title']})
    assert created.is_success, created.text
    edit['id'] = created.json()['id']
    path = f"{base}/drafts/{edit['id']}"
    saved = client.put(path, json=edit)
    assert saved.is_success, saved.text
    artwork = client.post(base + '/title-preview', json=saved.json())
    assert artwork.is_success, artwork.text
    image = Image.open(io.BytesIO(artwork.content)).convert('RGBA')
    left, _, right, _ = image.getbbox()
    center = (left + right) / 2

    receipt = client.post(path + '/export', json={'revision': saved.json()['revision']})
    assert receipt.is_success, receipt.text
    job_id = receipt.json()['job_id']
    for _ in range(200):
        job = next(job for job in client.get(base).json()['jobs'] if job['job_id'] == job_id)
        if job['status'] in ('completed', 'failed'):
            break
        time.sleep(.05)
    assert job['status'] == 'completed', job
    download = client.get(f'{base}/exports/{job_id}/video')
    assert download.is_success and len(download.content) > 1000
    file = root / 'output' / 'studio' / f'{job_id}.mp4'
    probe = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                     '-show_entries', 'stream=width,height,r_frame_rate', '-of', 'json', str(file)])
    assert json.loads(probe)['streams'][0] == {'width': 320, 'height': 240, 'r_frame_rate': '24/1'}

    def frame_at(seconds):
        png = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(seconds), '-i', str(file),
                                       '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
        return Image.open(io.BytesIO(png)).convert('RGB')

    for seconds, offset in [(0, -.15), (.4, -.075), (.8, .15)]:
        frame = frame_at(seconds)
        title = frame.crop((0, 0, 320, 120)).convert('L').point(lambda luminance: 255 if luminance > 50 else 0)
        left, _, right, _ = title.getbbox()
        assert abs((left + right) / 2 - (center + 320 * offset)) <= 8
        assert all(abs(actual - expected) < 45 for actual, expected in zip(frame.getpixel((100, 155)), (255, 0, 0)))
    late = frame_at(1.25)
    assert late.crop((0, 0, 320, 120)).convert('L').getextrema()[1] < 25
    assert all(abs(actual - expected) < 45 for actual, expected in zip(late.getpixel((100, 155)), (0, 255, 255)))


def test_legacy_draft_defaults_to_current_editor_schema_without_losing_scene_identity():
    migrated = Draft.model_validate({'id': 'legacy', 'title': 'Legacy', 'hook': '', 'scenes': [
        {'id': 'kept-scene', 'label': 'Scene', 'start': 0, 'end': 1, 'evidence': 'kept'},
    ]})
    assert migrated.editor_schema_version == 1
    assert migrated.scenes[0].id == 'kept-scene'
    assert migrated.scenes[0].audio_gain == 1
    assert migrated.scenes[0].audio_gain_keyframes == []
    assert migrated.title_y_keyframes == []
    assert migrated.title_rotation_keyframes == []


def test_scene_audio_gain_keyframes_render_as_time_varying_volume(client, root, source):
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                    'color=0x404040:s=320x180:r=30:d=3', '-f', 'lavfi', '-i',
                    'sine=frequency=440:sample_rate=48000:duration=3', '-map', '0:v:0', '-map', '1:a:0',
                    '-shortest', '-y', str(source)], check=True)
    response = client.post('/studio/p1/drafts', json={'clip_ids': ['c1'], 'title': 'Audio gain keyframes'})
    assert response.status_code == 200, response.text
    edit = response.json()
    edit['scenes'][0]['audio_gain_keyframes'] = [
        {'time': 0, 'value': 1}, {'time': .8, 'value': 0, 'easing': 'ease_in'},
    ]
    saved = client.put(f"/studio/p1/drafts/{edit['id']}", json=edit)
    assert saved.status_code == 200, saved.text
    reopened = Draft.model_validate(next(row for row in client.get('/studio/p1').json()['drafts'] if row['id'] == edit['id']))
    assert [point.time for point in reopened.scenes[0].audio_gain_keyframes] == [0, .8]
    render.render_draft('p1', source, reopened, 'm09-audio-gain-keyframes', lambda _: None)
    output = root / 'output' / 'studio' / 'm09-audio-gain-keyframes.mp4'

    def rms(start):
        raw = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(start), '-t', '0.08', '-i', str(output),
                                       '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'])
        samples = __import__('array').array('f')
        samples.frombytes(raw)
        return (sum(sample * sample for sample in samples) / max(1, len(samples))) ** .5

    assert rms(.1) > rms(.7) * 2, (rms(.1), rms(.7))


def test_scene_audio_keyframe_timestamps_are_unique():
    with __import__('pytest').raises(ValueError, match='unique times'):
        Scene(id='s', label='scene', start=0, end=1, audio_gain_keyframes=[
            {'time': .5, 'value': .2}, {'time': .5, 'value': .8},
        ])


def test_scene_audio_keyframes_cannot_exceed_output_duration_after_speed_and_gaps():
    with __import__('pytest').raises(ValueError, match='rendered scene duration'):
        Scene(id='s', label='scene', start=0, end=2, speed=2,
              gap_before_frames=15, freeze_frames=15,
              audio_gain_keyframes=[{'time': 2.1, 'value': .5}])


def test_title_keyframes_cannot_exceed_title_duration():
    with __import__('pytest').raises(ValueError, match='opening title duration'):
        Draft.model_validate({'id': 'late-title-keyframe', 'title': 'Title', 'hook': '',
            'scenes': [{'id': 's', 'label': 'scene', 'start': 0, 'end': 2}],
            'title_duration': 1,
            'title_opacity_keyframes': [{'time': 1.1, 'value': .5}]})


def test_title_blend_mode_persists_and_renders(client, root, source):
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                    'color=0x404040:s=320x180:r=30:d=2', '-y', str(source)], check=True)
    response = client.post('/studio/p1/drafts', json={'clip_ids': ['c1'], 'title': 'Blend mode'})
    assert response.status_code == 200, response.text
    edit = response.json()
    edit.update(aspect='original', layout='fit', hook='BLEND', title_style='neon', title_motion=False,
                title_template_version=6, title_font_family='sans', title_duration=1.5,
                title_blend_mode='screen', title_x=.68, original_audio=False, subtitles=False)
    path = f"/studio/p1/drafts/{edit['id']}"
    saved = client.put(path, json=edit)
    assert saved.status_code == 200, saved.text
    state = client.get('/studio/p1').json()
    reopened = Draft.model_validate(next(row for row in state['drafts'] if row['id'] == edit['id']))
    assert reopened.title_blend_mode == 'screen'
    assert reopened.title_font_family == 'sans'
    render.render_draft('p1', source, reopened, 'm09-title-blend-screen', lambda _: None)
    output = root / 'output' / 'studio' / 'm09-title-blend-screen.mp4'
    probe = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'stream=width,height',
                                     '-of', 'csv=s=x:p=0', str(output)], text=True).strip()
    assert probe == '320x180'
    normal = reopened.model_copy(update={'title_blend_mode': 'normal'})
    render.render_draft('p1', source, normal, 'm09-title-blend-normal', lambda _: None)
    normal_output = root / 'output' / 'studio' / 'm09-title-blend-normal.mp4'
    screen_frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.2', '-i', str(output),
                                            '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
    normal_frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.2', '-i', str(normal_output),
                                            '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
    assert ImageChops.difference(Image.open(io.BytesIO(screen_frame)), Image.open(io.BytesIO(normal_frame))).getbbox()
    reference = Image.new('L', (320, 180), 64)
    def bounds(frame):
        return ImageChops.difference(Image.open(io.BytesIO(frame)).convert('L'), reference).point(
            lambda value: 255 if value > 15 else 0).getbbox()
    screen_box, normal_box = bounds(screen_frame), bounds(normal_frame)
    assert screen_box and normal_box
    assert abs(sum(screen_box[::2]) - sum(normal_box[::2])) < 24
    assert sum(screen_box[::2]) > 320


def test_canvas_and_scene_properties_survive_reorder_and_render(client, root, source):
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                    'color=0x204060:s=320x180:r=30:d=3', '-f', 'lavfi', '-i',
                    'sine=frequency=440:duration=3', '-shortest', '-y', str(source)], check=True)
    response = client.post('/studio/p1/drafts', json={'clip_ids': ['c1', 'c2'], 'title': 'Canvas test'})
    assert response.status_code == 200, response.text
    edit = response.json()
    edit.update(canvas_size=[320, 240], canvas_background='#147A28', output_fps=24, subtitles=False)
    first, second = edit['scenes']
    first.update(video_effect='negative', video_mask='inset', speed=1.25, video_scale=.8,
                 video_rotation=10, video_x=.05, video_opacity=.9, audio_muted=True)
    second.update(video_mask='cinema', graphic={
        'x': .2, 'y': .25, 'width': .2, 'height': .2, 'fill': '#FF0000', 'stroke': '#FFFF00', 'stroke_width': .02,
    })
    edit['scenes'] = [second, first]
    saved = client.put(f"/studio/p1/drafts/{edit['id']}", json=edit)
    assert saved.status_code == 200, saved.text
    reopened = Draft.model_validate(next(row for row in client.get('/studio/p1').json()['drafts']
                                         if row['id'] == edit['id']))
    assert [(scene.id, scene.video_mask) for scene in reopened.scenes] == [
        (second['id'], 'cinema'), (first['id'], 'inset')]
    assert reopened.scenes[1].speed == 1.25
    assert reopened.scenes[0].graphic.fill == '#FF0000'
    assert reopened.scenes[1].graphic is None
    result = render.render_draft('p1', source, reopened, 'm09-canvas', lambda _: None)
    assert abs(result['duration'] - 1.8) < .06
    output = root / 'output' / 'studio' / 'm09-canvas.mp4'
    probe = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                     'stream=width,height,avg_frame_rate', '-of', 'json', str(output)])
    video = json.loads(probe)['streams'][0]
    assert (video['width'], video['height'], video['avg_frame_rate']) == (320, 240, '24/1')
    for time, inverted in [('0.25', False), ('1.25', True)]:
        frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', time, '-i', str(output),
                                         '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
        image = Image.open(io.BytesIO(frame)).convert('RGB')
        red, green, blue = image.getpixel((160, 5))
        assert green > red + 65 and green > blue + 65
        red, green, blue = image.getpixel((160, 120))
        assert (red > blue) == inverted
        fill = image.getpixel((90, 85))
        stroke = image.getpixel((66, 85))
        if not inverted:
            assert fill[0] > 210 and fill[1] < 45 and fill[2] < 45
            assert stroke[0] > 210 and stroke[1] > 210 and stroke[2] < 45


def test_independent_video_axes_override_legacy_scale_in_saved_export(client, root, source):
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i',
                    'color=white:s=320x180:r=30:d=2', '-y', str(source)], check=True)
    response = client.post('/studio/p1/drafts', json={'clip_ids': ['c1'], 'title': 'Independent scale'})
    assert response.status_code == 200, response.text
    edit = response.json()
    edit.update(aspect='original', layout='fit', original_audio=False, subtitles=False, hook='')
    edit['scenes'][0].update(video_scale=.7, video_scale_x=.5, video_scale_y=1)
    saved = client.put(f"/studio/p1/drafts/{edit['id']}", json=edit)
    assert saved.status_code == 200, saved.text
    reopened = Draft.model_validate(next(row for row in client.get('/studio/p1').json()['drafts']
                                         if row['id'] == edit['id']))
    assert (reopened.scenes[0].video_scale, reopened.scenes[0].video_scale_x,
            reopened.scenes[0].video_scale_y) == (.7, .5, 1)
    render.render_draft('p1', source, reopened, 'm09-video-axes', lambda _: None)
    output = root / 'output' / 'studio' / 'm09-video-axes.mp4'
    frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.25', '-i', str(output),
                                     '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
    bounds = Image.open(io.BytesIO(frame)).convert('L').point(lambda value: 255 if value > 128 else 0).getbbox()
    assert bounds == (80, 0, 240, 180)


def test_custom_title_uses_same_canvas_and_style_in_preview_and_mp4(client, root, source):
    response = client.post('/studio/p1/drafts', json={'clip_ids': ['c1'], 'title': 'Custom text'})
    assert response.status_code == 200, response.text
    edit = response.json()
    edit.update(hook='Custom\nHeadline', canvas_size=[360, 240], title_style='custom', title_motion=False,
                title_font_family='sans', title_accent='#FF0077', subtitles=False, original_audio=False,
                title_typography={'size': 10, 'bold': True, 'italic': True, 'underline': True, 'align': 'left',
                                  'spacing': 40, 'plate': True, 'padding': 5, 'radius': 2, 'border': 1,
                                  'plate_offset': 3})
    preview = client.post('/studio/p1/title-preview', json=edit)
    assert preview.status_code == 200, preview.text
    artwork = Image.open(io.BytesIO(preview.content)).convert('RGBA')
    assert artwork.size == (360, 240)
    colored = next((index % 360, index // 360) for index, pixel in enumerate(artwork.getdata())
                   if pixel == (255, 0, 119, 255) and artwork.getpixel((index % 360 + 2, index // 360)) == pixel
                   and artwork.getpixel((index % 360, index // 360 + 2)) == pixel)
    render.render_draft('p1', source, Draft.model_validate(edit), 'm09-custom', lambda _: None)
    output = root / 'output' / 'studio' / 'm09-custom.mp4'
    frame = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', '0.2', '-i', str(output),
                                     '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'])
    rendered = Image.open(io.BytesIO(frame)).convert('RGB')
    x, y = colored
    # H.264 chroma averaging can shift the strongest color within a 2x2 block.
    rgb = (rendered.getpixel((x + dx, y + dy)) for dx in range(3) for dy in range(3))
    assert any(red > 210 and green < 50 and 60 < blue < 160 for red, green, blue in rgb)


def test_invalid_title_blend_mode_is_rejected():
    with __import__('pytest').raises(ValueError):
        Draft.model_validate({'id': 'bad-blend', 'title': 'Title', 'hook': 'Title',
            'scenes': [{'id': 's', 'label': 'scene', 'start': 0, 'end': 1}],
            'title_blend_mode': 'unsupported'})


def test_v6_title_font_family_changes_preview_artwork_and_preserves_canvas():
    from backend.services.studio import title_art

    base = Draft.model_validate({'id': 'font-family', 'title': 'Font family', 'hook': 'SAME TITLE',
        'scenes': [{'id': 's', 'label': 'scene', 'start': 0, 'end': 2}],
        'title_style': 'neon', 'title_template_version': 6})
    condensed = base.model_copy(update={'title_font_family': 'condensed'})
    sans = base.model_copy(update={'title_font_family': 'sans'})
    display_png = title_art.png_bytes(base.hook, base.title_style, 320, 180, **title_art.options_for(base))
    condensed_png = title_art.png_bytes(condensed.hook, condensed.title_style, 320, 180,
                                        **title_art.options_for(condensed))
    sans_png = title_art.png_bytes(sans.hook, sans.title_style, 320, 180, **title_art.options_for(sans))
    display = Image.open(io.BytesIO(display_png)).convert('RGBA')
    condensed_image = Image.open(io.BytesIO(condensed_png)).convert('RGBA')
    sans_image = Image.open(io.BytesIO(sans_png)).convert('RGBA')
    assert display.size == condensed_image.size == sans_image.size == (320, 180)
    assert ImageChops.difference(display, condensed_image).getbbox()
    assert ImageChops.difference(display, sans_image).getbbox()
    assert title_art.options_for(condensed)['font_family'] == 'condensed'


def test_title_font_family_is_rejected_outside_supported_values():
    with __import__('pytest').raises(ValueError):
        Draft.model_validate({'id': 'bad-font-family', 'title': 'Title', 'hook': 'Title',
            'scenes': [{'id': 's', 'label': 'scene', 'start': 0, 'end': 1}],
            'title_font_family': 'unsupported'})
