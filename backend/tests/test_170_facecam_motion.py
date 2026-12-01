"""1.7.0 item 1: frameless corner cameras are found from the calm-room / busy-gameplay step."""
import numpy as np

from backend.services.studio import facecam_detect as fd


def _frameless(box=(0, 0, 173, 130), size=(360, 640), seed=5, count=16, curtain=60):
    """Busy gameplay everywhere, a calm room in the corner box with a curtain line inside it."""
    rng = np.random.default_rng(seed)
    H, W = size
    left, top, right, bottom = box
    room = np.full((bottom - top, right - left), 120, np.uint8)
    room[:, curtain:curtain + 3] = 40  # a fixed line inside the room (the trap of the border method)
    frames = []
    for _ in range(count):
        frame = rng.integers(0, 255, size, dtype=np.uint8)  # gameplay changes every sample
        frame[top:bottom, left:right] = room + rng.integers(0, 4, room.shape, dtype=np.uint8)
        frames.append(frame)
    return frames


def test_motion_box_finds_a_frameless_top_left_camera():
    frames = _frameless()
    gx, gy, spread = fd.persistence(frames)
    face = (75, 35, 40, 50)
    found = fd.box_from_motion(spread, face)
    assert found is not None
    box, sides = found
    assert all(abs(a - b) <= 3 for a, b in zip(box, (0, 0, 173, 130))), box
    assert set(sides) == {'right', 'bottom'}  # left/top snapped to the frame edge


def test_choose_box_prefers_the_motion_step_over_a_line_inside_the_room():
    frames = _frameless()
    gx, gy, spread = fd.persistence(frames)
    box, method = fd.choose_box(gx, gy, spread, (75, 35, 40, 50))
    assert method in ('motion_step', 'edges_motion')
    assert box[0] <= 3 and box[1] <= 3 and abs(box[2] - 173) <= 3 and abs(box[3] - 130) <= 3


def test_motion_box_needs_the_face_inside_and_busy_surroundings():
    calm = [np.full((360, 640), 100, np.uint8) for _ in range(8)]
    _, _, spread = fd.persistence(calm)
    found = fd.box_from_motion(spread, (300, 150, 30, 40))
    # No motion anywhere: no side is found, and a box far from every edge cannot snap -> the guess
    # stays a face-sized box (never the whole frame, never empty of the face).
    if found is not None:
        (left, top, right, bottom), sides = found
        assert sides == {}
        assert left <= 300 and right >= 330 and (right - left) * (bottom - top) <= 640 * 360 * .5


def test_motion_fit_scores_calm_inside_busy_outside():
    _, _, spread = fd.persistence(_frameless())
    assert fd.motion_fit(spread, (0, 0, 173, 130)) > fd.GAP
    assert fd.motion_fit(spread, (0, 0, 60, 130)) < fd.motion_fit(spread, (0, 0, 173, 130))
