"""Plan 5: delivered loudness, optional voice clean-up, hardware encode at every export quality."""
import shutil
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

from backend.services import video_encoder
from backend.services.studio import audio, audio_cleanup, render
from backend.services.studio.models import Draft, Scene
from backend.tests.test_studio import root, source  # noqa: F401


def _ffmpeg():
    if not shutil.which('ffmpeg'):
        pytest.skip('ffmpeg unavailable')
    return 'ffmpeg'


def _levels(path):
    from backend.services.studio.qa.loudness import parse_summary
    proc = subprocess.run([_ffmpeg(), '-hide_banner', '-nostats', '-i', str(path), '-map', '0:a:0',
                           '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True, check=True)
    return parse_summary(proc.stderr)


def _clip(path, gain_db, seconds=8):
    # Gated pink noise (speech-like) with a picture, then AAC like a finished clip.
    subprocess.run([_ffmpeg(), '-v', 'error', '-f', 'lavfi', '-i', f'color=c=gray:s=320x568:r=30:d={seconds}',
                    '-f', 'lavfi', '-i', f'anoisesrc=color=pink:duration={seconds}:sample_rate=48000:seed=3',
                    '-af', f"volume='if(lt(mod(t,0.5),0.3),1,0.05)':eval=frame,volume={gain_db}dB,aformat=channel_layouts=stereo",
                    '-shortest', '-c:v', 'libx264', '-c:a', 'aac', '-b:a', '160k', '-y', str(path)], check=True)


@pytest.mark.parametrize('gain', [12, -14])
def test_finalize_brings_hot_and_quiet_files_to_minus_14_under_minus_1(tmp_path, gain):
    clip = tmp_path / 'clip.mp4'
    _clip(clip, gain)
    report = audio.finalize_loudness(clip, subprocess.run, 120)
    lufs, peak = _levels(clip)
    assert report['measured'] and report['corrected'] >= 1 and report['on_target'], report
    assert abs(lufs + 14) <= .5, lufs
    assert peak <= -1.0, peak


def test_finalize_leaves_a_good_file_alone(tmp_path):
    clip = tmp_path / 'clip.mp4'
    _clip(clip, 12)
    audio.finalize_loudness(clip, subprocess.run, 120)
    before = clip.stat().st_mtime_ns
    report = audio.finalize_loudness(clip, subprocess.run, 120)
    assert report['corrected'] == 0 and report['on_target']
    assert clip.stat().st_mtime_ns == before


def test_finalize_ignores_a_silent_or_audio_less_file(tmp_path):
    clip = tmp_path / 'clip.mp4'
    subprocess.run([_ffmpeg(), '-v', 'error', '-f', 'lavfi', '-i', 'color=c=gray:s=320x568:r=30:d=1',
                    '-c:v', 'libx264', '-y', str(clip)], check=True)
    assert audio.finalize_loudness(clip, subprocess.run, 60) == {'measured': False, 'corrected': 0}


def test_correction_filter_limits_only_when_gain_would_clip():
    quiet = {'input_i': -20.0, 'input_tp': -12.0}
    assert 'alimiter' not in audio.correction_filter(quiet)
    assert 'volume=6.00dB' in audio.correction_filter(quiet)
    hot = {'input_i': -16.0, 'input_tp': 0.5}
    assert 'aresample=192000,alimiter' in audio.correction_filter(hot)


def test_loudnorm_prefilter_runs_in_both_passes():
    measured = {'input_i': -20, 'input_tp': -5, 'input_lra': 4, 'input_thresh': -30, 'target_offset': 0}
    chain = audio.loudnorm_filter(measured, 'afftdn=nr=12')
    assert chain.index('afftdn') < chain.index('loudnorm')
    assert audio.loudnorm_filter(None, 'afftdn=nr=12').endswith('afftdn=nr=12')
    seen = {}

    def run(cmd, **_):
        seen['af'] = cmd[cmd.index('-af') + 1]
        return SimpleNamespace(returncode=1, stderr='')
    audio.measure_loudnorm(['-i', 'x.wav'], run, 5, 'afftdn=nr=12')
    assert seen['af'].index('afftdn') < seen['af'].index('loudnorm')


def test_cleanup_falls_back_to_built_in_filters_with_a_clear_message():
    plan = audio_cleanup.plan('strong', 'lower', deep_filter=None, demucs=None)
    assert plan.active and audio_cleanup.STRONG_DENOISE in plan.filters and audio_cleanup.VOICE_FOCUS in plan.filters
    assert any('DeepFilterNet3 is not installed' in warning for warning in plan.warnings)
    assert any('Demucs is not installed' in warning for warning in plan.warnings)
    assert plan.report() == {'denoise': 'strong', 'music': 'lower', 'noise_engine': 'built-in', 'music_engine': 'built-in'}
    light = audio_cleanup.plan('light', 'keep', deep_filter=None, demucs=None)
    assert light.filters == [audio_cleanup.LIGHT_DENOISE] and not light.warnings
    assert not audio_cleanup.plan('off', 'keep').active


def test_cleanup_uses_models_when_present_and_survives_their_failure(tmp_path):
    wav = tmp_path / 'joined-audio.wav'
    subprocess.run([_ffmpeg(), '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=300:d=1:sample_rate=48000',
                    '-ac', '2', '-y', str(wav)], check=True)
    fake = tmp_path / 'deep-filter'
    plan = audio_cleanup.plan('strong', 'keep', deep_filter=fake, demucs=None)
    assert plan.filters == [] and plan.deep_filter == fake

    def deep_filter_ok(cmd, **_):
        if cmd[0] == str(fake):
            out = Path(cmd[cmd.index('-o') + 1]) / wav.name
            shutil.copy(wav, out)
            return SimpleNamespace(returncode=0, stderr='')
        return subprocess.run(cmd, **_)
    cleaned = audio_cleanup.apply_models(plan, wav, tmp_path, deep_filter_ok, 30)
    assert cleaned.parent.name == 'deepfilter' and plan.report()['noise_engine'] == 'deepfilternet3'

    broken = audio_cleanup.plan('strong', 'lower', deep_filter=fake, demucs=Path(sys.executable))
    result = audio_cleanup.apply_models(broken, wav, tmp_path, lambda cmd, **_: SimpleNamespace(returncode=1, stderr='boom'), 30)
    assert result == wav
    assert audio_cleanup.STRONG_DENOISE in broken.filters and audio_cleanup.VOICE_FOCUS in broken.filters
    assert any('could not run' in warning for warning in broken.warnings)


def test_cleanup_settings_round_trip_and_status_names_the_blocker(root):
    assert audio_cleanup.load_settings() == {'denoise': 'off', 'music': 'keep'}
    status = audio_cleanup.save_settings('light', 'lower')
    assert status['denoise'] == 'light' and status['music'] == 'lower'
    assert 'deep-filter' in status['deepfilternet']['how_to'] and 'demucs-runtime' in status['demucs']['how_to']
    with pytest.raises(ValueError):
        audio_cleanup.save_settings('max', 'keep')
    draft = SimpleNamespace(audio_denoise='default', game_music='keep')
    resolved = audio_cleanup.resolve(draft)
    assert resolved.denoise == 'light' and resolved.music == 'keep'


def test_quality_args_use_the_hardware_encoder_for_every_quality():
    high = video_encoder.quality_args(1080, 1920, 'high', 'h264_nvenc')
    assert high[:2] == ['-c:v', 'h264_nvenc'] and high[high.index('-cq') + 1] == '17'
    standard = video_encoder.quality_args(1080, 1920, 'standard', 'h264_nvenc')
    assert int(high[high.index('-b:v') + 1]) > int(standard[standard.index('-b:v') + 1])
    assert video_encoder.quality_args(1080, 1920, 'high', 'libx264')[video_encoder.quality_args(1080, 1920, 'high', 'libx264').index('-crf') + 1] == '16'
    assert video_encoder.quality_args(1080, 1920, 'compact', 'libx264')[-3] == '28'


def test_encode_with_fallback_retries_software_and_raises_when_both_fail(monkeypatch):
    calls = []
    monkeypatch.setattr(video_encoder, 'encoder', lambda: 'h264_nvenc')
    monkeypatch.setattr(video_encoder, 'mark_broken', lambda name: calls.append(('broken', name)))

    def run(cmd, **_):
        calls.append(cmd[cmd.index('-c:v') + 1])
        return SimpleNamespace(returncode=0 if cmd[cmd.index('-c:v') + 1] == 'libx264' else 1, args=cmd, stderr='')
    monkeypatch.setattr(render.project_cancellation, 'run', run)
    render._encode_with_fallback(['ffmpeg', '-i', 'in.mp4'], ['-y', 'out.mp4'], 1080, 1920, 'high', 30)
    assert calls == ['h264_nvenc', 'libx264', ('broken', 'h264_nvenc')]
    monkeypatch.setattr(render.project_cancellation, 'run', lambda cmd, **_: SimpleNamespace(returncode=1, args=cmd, stderr='x'))
    with pytest.raises(subprocess.CalledProcessError):
        render._encode_with_fallback(['ffmpeg'], ['-y', 'o.mp4'], 320, 568, 'standard', 30)


def test_studio_render_reports_loudness_and_cleanup(root, source):
    draft = Draft(id='p5', title='Plan 5', scenes=[Scene(id='a', start=.2, end=2.6)], subtitles=False,
                  audio_denoise='light', game_music='lower', export_quality='high')
    result = render.render_draft('p1', source, draft, 'p5-job', lambda _: None)
    out = root / 'output' / 'studio' / 'p5-job.mp4'
    assert out.is_file()
    assert result['audio_cleanup']['noise_engine'] == 'built-in' and result['audio_cleanup']['music'] == 'lower'
    assert result['loudness']['measured'] and result['loudness']['true_peak_dbtp'] <= -1.0
    lufs, peak = _levels(out)
    assert peak <= -1.0, peak
    assert abs(lufs + 14) <= 1.0, lufs


def test_finalize_measures_with_ebur128_like_the_platforms(tmp_path):
    clip = tmp_path / 'clip.mp4'
    _clip(clip, -14)
    measured = audio.measure_file(clip, subprocess.run, 60)
    lufs, peak = _levels(clip)
    assert abs(measured['input_i'] - lufs) < .05 and abs(measured['input_tp'] - peak) < .05
