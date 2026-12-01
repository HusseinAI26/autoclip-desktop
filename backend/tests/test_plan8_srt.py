"""Plan 8: our own SRT module behaves like the pysrt subset AutoClip used."""
from backend.utils import srt


SAMPLE = '\ufeff1\n00:00:01,500 --> 00:00:03,000\nHello\nworld\n\n2\n00:01:02.25 --> 00:01:04,000\nSecond\n\n\n7\n01:00:00,000 --> 01:00:01,000\n12\n'


def test_parse_times_text_and_indices():
    subs = srt.from_string(SAMPLE)
    assert [s.index for s in subs] == [1, 2, 7]
    assert subs[0].text == 'Hello\nworld' and subs[0].start.ordinal == 1500 and subs[0].end.ordinal == 3000
    assert subs[1].start.ordinal == 62250
    assert subs[2].text == '12' and str(subs[2].start) == '01:00:00,000'
    t = subs[1].start
    assert (t.hours, t.minutes, t.seconds, t.milliseconds) == (0, 1, 2, 250)


def test_shift_save_and_reopen(tmp_path):
    subs = srt.SubRipFile([srt.SubRipItem(1, srt.SubRipTime(seconds=10), srt.SubRipTime(seconds=20), 'x')])
    subs[0].shift(seconds=90)
    path = tmp_path / 'a.srt'
    subs.save(str(path), encoding='utf-8')
    again = srt.open(str(path), encoding='utf-8')
    assert again[0].start.ordinal == 100000 and again[0].end.ordinal == 110000 and again[0].text == 'x'


def test_garbage_gives_no_cues():
    assert srt.from_string('not a subtitle file') == []


def test_lgpl_ffmpeg_rewrites_libx264_and_leaves_gpl_builds_alone():
    from backend.services import video_encoder as v
    cmd = ['ffmpeg', '-i', 'a.mp4', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', 'o.mp4']
    assert v.portable(cmd, {'libx264', 'h264_nvenc'}) == cmd
    lgpl = v.portable(cmd, {'libopenh264', 'h264_mf'})
    assert lgpl == ['ffmpeg', '-i', 'a.mp4', '-c:v', 'libopenh264', '-b:v', '10000000', '-pix_fmt', 'yuv420p', 'o.mp4']
    assert v.portable(cmd, {'h264_mf'})[4] == 'h264_mf'
    assert v.software_fallback({'libx264'}) is None and v.software_fallback(set()) is None


def test_licence_keys_verify_offline_and_cannot_be_forged(tmp_path, monkeypatch):
    import pytest
    from backend.services import licence
    private, public = licence.new_key_pair()
    key = licence.sign(private, {'name': 'Ali', 'plan': 'pro', 'expires': None})
    assert licence.verify(key, public)['name'] == 'Ali'
    other_private, _ = licence.new_key_pair()
    with pytest.raises(ValueError, match='not valid'):
        licence.verify(licence.sign(other_private, {'name': 'Fake'}), public)
    with pytest.raises(ValueError, match='expired'):
        licence.verify(licence.sign(private, {'name': 'Old', 'expires': 10}), public, now=100)
    with pytest.raises(ValueError, match='not an AutoClip'):
        licence.verify('hello', public)
    # A build with the seller's public key: activation is stored and reported.
    monkeypatch.setenv('AUTOCLIP_DATA_DIR', str(tmp_path))
    key_file = tmp_path / 'pub.txt'
    key_file.write_text(public)
    monkeypatch.setattr(licence, 'PUBLIC_KEY_FILE', key_file)
    assert licence.status()['active'] is False and licence.enforced() is True
    assert licence.activate(key)['active'] is True and licence.enforced() is False
    assert licence.deactivate()['active'] is False


def test_developer_build_has_no_licence_set_up(monkeypatch, tmp_path):
    from backend.services import licence
    monkeypatch.setattr(licence, 'PUBLIC_KEY_FILE', tmp_path / 'missing.txt')
    assert licence.status() == {'configured': False, 'active': False, 'message': 'Developer build: licence activation is not set up.'}
    assert licence.enforced() is False
