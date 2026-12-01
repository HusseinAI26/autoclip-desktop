# AutoClip M14 export verification

- Export settings persist canvas dimensions, frame rate, original audio and delivery quality. Standard retains the established encoder profile. Compact adds a CRF 28 delivery pass. High uses CRF 16 at the scene and delivery stages.
- A queued or active standalone export can be cancelled without stopping the project. Cancellation and final replacement are serialized. An incomplete export stays out of the download endpoint.
- Real MP4 checks covered horizontal and vertical output, 25/60 fps, muted and audible delivery, nonzero source ranges, VFR input, short final segment, corrupt AAC packets and designed outros.
- Rebuilt the designed outro clips from the project assets. The secondary credit uses the bundled DMSans font. Both font licenses accompany the clips.
- Frontend suite: 866 passed. TypeScript, Vite production build, and the Rust release executable built successfully. Backend milestone regression: 115 passed, 4 skipped. All four classic FFmpeg command goldens passed after normalizing test fixture paths on Windows.
- A missing Pexels key now returns an availability error before constructing a network client. A missing HTTPX proxy dependency also returns an availability error. Live providers still require their external credentials and connectivity.
- Stream30: H.264/AAC, 1080x1920, 30 fps, exactly 30.0 seconds. The decoded audio matched the prior review. The decoded video differs. Four legacy caption cues contained zero-duration word timing and used cue-only timing in this sample. The source SHA-256 matched before and after rendering. The owner approved the corrected Stream30 sample with clean camera edges and a fixed matte. The export change is in backend/services/studio/clip_layout.py. All 35 layout, caption timing and delivery regressions passed. The corrected SRT-only check verifies stable captions below the camera when an SRT provides cue timing only. Word animation is verified separately with real word timestamps.
- Evidence for the Windows release, including build and installer limitations, is tracked in M15.

FFmpeg references: https://ffmpeg.org/ffmpeg-codecs.html and https://ffmpeg.org/ffprobe.html
