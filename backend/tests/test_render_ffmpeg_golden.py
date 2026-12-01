"""pkg_templates_v1 off: encoder argv matches c5a72281 except temporary destination names.

Shot, concat, audio and outro argument lists were recorded from that commit.
``concat_script`` is the listing body, not the ffmpeg argv. It uses
``concat_quote`` and therefore has no surrounding quotes on a plain path.
"""
import json
from pathlib import Path

import pytest

from backend.tests.render_ffmpeg_golden import CASES, canonical, capture, case_name, command_diff

FIXTURES = Path(__file__).parent / 'fixtures' / 'render_ffmpeg_c5a72281'


@pytest.mark.parametrize('aspect,outro', CASES, ids=[case_name(aspect, outro) for aspect, outro in CASES])
def test_flag_off_render_ffmpeg_matches_c5a72281(aspect, outro, tmp_path):
    document, result = capture(aspect, outro, root=tmp_path)
    size = (1080, 1920) if aspect == 'portrait' else (1920, 1080)
    assert (result['width'], result['height']) == size
    assert result['outro_applied'] is outro
    assert 'template_render' not in result
    actual = canonical(document)
    expected = canonical(json.loads((FIXTURES / f'{case_name(aspect, outro)}.json').read_text(encoding='utf-8')))
    assert actual == expected, command_diff(expected, actual)
