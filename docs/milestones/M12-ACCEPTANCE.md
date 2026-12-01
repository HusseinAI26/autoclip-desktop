# AutoClip M12 acceptance

- Studio can switch Word Pop and Karaoke, set highlight color, select a resolved local font, and change outline, shadow and background. The existing drag control updates the caption anchor. Stream preview uses the same anchor clamps as export.
- Timed words are accepted for the matching cue range and text. Per-word boundary edits persist through the draft and are used on export. Existing cue editing, splitting and merging clear invalidated word timing. Captions with unavailable timing use a plain fallback with an explicit editor notice.
- Word Pop and Karaoke exported with the existing real speech sample and its verified faster-whisper sidecar. The decoded MP4 showed highlights at 0.58, 3.08 and 6.69 seconds in each mode and retained audio.
- Decoded MP4 tests verify highlighting in mixed Arabic/English text, no fabricated timing on missing-word fallback, and alignment after applying a known silence cut and changed Stream ranges. A decoded mixed Arabic/English Karaoke frame was visually reviewed. The current changes were tested in the editor test harness and FFmpeg, with installed desktop smoke testing pending.
- TypeScript, production frontend build, 16 focused frontend tests, and 31 backend tests passed.
- The browser preview and libass render use the same word clock and grouping rules. Font matching and line breaks may differ depending on locally installed browser fonts. The verified export is authoritative. The browser is not expected to reproduce ASS rasterization pixel for pixel.
