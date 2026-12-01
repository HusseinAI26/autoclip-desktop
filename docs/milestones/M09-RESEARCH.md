# M09 research checkpoint — Properties, keyframes, and scenes

Date: 2026-11-22
State: CLOSED (local automated scope)

## Local inspection
- `Scene` persists timing, crop/framing, speed, freeze, gaps, and now scene-local audio gain/keyframes. Project aspect and display values live on `Draft`; output remains on the existing 30 fps contract.
- `Draft` stores opening-title and caption values as draft-wide fields. There is no generic layer object or graph/interpolation schema.
- Existing title artwork is rendered to a deterministic transparent PNG; FFmpeg composes it as an overlay. Caption styles are emitted through the existing ASS/filter path. Any new animated property must have one canonical value source consumed by preview and export.
- The editor already has dedicated title and caption controls, and M07 added scale/rotation/visibility for those supported layers. This is not a general transform/keyframe system.

## Official research and initial choice
- MDN Web Animations keyframe format documents keyframe offsets and easing. It informs the timeline representation; WAAPI is not selected as the export engine because its browser animation output is not the existing FFmpeg renderer.
- MDN CSS color values document HEX/RGB/HSL CSS color syntax and browser color inputs. Prefer native validated inputs and a shared conversion utility over adding a color-picker package.
- FFmpeg's official filter documentation confirms that rotate angle expressions are evaluated per frame and volume expressions support `eval=frame`; both were checked against local FFmpeg exports. Sources: https://ffmpeg.org/ffmpeg-filters.html#rotate and https://ffmpeg.org/ffmpeg-filters.html#volume .
- Decision: BUILD the missing persisted property model and UI on top of the current Draft/Scene and FFmpeg pipeline; do not add a competing editor/animation dependency without an isolated render proof. No third-party code or dependency has been added.

## Proposed M09 decomposition to verify against current contracts
1. Color input utility and title/caption property controls; validate saved HEX and round-trip RGB/HSL.
2. Transform/opacity properties only for layer types the current renderer can represent; keep unsupported controls out of the UI until render support exists.
3. Versioned keyframe records with bounded local time, property allowlist, finite values, unique ordered offsets, and explicit easing; migration preserves existing drafts.
4. A deterministic evaluator shared by preview and FFmpeg export, proven at start/middle/end on a short MP4.
5. Scene settings and scene switching preserve IDs, layer state, and keyframes; project fps/aspect changes use a documented migration and regression fixture.
6. Numeric/graph editing follows only after the persisted evaluator and export path pass parity tests.

## Gates still open
- Exact project settings persistence/ownership and migration path.
- Supported property list per renderer-backed layer type.
- FFmpeg runtime version and available filters for interpolation/transforms.
- Tests for schema migration, invalid keyframe rejection, scene switching, color conversions, and preview/export parity.

## First implementation slice
- Added the title accent color editor with native picker, HEX/RGB/HSL/HSV text formats, validation that prevents invalid draft writes, and a style-default reset.
- Added bounded `title_y_keyframes` in the Draft schema. Duplicate timestamps are rejected, values and times are range checked, and old drafts load with an empty list.
- Added title X positioning persisted in Draft and applied to the title preview and FFmpeg overlay. The synthetic export test verifies the rendered title center at the configured horizontal ratio.
- Added independent title width/height scaling by resizing visible RGBA pixels around their center while preserving the frame canvas. The same transform is applied to the frosted style mask; a local pixel fixture verified dimensions, anchor, and unchanged canvas.
- Added a graph click-to-add editor, Add at playhead, easing selection (linear, ease-in, ease-out, ease-in-out, step), and removal controls. Preview evaluation uses the same interpolation definitions as the backend FFmpeg expression builder.
- Added render-backed title rotation keyframes, per-scene audio gain keyframes, easing selection, curve-click insertion, and scene-ID-preserving editing. Draft schema version 1 defaults old drafts to the new fields without changing scene IDs.
- The M09 test file last passed **5 tests** covering API save/reopen, title position/rotation in an MP4, scene audio gain in an MP4, and keyframe validation. Direct local checks also passed for width/height scaling and legacy schema defaults. The latest full frontend suite passed **851/851**; typecheck, locale/keyframe tests (15/15), and production build passed.
- A broader selected backend regression was blocked by automatic review after it attempted to contact external Sentry ingestion. No retry was made. This backend coverage is still required before closing M09.
- Added title opacity as a persisted base value plus bounded opacity keyframes. The editor exposes a slider and graph/easing controls; preview uses CSS opacity and export applies alpha with FFmpeg `geq`. A direct FFmpeg smoke compared an opaque early frame with a fully transparent later frame. `geq` expects the time variable as uppercase `T`; the export expression adapts the shared keyframe expression accordingly.
- Corrected the scene audio-gain graph so point positions and click-to-add use the rendered scene clock (speed, frozen frames, and before/after gaps), matching export. Added model validation that rejects title keyframes after the opening title duration and audio keyframes after the rendered scene duration. `py_compile` and a local Pydantic schema smoke passed; the focused frontend keyframe suite passed **3/3**, including a regression for speed, holds, and gaps. API/render pytest coverage for these new validators remains blocked by the previously reported telemetry review.
- After correcting the host Python executable selection to use the task-local venv, the complete frontend suite passed **853/853**; focused keyframe suite passed **4/4** including half-frame rounding parity; TypeScript typecheck and production build also passed. The build retains known chunk-sharing and large-chunk advisories.
- A broader selected backend regression was blocked by automatic review after it attempted to contact external Sentry ingestion. It was not retried, and the last backend render test module result remains 5/5 before the latest static scale, schema-default, and opacity additions.
- M09 remains open: supported video masks/effects, configurable project fps/dimensions/background, broader scene-switch persistence, and backend render/API regression evidence for the latest additions. Scene speed/timing is owned by M08's timeline work; M09 must review that contract for conflicts, not add a second speed control.

## Incremental M09 implementation — 2026-11-22

- Official FFmpeg documentation confirms `blend` supports `multiply`, `screen`, `overlay`, `darken`, and `lighten`, while `maskedmerge` weights the blend by a third per-pixel mask stream. Source: https://ffmpeg.org/ffmpeg-filters.html#blend and https://ffmpeg.org/ffmpeg-filters.html#maskedmerge . Decision: BUILD a bounded title-layer blend selector using those filters, preserving the artwork alpha as the mask; retain the existing `overlay` path as the default normal mode.
- Added the persisted `title_blend_mode` enum and selector. Browser preview uses CSS blend modes; FFmpeg export composes the same selected mode under the title alpha mask. The export regression saves/reopens `screen`, renders the MP4, checks output dimensions, and confirms the rendered frame differs from normal mode.
- Added bounded `title_x_keyframes` with unique times and the same title-duration guard as other title properties. The editor offers playhead keyframes and easing; preview and FFmpeg evaluate the shared keyframe schema. The render regression verifies the title centroid moves horizontally between early and late frames.
- During the first render smoke, FFmpeg rejected an unsupported `shortest` option on `maskedmerge`; after removing it, `alphaextract` failed because the branch was converted to RGB first. The graph now splits the RGBA title before conversion, extracts alpha from its own branch, and passes the actual MP4 render test.
- Verification after these changes: backend `test_m09_title_keyframes.py` 10/10; frontend full suite 858/858; focused keyframe suite 4/4; TypeScript typecheck and Vite production build pass. Build still reports existing large-chunk/dynamic-import advisories.
- M09 remains open for full typography controls; non-title video effects/masks and speed properties; configurable project fps, dimensions, and background; broader scene-switch state preservation; and the remaining editor/export parity review.
- Extended regression verification: combined M09 keyframe, M07 layer, and export-template backend tests pass 27/27; the complete frontend suite passes 858/858, with typecheck and production build passing after the horizontal-keyframe changes.
- Added a persisted font-family selector (`display`, `condensed`, `sans`) for v6 neon, arena, and editorial title artwork. The same backend-generated PNG feeds preview and export; the fixed comic, pixel, and frosted renderers do not show a nonfunctional selector. Locale strings were added in all eight shipped languages. A preview image test checks distinct font output and unchanged canvas dimensions, and the blend-mode MP4 case also exercises saving/reopening/export with the sans family.
- Scope reconciliation: scene speed, freeze, gaps, and timing controls remain under M08. M09's acceptance review checks property preservation across scenes and does not reimplement timeline speed controls.
- Verification after the font-family addition: M09/M07/export-template backend regression passes 29/29; full frontend suite passes 858/858; TypeScript typecheck and production build pass. The build still reports the existing dynamic/static chunk-sharing and large-main-chunk advisories, plus stale Browserslist data; no new build errors were introduced.

## 2026-11-23 — canvas, scene properties and regression evidence

- The project canvas accepts even dimensions from 160 through 3840 pixels, background color
  and 24, 25, 30, 50 or 60 FPS. Scene timing stays on the 30 fps editing clock.
  Changing canvas dimensions preserves normalized layer positions. Selecting a standard
  aspect preset clears a custom resolution.
- Scene video controls apply position, independent width and height scales, rotation, opacity,
  normal or multiply blending, cinematic or inset masks, and negative. Legacy uniform scale
  supplies both axis defaults. The scene rectangle has normalized bounds, fill, and border.
  The rectangle is available in the standard Studio editor.
- Title artwork and its frosted backdrop now move together in the interactive preview.
  Audio automation retains boundary values when scenes are split or shortened. Cutting
  inside a nonlinear segment may reshape its easing within the affected subinterval.
- Focused backend verification passed 37 tests, including decoded MP4 comparisons and the Studio
  API save/reopen path. The browser could not connect to the temporary local editor, so interactive
  parity and scene-switch acceptance are still open.

## Acceptance follow-up

- Source and rendered preview use separate frame clocks for the transport readout. The former keeps
  30 fps edit timecodes and the latter uses the draft export rate.
- `frontend/tests/studio-m09-preview.test.cjs` drives the Studio editor with the shared
  `frontend/tests/fixtures/m09-preview-draft.json` draft. The backend test
  `test_studio_export_matches_editor_preview_fixture` saves it through Studio, runs the export job,
  downloads and probes the MP4, and checks title and rectangle pixels.
- Frontend: 861 tests passed, TypeScript and production build passed. Backend: 38 focused tests passed.
  Browser pixel capture remains part of the installed-app replay on M15.
