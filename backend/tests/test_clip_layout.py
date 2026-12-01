"""Exercise Step 3 from plan through real short local encodes."""
from array import array
import hashlib
import shutil
import subprocess

import pytest

from backend.services.studio import jobs, planning, render, store
from backend.services.studio.clip_layout import select_layout
from backend.services.studio.models import Draft, ImportOptions


def _tool(name, *args):
    return subprocess.run([name, '-v', 'error', *map(str, args)], check=True, capture_output=True).stdout


def _scan(x, y, w, h):
    face = {'x': x, 'y': y, 'w': w, 'h': h}
    return [{'shots': [(0, 1, [{'frontal': [face], 'turned': []}] * 4)]}]


@pytest.mark.parametrize('requested,content,confidence,scans,track,expected,reason', [
    ('auto', 'mixed', .9, [], False, 'default', 'ambiguous_content'),
    ('auto', 'gameplay', .9, [], False, 'gaming', 'gameplay_content_no_facecam'),
    ('auto', 'talk', .9, [], True, 'speaker', 'speaker_track_detected'),
    ('speaker', 'other', 0, [], False, 'default', 'no_reliable_speaker'),
    ('auto', 'other', 0, _scan(.86, .18, .08, .13), True, 'gaming_facecam', 'stable_inset_facecam'),
    ('gaming', 'other', 0, _scan(.50, .15, .08, .13), True, 'gaming_facecam', 'stable_inset_facecam'),
    ('gaming', 'other', 0, _scan(.51, .55, .22, .31), True, 'gaming', 'no_reliable_facecam'),
])
def test_layout_choice(requested, content, confidence, scans, track, expected, reason):
    layout, why, region = select_layout(requested, content, confidence, scans, track)
    assert (layout, why) == (expected, reason)
    assert (region is not None) == (expected == 'gaming_facecam')


@pytest.fixture
def sample(tmp_path, monkeypatch):
    if not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        pytest.skip('FFmpeg and FFprobe required')
    monkeypatch.setenv('AUTOCLIP_DATA_DIR', str(tmp_path))
    raw = store.directory('fixture') / 'raw'
    raw.mkdir(parents=True)
    video = raw / 'input.mp4'
    _tool('ffmpeg', '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=2.6',
          '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*440*t)*between(t\\,2.2\\,2.45):s=48000:d=2.6',
          '-vf', "drawbox=x=244:y=3:w=62:h=53:c=red:t=fill,drawbox=x=120:y=40:w=80:h=100:c=green:t=fill:enable='gte(t,2.2)'",
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', video)
    (raw / 'input.srt').write_text('1\n00:00:02,200 --> 00:00:02,450\nSYNC MARKER\n', encoding='utf-8')
    return video


def _never(*_args, **_kwargs):
    pytest.fail('Parts must bypass AI selection and packaging')


def _parts(sample, monkeypatch, clip_type, *, facecam=False, face=True):
    def detect(value, _video, *, scans, **_kwargs):
        key = tuple((scene['start'], scene['end']) for scene in value['scenes'])
        if facecam:
            scans[key] = _scan(.86, .18, .08, .13)
        if face:
            scenes = [{**scene, 'crop_x': .5, 'crop_track': [{'start': 0, 'crop_x': .5}]} for scene in value['scenes']]
            return scenes, 'speaker'
        return None, 'full_frame'

    monkeypatch.setattr(jobs, '_speaker_framing', detect)
    monkeypatch.setattr(jobs, '_content_drafts', _never)
    monkeypatch.setattr(jobs, '_posts_for', _never)
    monkeypatch.setattr(planning.analysis_preferences, 'load', _never)
    options = ImportOptions.model_validate({'generation_options': {
        'parts_mode': True, 'part_duration': 1, 'clip_type': clip_type, 'stream_camera_share': .3,
    }})
    plan = planning.recommend(sample, options)
    drafts, variants, events = jobs._initial_derive('fixture', plan, sample, {}, ['original'], {}, [])
    assert [draft['title'] for draft in drafts] == ['Part 1', 'Part 2', 'Part 3']
    assert [(d['scenes'][0]['start'], d['scenes'][0]['end']) for d in drafts] == [(0, 1), (1, 2), (2, 2.6)]
    assert all(v['status'] == 'queued' and not v['branding']['outro_enabled'] for v in variants)
    assert not events
    return Draft.model_validate(drafts[-1])


def _rgb(path, time):
    w, h = 108, 192
    return _tool('ffmpeg', '-ss', time, '-i', path, '-vf', f'scale={w}:{h}',
                 '-frames:v', 1, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')


def _pixel(frame, x, y):
    pos = (y * 108 + x) * 3
    return tuple(frame[pos:pos + 3])


@pytest.mark.real_media_probe
@pytest.mark.parametrize('requested,facecam,face,expected', [
    ('default', False, False, 'default'),
    ('auto', False, False, 'default'),
    ('speaker', False, True, 'speaker'),
    ('gaming', False, False, 'gaming'),
    ('gaming', True, True, 'gaming_facecam'),
])
def test_parts_render_image_audio_and_captions(sample, monkeypatch, requested, facecam, face, expected):
    source_hash = hashlib.sha256(sample.read_bytes()).digest()
    draft = _parts(sample, monkeypatch, requested, facecam=facecam, face=face)
    assert draft.clip_layout == expected
    if requested == 'auto':
        assert draft.clip_layout_reason == 'ambiguous_content'
    result = render.render_draft('fixture', sample, draft, 'sync', lambda _: None)
    assert (result['width'], result['height']) == (1080, 1920)
    assert result['duration'] == pytest.approx(.6, abs=.04)
    output = store.directory('fixture') / 'output' / 'studio' / 'sync.mp4'
    early, active, late = (_rgb(output, t) for t in (.10, .30, .51))
    x, y = (54, 118) if facecam else (54, 96)
    assert _pixel(early, x, y)[2] > 130
    assert _pixel(active, x, y)[1] > 60  # source visual change at 2.2 seconds
    if facecam:
        assert _pixel(active, 54, 25)[0] > 140  # red camera in top 30 percent
        assert _pixel(active, 54, 58)[0] < 100  # gameplay starts at line 58/192
    def white(frame):
        return sum(min(frame[i:i + 3]) > 180 for i in range(0, len(frame), 3))
    def caption(time):
        return _tool('ffmpeg', '-ss', time, '-i', output, '-vf', 'crop=1080:900:0:1020',
                     '-frames:v', 1, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
    assert white(caption(.30)) > max(white(caption(.10)), white(caption(.51))) + 2, result
    pcm = array('h', _tool('ffmpeg', '-i', output, '-map', '0:a:0', '-ac', 1, '-ar', 48000, '-f', 's16le', '-'))
    def peak(start, end):
        return max(abs(v) for v in pcm[round(start * 48000):round(end * 48000)])
    assert peak(.05, .15) < peak(.25, .4) / 20
    assert peak(.49, .55) < peak(.25, .4) / 20
    assert hashlib.sha256(sample.read_bytes()).digest() == source_hash



@pytest.mark.real_media_probe
def test_parts_keep_selected_window_and_shared_frame_boundaries(sample):
    options = ImportOptions(source_window={'start': .3, 'end': 2.53}, generation_options={
        'parts_mode': True, 'part_duration': .73,
    })
    plan = planning.recommend(sample, options)
    parts = [d['scenes'][0] for d in jobs._parts_drafts(plan, sample, options.generation_options)]
    assert parts[0]['start'] == .3
    assert parts[-1]['end'] == 2.53
    for left, right in zip(parts, parts[1:]):
        assert left['end'] == right['start']
        assert (left['end'] - .3) * 30 == pytest.approx(round((left['end'] - .3) * 30))


def test_normal_selection_retains_existing_candidate_range_and_applies_layout(monkeypatch):
    from backend.services.studio.models import Scene
    source = Draft(id='base', title='Candidate', scenes=[Scene(id='s', start=8, end=33)]).model_dump()
    monkeypatch.setattr(jobs, '_content_drafts', lambda *_a: [source])
    monkeypatch.setattr(jobs, '_source_has_burned_subtitles', lambda *_a: False)
    monkeypatch.setattr(jobs, '_prefetch_packaging', lambda *_a: None)
    monkeypatch.setattr(jobs, '_posts_for', lambda *_a: {})
    monkeypatch.setattr(jobs, '_apply_packaging', lambda _pid, value, *_a: value)
    monkeypatch.setattr(jobs, '_apply_framing', _never)
    drafts, variants, _ = jobs._initial_derive(
        'fixture', {'overrides': {'generation_options': {'clip_type': 'default'}}},
        None, {}, ['original'], {}, [],
    )
    assert variants[0]['status'] == 'queued'
    draft = Draft.model_validate(drafts[0])
    assert (draft.scenes[0].start, draft.scenes[0].end) == (8, 33)
    assert (draft.aspect, draft.clip_layout_reason) == ('portrait', 'requested_default')



def test_parts_local_caption_cache_preserves_source(sample, monkeypatch):
    from types import SimpleNamespace
    from backend.services import ai_model_settings, sensevoice_runtime
    from backend.services.studio import readiness
    source_caption = sample.parent / 'input.srt'
    original = source_caption.read_bytes()
    source_caption.unlink()
    monkeypatch.setattr(ai_model_settings, 'load',
                        lambda: SimpleNamespace(transcription=SimpleNamespace(provider='sensevoice_local')))
    monkeypatch.setattr(readiness, 'transcription_check', lambda: {'ok': True})
    monkeypatch.setattr(jobs.audio, 'has_audio', lambda _: True)
    calls = []

    def transcribe(video, path, *, deny_network):
        calls.append(video)
        assert deny_network
        path.write_bytes(original)

    monkeypatch.setattr(sensevoice_runtime, 'transcribe', transcribe)
    jobs._prepare_parts_captions('fixture', sample)
    jobs._prepare_parts_captions('fixture', sample)
    target = store.directory('fixture') / 'metadata' / 'parts-captions.srt'
    assert target.read_bytes() == original
    assert calls == [sample]
    assert not source_caption.exists()



@pytest.mark.real_media_probe
def test_stream_parts_use_one_cut_sheet_for_both_panels_audio_and_caption(sample):
    from backend.services.studio import packaging_render
    from backend.services.studio.models import GenerationOptions
    options = GenerationOptions(clip_type='stream', parts_mode=True, part_duration=1.5, cut_silence=True,
                                stream_camera_region=(.75, .02, .24, .29), caption_position=(.5, .62),
                                caption_font='anton', highlight_color='#00FF00')
    plan = planning.recommend(sample, ImportOptions(generation_options=options))
    rows, variants, _ = jobs._initial_derive('fixture', plan, sample, {}, ['original'], {}, [])
    assert len(rows) == len(variants) == 2
    draft = Draft.model_validate(rows[-1])
    assert draft.clip_layout == 'stream_facecam'
    assert draft.scenes[0].start == 1.5
    assert draft.scenes[-1].end == 2.6
    assert draft.scenes[0].end < draft.scenes[-1].start
    events = packaging_render.positioned_caption_events(draft.scenes[-1],
        [{'start_time': '00:00:02,200', 'end_time': '00:00:02,450', 'text': 'SYNC MARKER'}], options)
    assert '\\pos(540,1190)' in events and '\\fnAnton' in events and '&H0000FF00' in events
    result = render.render_draft('fixture', sample, draft, 'stream-sync', lambda _: None)
    assert result['duration'] < 1.1
    output = store.directory('fixture') / 'output' / 'studio' / 'stream-sync.mp4'
    # Plan 2: the camera fills its whole half (no matte), the gameplay half has no camera.
    assert _pixel(_rgb(output, .22), 54, 35)[0] > 140
    assert _pixel(_rgb(output, .22), 54, 90)[0] > 140
    assert _pixel(_rgb(output, .22), 54, 101)[0] < 100
    pcm = array('h', _tool('ffmpeg', '-i', output, '-map', '0:a:0', '-f', 's16le', '-'))
    assert max(map(abs, pcm)) > 1000



def test_moment_budget_keeps_manual_ranges_and_fills_only_disjoint_slots():
    from backend.services.studio.models import GenerationOptions

    prefs = {'goal': 'content'}
    manual = jobs._manual_drafts({'preferences': prefs}, GenerationOptions(
        clip_count=10, manual_clips=[{'start': 600 + i * 30, 'end': 610 + i * 30} for i in range(6)]))
    duplicates = [{'id': 'overlap', 'scenes': [{'start': 606, 'end': 614}], jobs.SCORE_KEY: 100}]
    choices = [{'id': str(i), 'scenes': [{'start': 800 + i * 20, 'end': 810 + i * 20}]} for i in range(7)]
    selected = jobs._selected_moments(duplicates + choices, manual, 10)
    assert selected[:6] == manual
    assert [row['id'] for row in selected[6:]] == ['0', '1', '2', '3']


@pytest.mark.real_media_probe
def test_custom_parts_have_one_shared_boundary_and_can_merge_all(sample):
    from backend.services.studio.models import GenerationOptions

    plan = {'preferences': {}, 'overrides': {'source_window': {'start': .6, 'end': 2.6}}}
    opts = GenerationOptions(parts_mode=True, part_boundaries=[1.4])
    shared = [d['scenes'][0] for d in jobs._parts_drafts(plan, sample, opts)]
    assert [(s['start'], s['end']) for s in shared] == [(.6, 1.4), (1.4, 2.6)]
    merged = list(jobs._parts_drafts(plan, sample, opts.model_copy(update={'part_boundaries': []})))
    assert len(merged) == 1
    assert (merged[0]['scenes'][0]['start'], merged[0]['scenes'][0]['end']) == (.6, 2.6)



@pytest.mark.real_media_probe
def test_manual_stream_uses_nonzero_source_window_for_picture_audio_and_caption(sample, monkeypatch):
    from backend.services.studio.models import GenerationOptions
    monkeypatch.setattr(jobs, '_content_drafts', _never)
    options = GenerationOptions(clip_type='stream', clip_count=1, caption_position=(.5, .65),
                                stream_camera_region=(.75, .02, .24, .29),
                                manual_clips=[{'start': 2, 'end': 2.6}])
    window = ImportOptions(source_window={'start': 1.5, 'end': 2.6}, generation_options=options)
    plan = planning.recommend(sample, window)
    rows, variants, _ = jobs._initial_derive('fixture', plan, sample, {}, ['original'], {}, [])
    assert len(rows) == len(variants) == 1
    draft = Draft.model_validate(rows[0])
    assert (draft.scenes[0].start, draft.scenes[0].end) == (2, 2.6)
    info = render.render_draft('fixture', sample, draft, 'manual-sync', lambda _: None)
    assert info['duration'] == pytest.approx(.6, abs=.04)
    output = store.directory('fixture') / 'output' / 'studio' / 'manual-sync.mp4'
    early, active = (_rgb(output, at) for at in (.10, .30))
    assert _pixel(early, 54, 144)[2] > 130
    assert _pixel(active, 54, 144)[1] > 60
    assert _pixel(active, 54, 48)[0] > 130
    pcm = array('h', _tool('ffmpeg', '-i', output, '-map', '0:a:0', '-ac', 1, '-ar', 48000, '-f', 's16le', '-'))
    assert max(map(abs, pcm[12000:16800])) > 20 * max(map(abs, pcm[2400:7200]))
    def caption_at(at):
        frame = _tool('ffmpeg', '-ss', at, '-i', output, '-vf', 'crop=700:120:190:1188',
                      '-frames:v', 1, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
        return sum(r > 170 and g > 150 and b < 100 for r, g, b in zip(frame[::3], frame[1::3], frame[2::3]))
    assert caption_at(.30) > caption_at(.10) + 30



@pytest.mark.real_media_probe
def test_processing_switches_change_the_real_render(sample, monkeypatch, tmp_path):
    from backend.services.studio import processing
    from backend.services.studio.models import GenerationOptions, Scene
    from shutil import copyfile

    stock = tmp_path / 'overlay.mp4'
    _tool('ffmpeg', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=2',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', stock)

    def provider(query, target, *, portrait):
        assert query and portrait
        copyfile(stock, target)
        return {'status': 'applied', 'source': 'https://www.pexels.com/video/test-1/', 'credit': 'Fixture'}

    monkeypatch.setattr(processing, 'fetch_stock', provider)
    scene = Scene(id='s', start=0, end=2.6)
    options = GenerationOptions(processing_configured=True, stock_footage=True,
                                social_banner=True, social_handle='@Creator', caption_font='anton')
    draft = Draft(id='task5', title='Testing video', hook='Opening hook', scenes=[scene], aspect='portrait',
                  layout='crop', clip_layout='default', generation_options=options, subtitles=True)
    enabled = render.render_draft('fixture', sample, draft, 'processing-on', lambda _: None)
    assert enabled['stock_footage']['status'] == 'applied'
    off = options.model_copy(update={'stock_footage': False, 'social_banner': False,
                                     'text_hook': False, 'captions': False})
    disabled = render.render_draft('fixture', sample, draft.model_copy(update={'generation_options': off}),
                                  'processing-off', lambda _: None)
    assert disabled['duration'] == enabled['duration']
    folder = store.directory('fixture') / 'output' / 'studio'
    with_layers, without_layers = folder / 'processing-on.mp4', folder / 'processing-off.mp4'
    assert _pixel(_rgb(with_layers, 1), 54, 77)[0] > 180
    assert _pixel(_rgb(without_layers, 1), 54, 77)[2] > 100
    on, off = (_rgb(path, .20) for path in (with_layers, without_layers))
    def changed_pixels(start, end):
        return sum(abs(a - b) > 30 for a, b in zip(on[start*324:end*324], off[start*324:end*324]))
    assert changed_pixels(12, 64) > 50
    assert changed_pixels(162, 179) > 20
    on, off = (_rgb(path, 2.30) for path in (with_layers, without_layers))
    assert changed_pixels(132, 153) > 10
    audio = [_tool('ffmpeg', '-i', path, '-map', '0:a:0', '-f', 's16le', '-') for path in (with_layers, without_layers)]
    assert audio[0] == audio[1]


def test_processing_titles_and_conservative_silence():
    from backend.services.studio.clip_layout import cut_silent_spans
    from backend.services.studio.processing import title_copy

    text = 'The new fishing rod landed a big trout'
    assert title_copy(text, 'descriptive') == text
    assert title_copy(text, 'clickbait') != text
    scene = {'id': 's', 'start': 2, 'end': 6}
    spans = cut_silent_spans([scene], lambda *_: [(2.7, 3.3), (3.8, 5.2)], minimum=.6, guard=.12)
    assert len(spans) == 2
    assert spans[0]['end'] == pytest.approx(3.9333333)
    assert spans[1]['start'] == pytest.approx(5.0666667)



def test_pexels_download_does_not_send_api_key_to_video_host(monkeypatch, tmp_path):
    import httpx
    from backend.services.studio import processing

    monkeypatch.setenv('PEXELS_API_KEY', 'test-secret')
    client = httpx.Client
    calls = []

    def fake_http(request):
        calls.append((request.url.host, request.headers.get('Authorization')))
        if request.url.host == 'api.pexels.com':
            return httpx.Response(200, json={'videos': [{
                'url': 'https://www.pexels.com/video/test-1/',
                'user': {'name': 'Example creator'},
                'video_files': [{'file_type': 'video/mp4', 'width': 720, 'height': 1280,
                                 'link': 'https://videos.pexels.com/video-files/1/test.mp4'}],
            }]})
        return httpx.Response(200, content=b'media bytes')

    monkeypatch.setattr(processing.httpx, 'Client',
                        lambda **kwargs: client(transport=httpx.MockTransport(fake_http), **kwargs))
    target = tmp_path / 'stock.mp4'
    assert processing.fetch_stock('mountain view', target, portrait=True)['credit'] == 'Example creator'
    assert target.read_bytes() == b'media bytes'
    assert calls == [('api.pexels.com', 'test-secret'), ('videos.pexels.com', None)]
    monkeypatch.delenv('PEXELS_API_KEY')
    assert processing.fetch_stock('mountain view', target, portrait=True)['status'] == 'skipped'



def test_caption_style_uses_only_real_word_timing_for_animation():
    from backend.services.studio.models import GenerationOptions, Scene
    from backend.services.studio.packaging_render import positioned_caption_events

    scene = Scene(id='words', start=2, end=4)
    options = GenerationOptions(caption_style_configured=True, caption_font='anton',
                                caption_mode='word_pop', caption_position=(.4, .6),
                                highlight_color='#37DFFF')
    cue = {'text': 'Real timing', 'start_time': '00:00:02,000', 'end_time': '00:00:04,000'}
    static = positioned_caption_events(scene, [cue], options)
    assert 'Real timing' in static and r'\t(' not in static and r'\c&H' not in static
    cue['word_timing'] = [{'text': 'Real', 'start': 2.2, 'end': 2.6},
                          {'text': 'timing', 'start': 3.0, 'end': 3.4}]
    pop = positioned_caption_events(scene, [cue], options)
    assert r'\pos(432,1152)\fnAnton' in pop and r'\t(0,65,' in pop
    assert '0:00:00.20,0:00:00.60' in pop and '0:00:01.00,0:00:01.40' in pop
    karaoke = positioned_caption_events(scene, [cue], options.model_copy(update={'caption_mode': 'karaoke'}))
    assert '0:00:00.60,0:00:01.00' in karaoke
    assert r'\t(' not in karaoke


def test_stream_srt_only_honours_user_position_without_estimated_word_pop():
    # 2026-11-24 (Clips/Studio plan step 09): the user may place stream captions anywhere in the
    # frame (top/middle/bottom, left/right). The default still sits below a 50/50 split.
    from backend.services.studio.models import GenerationOptions, Scene
    from backend.services.studio.packaging_render import positioned_caption_events

    scene = Scene(id='stream-words', start=2, end=4)
    cue = {'text': 'First reaction', 'start_time': '00:00:02,000', 'end_time': '00:00:04,000'}

    def event(position):
        opts = GenerationOptions(clip_type='stream', caption_mode='word_pop', caption_position=position,
                                 caption_style_configured=True, highlight_color='#32CD32')
        events = positioned_caption_events(scene, [cue], opts).strip().splitlines()
        assert len(events) == 1 and 'First reaction' in events[0]
        assert r'\c&H' not in events[0] and r'\t(' not in events[0]
        return events[0]

    assert r'\an5\pos(540,1459)' in event(None)          # default: below the split
    assert r'\an5\pos(540,384)' in event((.5, .2))        # top, as the user placed it
    assert r'\an4\pos(54,960)' in event((.05, .5))        # left edge: grows inward from the safe margin
    assert r'\an6\pos(1026,1824)' in event((.95, .95))    # bottom-right corner of the safe area


@pytest.mark.real_media_probe
def test_caption_preview_and_export_render_the_same_anchor_and_colors(sample, tmp_path, monkeypatch):
    from backend.services.studio import caption_preview, packaging_html
    from backend.services.studio.models import GenerationOptions, Scene

    source = tmp_path / 'solid.mp4'
    _tool('ffmpeg', '-f', 'lavfi', '-i', 'color=c=0x20242f:s=360x640:r=30:d=3',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source)
    words = [{'text': word, 'start': start, 'end': end}
             for word, start, end in [('THIS', .20, .53), ('IS', .56, .79), ('HOW', .81, 1.14),
                                     ('YOUR', 1.17, 1.54), ('CAPTIONS', 1.58, 2.15), ('LOOK', 2.19, 2.58)]]
    monkeypatch.setattr(packaging_html, 'load_project_word_timing', lambda project_id: [
        {'text': 'THIS IS HOW YOUR CAPTIONS LOOK', 'start': .20, 'end': 2.58, 'words': words}
    ])
    options = GenerationOptions(caption_style_configured=True, caption_font='anton',
                                caption_mode='karaoke', caption_position=(.54, .61), highlight_color='#FF55A6')
    preview = tmp_path / 'preview.mp4'
    preview.write_bytes(caption_preview.render_preview(options))
    draft = Draft(id='proof', title='Caption proof', aspect='portrait', layout='crop', original_audio=False,
                  generation_options=options, scenes=[Scene(id='one', start=0, end=3)],
                  caption_cues=[{'text': 'THIS IS HOW YOUR CAPTIONS LOOK', 'start': .20, 'end': 2.58}])
    render.render_draft('fixture', source, draft, 'caption-proof', lambda _progress: None)
    output = store.directory('fixture') / 'output' / 'studio' / 'caption-proof.mp4'

    def accent_box(path, moment):
        frame = _tool('ffmpeg', '-ss', moment, '-i', path, '-vf', 'scale=360:640',
                      '-frames:v', 1, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')
        points = [(i % 360, i // 360) for i, (r, g, b) in
                  enumerate(zip(frame[::3], frame[1::3], frame[2::3])) if r > 150 and r > g + 50 and b > g + 18]
        if not points:
            return None
        x, y = zip(*points)
        return min(x), min(y), max(x), max(y)

    for moment in (.35, .95, 1.7):
        wanted, actual = accent_box(preview, moment), accent_box(output, moment)
        assert wanted and actual
        assert actual == pytest.approx(wanted, abs=5)
    assert accent_box(preview, .10) is None and accent_box(output, .10) is None
    available = [font for font in caption_preview.font_choices() if font['available']]
    assert any(font['id'] == 'anton' for font in available)
    assert {font['family'] for font in available} >= {'AutoClip Condensed Black', 'AutoClip Wide Black'}
    for font in available:
        style = options.model_copy(update={'caption_mode': 'word_pop', 'caption_font': font['id']})
        name = f"word-pop-{font['id']}"
        other = tmp_path / f"{name}.mp4"
        other.write_bytes(caption_preview.render_preview(style))
        render.render_draft('fixture', source, draft.model_copy(update={'generation_options': style}), name, lambda _: None)
        encoded = output.with_name(f'{name}.mp4')
        for moment in (.28, .34, .45):
            expected, observed = accent_box(other, moment), accent_box(encoded, moment)
            assert expected and observed
            assert observed == pytest.approx(expected, abs=5)
        assert accent_box(other, .10) is None and accent_box(encoded, .10) is None
        if font['id'] != 'anton':
            assert accent_box(other, .45) != accent_box(preview, .45)
