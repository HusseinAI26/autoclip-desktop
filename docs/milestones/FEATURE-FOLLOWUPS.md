# Feature follow-ups to the milestone plan

Updated: 2026-11-22

## M05-FU-01 — Import a reviewed clip list

**State:** CLOSED for implementation and timestamp/copy export parity.

- Added file upload and paste input in Step 5. Accepted text-oriented formats: MD/Markdown, TXT, CSV, TSV, JSON, JSONL, YAML, HTML and RTF (2 MB maximum).
- Parser maps title, start/end or timeframe, and description; supports English and Arabic field labels; flags missing, invalid, or duplicate ranges for review. Checked rows are green and editable. Backend schema accepts up to 100 clips.
- Verified the user-provided `ishowspeed_gta_6_viral_clips_list.md`: all 12 entries parse with nonempty titles/descriptions and valid start/end times.
- Verified the wizard forwards edited title/description/times and only checked rows. Fixed manual export variants to preserve long user titles without silent platform-limit truncation; descriptions and exact scene times are preserved.
- Fixed the configured title-processing path so manual/imported titles remain exactly as supplied instead of being rewritten from transcript text. Runtime smoke checks confirmed exact manual-title preservation and that automatic candidates still follow their existing title-generation path.
- Rendered all 12 requested ranges through AutoClip's backend `render_draft` pipeline against a synthetic timestamp source spanning the list. `ffprobe` confirmed every output duration matches its requested end-minus-start exactly; each title and description matched the export variant. Evidence: `work/export-verification/export-proof.json` and the 12 MP4s beside it.
- Frontend full suite: 858/858 passed. Targeted generation-source/parser tests: 10/10 passed. TypeScript typecheck and Vite production build passed. Python compile and backend exact-metadata/title-path smoke checks passed. Added an automated backend regression test; the pytest suite was not run because the existing selected suite previously triggered external Sentry telemetry review.
- **Scope note:** the synthetic source validates exact timestamps, renderer output durations, and title/description propagation. It does not validate the visual/audio content of the original GTA 6 stream, which was not present in the workspace. Desktop installation remains part of M15.

## Sequence after this follow-up

M09 remains the active milestone under `STATUS.md`. Per the master plan's transition rule, M10 cannot start until M09 is CLOSED. Continue M09's remaining properties/keyframes/scenes gates in order.
