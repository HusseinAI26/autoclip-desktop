"""Plan 1: real Cancel during download, selected parts only, English messages, one render per size."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from backend.core import english
from backend.services.studio import source_selection as sel
from backend.services.studio.models import GenerationOptions, ImportOptions, ManualClip


def _options(clips, count=None, window=None):
    generation = GenerationOptions(manual_clips=[ManualClip(start=s, end=e, title=f'Clip {i}') for i, (s, e) in enumerate(clips, 1)],
                                   clip_count=len(clips) if count is None else count)
    return ImportOptions(platforms=['tiktok'], generation_options=generation, source_window=window)


def test_default_platforms_are_tiktok_and_shorts_and_chinese_platforms_are_hidden():
    from backend.services.platform_strategy import list_platform_strategies
    assert ImportOptions().platforms == ['tiktok', 'youtube_shorts']
    ids = {row['id'] for row in list_platform_strategies()}
    assert {'tiktok', 'youtube_shorts', 'youtube_long'} <= ids
    assert not ids & {'douyin', 'bilibili', 'xiaohongshu'}


def test_manual_only_clips_select_padded_merged_parts():
    options = _options([(100, 130), (131, 150), (3600, 3660)])
    assert sel.wanted_ranges(options) == [(98.0, 152.0), (3598.0, 3662.0)]


def test_automatic_clips_or_whole_window_keep_the_whole_video():
    assert sel.wanted_ranges(_options([(10, 20)], count=5)) is None  # auto clips need the whole video
    assert sel.wanted_ranges(ImportOptions(source_window={'start': 0, 'end': 600}), duration=600) is None
    assert sel.wanted_ranges(ImportOptions(source_window={'start': 60, 'end': 120}), duration=600) == [(60.0, 120.0)]


def test_clip_times_move_onto_the_compact_timeline():
    parts = [{'start': 98.0, 'end': 152.0, 'offset': 0.0, 'duration': 54.0},
             {'start': 3598.0, 'end': 3662.0, 'offset': 54.0, 'duration': 64.0}]
    remapped = sel.remap_options(_options([(100, 130), (3600, 3660)], window={'start': 0, 'end': 4000}), parts)
    clips = remapped.generation_options.manual_clips
    assert [(c.start, c.end) for c in clips] == [(2.0, 32.0), (56.0, 116.0)]
    assert remapped.source_window is None and remapped.generation_options.manual_only


def test_srt_keeps_only_selected_parts(tmp_path):
    srt = tmp_path / 'input.srt'
    srt.write_text('1\n00:00:01,000 --> 00:00:02,000\nskip\n\n2\n00:01:40,000 --> 00:01:42,500\nkeep\n', encoding='utf-8')
    sel.remap_srt_file(srt, [{'start': 98.0, 'end': 152.0, 'offset': 0.0, 'duration': 54.0}])
    text = srt.read_text(encoding='utf-8')
    assert 'skip' not in text and '00:00:02,000 --> 00:00:04,500\nkeep' in text


SAMPLE = Path(__file__).resolve().parents[2] / 'work' / 'full-test' / 'stream-4min.mp4'


@pytest.mark.skipif(not SAMPLE.is_file(), reason='QA stream sample not available')
def test_cut_local_builds_a_compact_source(tmp_path):
    raw = tmp_path / 'raw'
    raw.mkdir()
    video = raw / 'input.mp4'
    shutil.copyfile(SAMPLE, video)
    parts = sel.cut_local(video, [(10.0, 14.0), (120.0, 125.0)])
    assert [p['offset'] for p in parts] == [0.0, pytest.approx(parts[0]['duration'])]
    assert (raw / 'input.mp4').is_file() and not (raw / 'full-source.mp4').exists()
    total = sel._duration(raw / 'input.mp4')
    assert total == pytest.approx(9.0, abs=0.3)
    assert json.loads((raw / 'selection.json').read_text())['parts'] == parts


def test_cancel_raises_from_the_download_hook(monkeypatch):
    from backend.services.studio import jobs
    monkeypatch.setattr(jobs.store, 'change', lambda *a, **k: None)
    hook = jobs.download_progress_hook('p', cancel_check=lambda: True)
    with pytest.raises(jobs.DownloadStopped):
        hook({'status': 'downloading', 'downloaded_bytes': 10, 'total_bytes': 100})


def test_cancelled_download_cleans_partial_files(tmp_path, monkeypatch):
    from backend.services.studio import jobs
    raw = tmp_path / 'raw'
    raw.mkdir()
    (raw / 'input.srt').write_text('keep', encoding='utf-8')
    monkeypatch.setattr(jobs.store, 'directory', lambda pid: tmp_path)
    monkeypatch.setattr(jobs, '_run_cancel_requested', lambda pid, rid: True)

    def fake_download(*args):
        (raw / 'input.f137.mp4.part').write_bytes(b'x' * 10)
        raise jobs.DownloadStopped('stop')
    monkeypatch.setattr(jobs, '_download', fake_download)
    with pytest.raises(jobs.RunCancelled):
        jobs.download('p', 'https://youtu.be/x', None, run_id='r')
    assert sorted(p.name for p in raw.iterdir()) == ['input.srt']


def test_messages_leave_the_backend_in_english():
    assert english.translate('准备素材') == 'Preparing the video'
    assert english.translate('当前任务正在运行，请稍后再试') == 'A task is already running; please try again later'
    payload = english.translate_payload({'analysis': {'message': '正在制作可发布成片', 'title': '保留用户标题'}, 'detail': '无法读取视频信息'})
    assert payload == {'analysis': {'message': 'Making publish-ready videos', 'title': '保留用户标题'}, 'detail': 'Cannot read the video information'}
    table = json.loads((Path(english.__file__).with_name('failure_messages.json')).read_text(encoding='utf-8'))
    assert not [k for k, v in table.items() if english.has_chinese(v)]


def test_identical_platform_renders_share_one_encode(tmp_path, monkeypatch):
    from backend.services.studio import jobs
    out = tmp_path / 'output' / 'studio'
    out.mkdir(parents=True)
    (out / 'first.mp4').write_bytes(b'video')
    state = {'jobs': [{'job_id': 'first', 'status': 'completed', 'render_signature': 'sig', 'result': {'width': 1080, 'height': 1920}}]}
    monkeypatch.setattr(jobs.store, 'read', lambda pid: state)
    monkeypatch.setattr(jobs.store, 'directory', lambda pid: tmp_path)
    result = jobs._reuse_twin_render('p', 'second', 'sig')
    assert result['shared_render_of'] == 'first' and (out / 'second.mp4').read_bytes() == b'video'
    assert jobs._reuse_twin_render('p', 'third', 'other') is None
