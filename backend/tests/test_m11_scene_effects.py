import subprocess

from backend.services.studio import render
from backend.services.studio.models import Draft, Scene
from backend.tests.test_studio import root, source  # noqa: F401


def test_scene_saturation_is_applied_to_export(root, source):
    scene = Scene(id='a', start=.1, end=.6, video_effect='saturation', video_saturation=0,
                  video_effect_start=.1, video_effect_end=.3)
    draft = Draft(id='saturation', title='Saturation', scenes=[scene], subtitles=False, original_audio=False)
    render.render_draft('p1', source, draft, 'm11-saturation', lambda _: None)
    path = root / 'output' / 'studio' / 'm11-saturation.mp4'
    def chroma(at):
        pixels = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(path),
                                          '-frames:v', '1', '-vf', 'scale=16:16',
                                          '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
        assert len(pixels) == 16 * 16 * 3
        return max(max(pixels[i:i+3]) - min(pixels[i:i+3]) for i in range(0, len(pixels), 3))

    assert chroma(0) > 20
    assert chroma(.2) <= 3
    assert chroma(.4) > 20


def test_timed_blur_reduces_edges_only_in_selected_range(root, source):
    scene = Scene(id='a', start=0, end=.9, video_effect='blur', video_blur=4,
                  video_effect_start=.2, video_effect_end=.5)
    draft = Draft(id='blur', title='Blur', scenes=[scene], subtitles=False, original_audio=False)
    render.render_draft('p1', source, draft, 'm11-blur', lambda _: None)
    path = root / 'output' / 'studio' / 'm11-blur.mp4'

    def edges(at):
        pixels = subprocess.check_output(['ffmpeg', '-v', 'error', '-ss', str(at), '-i', str(path),
                                          '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
        assert len(pixels) == 320 * 180
        return sum(abs(right - left) for left, right in zip(pixels, pixels[1:]))

    assert edges(.35) < .7 * min(edges(.1), edges(.7))
