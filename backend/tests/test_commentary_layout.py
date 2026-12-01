"""Clip type 6 (commentary): intro on the camera, floating pulsing camera, focus zoom + arrow, flash."""
import shutil
import subprocess
from types import SimpleNamespace

import pytest

from backend.services.studio import commentary_layout as cl
from backend.services.studio.models import Draft, GenerationOptions, Scene
from backend.tests.test_studio import root  # noqa: F401


def _source(path, seconds=12):
    if not shutil.which('ffmpeg'):
        pytest.skip('ffmpeg unavailable')
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'testsrc2=s=640x360:r=30:d={seconds}',
                    '-f', 'lavfi', '-i', f"aevalsrc='0.4*sin(2*PI*220*t)*(0.3+0.7*gt(mod(t,2),1))':s=48000:d={seconds}",
                    '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-y', str(path)], check=True)
    return path


def test_plan_has_intro_pulse_focus_and_flash(tmp_path):
    video = _source(tmp_path / 's.mp4')
    draft = SimpleNamespace(scenes=[SimpleNamespace(start=0, end=12, speed=1)], facecam_region=(0, .4, .25, .25))
    plan = cl.plan_effects(video, draft, [0.], [12.], [{'text': ' this', 'start': 6.0, 'end': 6.3}])
    assert 1.2 <= plan.intro_end <= 3
    assert len(plan.levels) == 120 and max(plan.levels) > .8 and min(plan.levels) < .3
    assert len(plan.focus) == 1 and plan.focus[0][0] >= plan.intro_end
    assert all(0 < value < 1 for value in plan.focus[0][2:])
    # Short clips skip the intro; a missing focus word means no zoom.
    short = cl.plan_effects(video, SimpleNamespace(scenes=[SimpleNamespace(start=0, end=4, speed=1)], facecam_region=(0, .4, .25, .25)), [0.], [4.], [])
    assert short.intro_end == 0 and short.focus == []


def test_scene_graph_layers(tmp_path):
    draft = SimpleNamespace(facecam_region=(0, .4, .25, .25))
    plan = cl.EffectPlan(total=10, intro_end=2, levels=[.5] * 100, focus=[(5, 6.6, .4, .6)], flashes=[8.0],
                         beats=[{'t': 3.0, 'strength': 1., 'reason': 'punchline', 'word': 'boom'}])
    graph = cl.scene_graph(draft, plan, 0, 0., 10., 1080, 1920, (1920, 1080), tmp_path)
    for part in ('gblur', 'alphamerge', 'sendcmd=', 'scale@pip0', "enable='gte(t,8.000)*lt(t,8.140)'", 'sin(t*9)', '[base]'):
        assert part in graph, part
    assert (tmp_path / 'commentary-0.cmd').read_text().count('scale@pip0 w') == 301
    # A later scene only gets the windows that fall inside it, in its own time.
    later = cl.scene_graph(draft, plan, 1, 4., 3., 1920, 1080, (1920, 1080), tmp_path)
    assert 'gte(t,1.000)*lt(t,2.600)' in later and '[ifull]' not in later


def test_studio_render_draws_commentary_in_both_formats(root, tmp_path):
    video = _source(root / 'commentary.mp4')
    options = GenerationOptions(processing_configured=True, clip_type='commentary', stream_camera_region=(0, .4, .25, .25))
    for aspect, size in (('portrait', (1080, 1920)), ('original', (640, 360))):
        draft = Draft(id=f'c-{aspect}', title='Commentary', scenes=[Scene(id='a', start=0, end=10)], subtitles=False,
                      aspect=aspect, layout='blur' if aspect == 'portrait' else 'fit', clip_layout='commentary_cam',
                      facecam_region=(0, .4, .25, .25), generation_options=options)
        from backend.services.studio import render
        result = render.render_draft('p1', video, draft, f'job-{aspect}', lambda _: None)
        assert (result['width'], result['height']) == size
        assert abs(result['duration'] - 10) < .2


def test_wizard_commentary_uses_the_camera_box():
    from backend.services.studio import jobs
    options = GenerationOptions(processing_configured=True, clip_type='commentary', stream_camera_region=(0, .4, .2, .2), cut_silence=False, landscape=True)
    import backend.services.publish_export as pe
    pe_load = pe._load_srt_entries
    pe._load_srt_entries = lambda pid: []
    try:
        base = {'scenes': [{'start': 0, 'end': 5}], 'title': 'T', 'hook': 'H', 'origin': 'auto-content'}
        tall = jobs._step_three_layout('p', {**base, 'aspect': 'portrait'}, None, {}, options, {})
        wide = jobs._step_three_layout('p', {**base, 'aspect': 'original'}, None, {}, options, {})
    finally:
        pe._load_srt_entries = pe_load
    assert tall['clip_layout'] == 'commentary_cam' and tuple(tall['facecam_region']) == (0, .4, .2, .2)
    assert wide['clip_layout'] == 'commentary_cam' and wide['layout'] == 'fit'


def test_focus_words_work_in_russian_and_arabic():
    scenes = [SimpleNamespace(start=0, end=20, speed=1)]
    words = [{'text': ' Смотри!', 'start': 4.0}, {'text': ' شوف', 'start': 9.0}, {'text': ' nothing', 'start': 12.0}]
    assert cl._focus_times(words, scenes, [0.]) == [4.0, 9.0]
