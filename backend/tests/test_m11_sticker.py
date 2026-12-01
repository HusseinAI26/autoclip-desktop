import io
import subprocess

from PIL import Image

from backend.services.studio import media_library, render
from backend.services.studio.models import Draft, MediaLayer, Scene
from backend.tests.test_studio import root, source  # noqa: F401


def test_sticker_bounces_on_the_output_clock(root, source):
    image = io.BytesIO()
    Image.new('RGBA', (100, 25), (255, 0, 255, 255)).save(image, 'PNG')
    image.seek(0)
    asset = media_library.ingest('p1', image, 'sticker.png')
    sticker = MediaLayer(id='a' * 32, asset_id=asset['id'], role='sticker', start=.1,
                         duration=.8, sticker_motion='bounce', sticker_size=.4)
    scene = Scene(id='a', start=0, end=1, video_effect='saturation', video_saturation=0)
    draft = Draft(id='sticker', title='Sticker', scenes=[scene], original_audio=False,
                  subtitles=False, media_layers=[sticker])
    render.render_draft('p1', source, draft, 'm11-sticker', lambda _: None)
    path = root / 'output' / 'studio' / 'm11-sticker.mp4'

    def pixels(at):
        png = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(path),
                                       '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-'])
        with Image.open(io.BytesIO(png)) as frame:
            frame = frame.convert('RGB')
            return [(i % frame.width, i // frame.width) for i, (r, g, b) in enumerate(frame.getdata())
                    if r > 180 and g < 70 and b > 160]

    start, apex = pixels(.101), pixels(.334)
    assert start and apex and not pixels(0)
    assert min(y for _, y in start) - min(y for _, y in apex) >= 6
    assert abs((max(x for x, _ in apex) - min(x for x, _ in apex)) / (max(y for _, y in apex) - min(y for _, y in apex)) - 4) < .4
