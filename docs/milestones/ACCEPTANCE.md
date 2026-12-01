# Acceptance ledger M00-M09

## CLOSED

- **M00:** authoritative source and recovery snapshot identified; hash/archive verification passed; limitations documented.
- **M01:** reference journey and 393 visible controls assigned to milestones/contracts; non-scope pages recorded.
- **M02:** composition schema/adapter experiment persisted and reopened a project; short FFmpeg MP4 and preview were compared; incompatible OpenCut package rejected.
- **M03:** responsive shell metrics at 800x600 and 2048x1088; Chromium navigation/settings scenarios; keyboard/reset/storage behavior; pointer drag changes the split, persists it, and stops after lost capture. Three layout tests passed. Native installed-app replay is reserved for M15.
- **M04:** local URL/file/error/persistence checks plus live installed-app YouTube URL resolution; preview displayed title, duration, thumbnail and recommendations, and wizard advanced to step 3 without producing or creating a project.
- **M05:** wizard values survive navigation/reopen; Stream and Parts output generated through local API; source media checksum remained unchanged.
- **M06:** progress/reconnect/result cards and queued-export cancellation verified. Screening and production cancellation are run-ID scoped, idempotent, checkpoint-cooperative, leave active rendering protected, and preserve already saved output states. Full frontend suite 847/847, focused backend suite 141 passed, typecheck/build and all-locale translation check passed. Details: `work/autoclip-editor-m06/AutoClip-M06-Report.md`.
- **M07:** title and caption layers expose visibility and scale/rotation controls; title position and caption XY placement persist with the draft. Preview/export share title artwork transforms and caption render transforms. Draft save/reopen plus rendered title-pixel, caption-anchor and hidden-title checks passed; focused backend regressions 143 passed and frontend typecheck passed. Full installed-app interaction replay remains part of M15.
- **M08:** local timeline/media behavior covered by the M08 follow-up and acceptance evidence. Current reruns: M06/M07/M08 focused backend set 7/7; clip-layout/media set 25/25; no evidence of regression in those scopes.

## M09 — CLOSED (local automated scope)

- The mounted Studio editor was driven through scene selection and reselection, playhead movement,
  export invocation, and switching between source and rendered preview. It retained each scene's
  rectangle and video transform, evaluated title X at 0, 0.4 and 0.8 seconds, and showed 24 fps
  timecodes for the rendered MP4.
- Using the same draft fixture, the actual Studio API saved the draft, rendered the export,
  and returned the MP4. FFprobe confirmed 320 × 240 at 24 fps. Decoded frames matched the
  preview title positions within 8 pixels and showed the correct rectangle color in both scenes.
- Full frontend suite: 861 passed. Focused backend suite: 38 passed. TypeScript and production build passed.
- Canvas changes preserve normalized layer positions. A standard aspect preset clears the
  custom dimensions. The edit clock remains 30 fps and export uses the selected frame rate.
- Browser session could not access the temporary local editor. Selecting native Chrome timed out
  awaiting app approval. The component test uses a DOM harness, and Windows installed-app replay
  remains on M15.

M10 (Media, B-roll, Brand and Sounds) may proceed.
