# Live Preview to ffmpeg Export Parity (Floating Webcam Commentary Effect)

Context: a React preview inside a Tauri (WebView2/Chromium on Windows) editor has to match an ffmpeg-rendered export frame for frame. The effect has four parts: a face intro, a floating cam with a pulsing blue border whose scale follows loudness sampled every 0.1 s, focus zooms with a red arrow, and short white or red flashes. Research date: 2026-12-01.

## 1. One shared declarative "effect plan" for both renderers; how existing tools get preview == render

### Takeaway
Tools that reliably reach preview == render use **one time-to-state function** (deterministic and seekable, with time derived from the frame index) and drive both preview and export from it. Remotion and Hyperframes run the same JS/DOM code in both paths. AutoClip has two different renderers (CSS and ffmpeg), so the equivalent is a single JSON plan plus one pure `evaluate(plan, t)` that is ported or code-generated into two outputs: an ffmpeg filtergraph or sendcmd script, and the CSS transforms.

### Cited Findings
- The Remotion Player takes the React component directly. The docs call it a preview: "To export it, pass the composition to a rendering API". A "Code sharing" guide covers sharing code between the Player, the Studio and rendering. The docs do not claim frame-identical preview. — [Remotion Player API](https://www.remotion.dev/docs/player/player); [Remotion Player overview](https://www.remotion.dev/docs/player)
- Remotion uses different video paths for preview and render. During render, `<OffthreadVideo>` "extracts the exact frame from the video" with FFmpeg outside the browser and shows it in an `<Img>`. In the Studio and Player it uses a `<video>` element and only re-seeks when the drift exceeds `acceptableTimeShiftInSeconds`, which defaults to 0.45 s. — [Remotion OffthreadVideo](https://www.remotion.dev/docs/offthreadvideo)
- In the Remotion Player, `timeupdate` is throttled to about every 250 ms and skips frames. `frameupdate` fires on every frame during playback and seeking. `seekTo()` and `getCurrentFrame()` are frame-based, and seconds = frame / fps. — [Remotion Player API](https://www.remotion.dev/docs/player/player)
- Remotion's recommended way to sync UI to the Player is a `useSyncExternalStore` hook that subscribes to `frameupdate`, kept in a sibling component so the parent does not re-render on every frame. — [Remotion current time](https://www.remotion.dev/docs/player/current-time)
- Hyperframes (HeyGen) states the determinism contract explicitly. "the same hyperframe.runtime drives both preview and render". `seekFrame(frame)` must be idempotent and work in any order. `Date.now()`, `requestAnimationFrame`, system timers and unseeded `Math.random()` are banned inside frame logic. Time is `floor(frame)/fps`. GSAP timelines are paused and seeked, never played. Render is seek-driven and captured with Chrome `HeadlessExperimental.beginFrame`. Preview is real-time and may stutter. Across machines, renders can differ by about a pixel because of fonts and Chrome versions, so they pin these with Docker. — [Hyperframes determinism](https://hyperframes.heygen.com/concepts/determinism)
- Revideo, a fork of Motion Canvas, provides a React Player for browser preview, and the same project drives the final render (headless Chromium + ffmpeg). The README advertises frame-accurate media sync. — [Revideo README](https://raw.githubusercontent.com/midrender/revideo/main/README.md); [Revideo vs Remotion 2026 (blog)](https://autoae.online/blog/revideo-vs-remotion-2026)
- Motion Canvas exports through a separate FFmpeg exporter. Its docs do not state a parity guarantee. — [Motion Canvas rendering](https://motioncanvas.io/docs/rendering); [Motion Canvas video exporter](https://motioncanvas.io/docs/rendering/video)
- editly uses a declarative JSON/JSON5 "edit spec" (clips → ordered layers, with canvas, Fabric.js and GL custom layers) and encodes with ffmpeg. Its only preview is `--fast` mode, which lowers resolution and fps, so it has no separate live-preview renderer. — [editly README](https://raw.githubusercontent.com/mifi/editly/master/README.md)
- Diffusion Studio core is a client-side engine (WebGPU/WebGL rendering, WebCodecs export). Preview and export run in the same browser engine. — [@diffusionstudio/core on npm](https://npmjs.com/package/%40diffusionstudio%2Fcore)
- A write-up from a browser editor (Timeline Studio) says interactive preview and offline export often follow different execution paths. Its fix is to render each export frame by converting the frame index to an exact timeline timestamp. — [DEV: local-first AI video editor](https://dev.to/martindelophy/how-i-built-a-local-first-ai-video-editor-with-webcodecs-webgpu-and-wasm-4lkn)
- A general pattern write-up recommends exposing the draw functions and sharing them between the live preview and the export. — [DEV: reuse Canvas 2D pipeline for preview](https://dev.to/nareshipme/how-to-reuse-your-canvas-2d-rendering-pipeline-for-live-video-preview-no-duplicate-code-65p)

### Inferences
- Recommended architecture for AutoClip:
  1. **The plan is data**: `{fps, outW, outH, segments:[{type:'intro'|'cam'|'zoom'|'flash', t0, t1, params}], loudness:{dt:0.1, values:[...]}}`. All geometry is in **output pixel space**, the same coordinates ffmpeg overlay uses, top-left origin. CSS converts with one `previewScale = previewWidth/outW`.
  2. **One pure `evaluate(plan, t) → {cam:{x,y,w,h,border,opacity}, zoom:{x,y,s}, arrow:{...}, flash:{color,alpha}}`**, written in TypeScript and either (a) also run in the Rust/Python backend through a port verified by shared golden-value tests, or (b) run once on the backend to **bake per-frame keyframes** (one row per output frame, `n = round(t*fps)`). The preview then just looks up rows from the same table. Option (b) is the most robust: the backend emits the table, generates sendcmd/expressions from it, and the frontend reads the identical table, so no easing math has to exist twice.
  3. **Quantize time to frames in both renderers.** Preview uses `n = floor(mediaTime*fps + 1e-6)` and `t = n/fps` before evaluating. This matches what ffmpeg sees per frame (`t` = that frame's PTS, after an `fps=` filter normalizes it).
- Loudness pulse: run sample-and-hold or linear interpolation over the 0.1 s loudness samples **in the plan evaluator, not in two places**. Pick one, document it, and test it.
- For the 2 to 3 effect types here, generating ffmpeg **per-frame expressions** (`overlay x/y` with `eval=frame`; enable windows) from the baked table is simpler than sendcmd. Use sendcmd only for discrete parameter changes.

### Gaps
- I found no primary documentation from Shotstack or Etro on preview/render parity, and searches returned nothing relevant for either.
- I found no primary source confirming whether Revideo's player and renderer share an identical code path beyond what the README says.

## 2. Syncing overlays to `<video>` time precisely (rVFC, rAF, timeupdate, seeking, WebView2)

### Takeaway
Drive overlay state from `requestVideoFrameCallback` `metadata.mediaTime`, which is the PTS of the frame actually presented, quantized to the frame index. Fall back to rAF + `currentTime` only when no frames are flowing (paused, or right after a seek). Never use `timeupdate` for visuals. WebView2 is Chromium (Edge) based, so rVFC is available (Edge 83+).

### Cited Findings
- rVFC fires when a new frame is sent to the compositor. The rate is min(video fps, display rate), so 25 fps on 60 Hz gives about 25 Hz. The callback must be re-registered each time. Metadata includes `mediaTime` (PTS in seconds, same timeline as `currentTime`), `presentedFrames`, `expectedDisplayTime`, `presentationTime`, `processingDuration`, `width` and `height`. — [MDN requestVideoFrameCallback](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback)
- Caveats: there is no strict sync guarantee. The callback can run one v-sync late and executes on the main thread while compositing happens elsewhere. Compare `now` and `expectedDisplayTime` to detect lateness. — [MDN rVFC](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback)
- In Chromium, `video.currentTime` is driven by the audio clock, while `mediaTime` comes straight from the frame timestamp, so use `mediaTime` for exact frame identification. DOM changes made in the callback may appear 2 v-syncs after the frame, so the page can look one frame ahead of the video. The `<video>` element does not guarantee frame-accurate seeking; WebCodecs is the recommended path for frame-exact work. Support: Chrome/Edge 83, Firefox 132, Safari 15.4. Feature-detect with `'requestVideoFrameCallback' in HTMLVideoElement.prototype`. — [web.dev rVFC](https://web.dev/articles/requestvideoframecallback-rvfc)
- Support table: Chrome 83+, Edge 83+, Firefox 132+, Safari 15.4+. — [caniuse rVFC](https://caniuse.com/mdn-api_htmlvideoelement_requestvideoframecallback)
- `timeupdate` is roughly 4 Hz (about 250 ms) and skips frames, which makes it unusable for frame-synced overlays. — [Remotion Player API](https://www.remotion.dev/docs/player/player)

### Inferences
- Implementation sketch for the React preview:
  - Keep overlay state **outside React render**. In the rVFC callback, compute `n = Math.floor(meta.mediaTime*fps + 1e-3)`, look up `state = table[n]`, and write `el.style.transform`/`opacity` directly through refs. Re-render React only on plan edits. This follows the same idea as Remotion's advice to isolate per-frame subscribers.
  - On `seeked`, and while paused, run one `evaluate(currentTime)`, because rVFC also fires once for the new presented frame after a seek.
  - For a frame-exact "parity mode" (QA or scrubbing), pause and seek to `(n+0.5)/fps`, mid-frame to avoid boundary ambiguity, then wait for rVFC before snapshotting.
  - Accept up to 1 frame of visual lag during playback, which is inherent according to web.dev. Parity is judged on **paused or seeked frames**, not live playback.
- WebView2 on Windows 11 is evergreen Edge Chromium, so rVFC is present. Keep a feature-detect fallback anyway.

### Gaps
- I found no WebView2-specific documentation or bug reports about rVFC behavior in a Tauri webview. Support is inferred from Edge/Chromium support.

## 3. Pitfalls: coordinates, transform-origin, scaling/rounding, easing, sendcmd timing, t vs pts

### Takeaway
Most mismatches come from four things. CSS scales around the element center, while ffmpeg places the scaled overlay by its top-left. ffmpeg works in integer pixels, with even-size constraints from chroma subsampling. ffmpeg's sendcmd intervals are half-open `[START,END)` and evaluated on frame timestamps. Changing frame size every frame (pulsing scale via `scale eval=frame` feeding `overlay`) is only partly supported in ffmpeg.

### Cited Findings
- CSS `transform-origin` defaults to `50% 50% 0` (center). The origin is implemented as translate(origin) · transform · translate(-origin), with the transform list read right to left. — [MDN transform-origin](https://developer.mozilla.org/en-US/docs/Web/CSS/transform-origin)
- ffmpeg `overlay`: `x`/`y` are top-left expressions over `W/H` (main), `w/h` (overlay), `t` and `n`. `eval=frame` is the default. With `eval=init`, `t` and `n` are NAN. Only the `x` and `y` commands are supported at runtime, and an invalid expression keeps the old value. The default output `format` is `yuv420`. — [ffmpeg overlay (7.1 docs mirror)](https://ayosec.github.io/ffmpeg-filters-docs/7.1/Filters/Video/overlay.html)
- ffmpeg `scale`: `eval` defaults to **`init`**. `t` and `n` are only available with `eval=frame`. The `width`/`height` commands are supported. `-n` keeps the aspect ratio and makes the dimension divisible by n. `force_divisible_by` together with `force_original_aspect_ratio` "may slightly modify" the aspect ratio. The docs' examples use `trunc(...)*2` to keep sizes even ("required by some codecs") and `hsub`/`vsub`. — [ffmpeg scale (7.1 docs mirror)](https://ayosec.github.io/ffmpeg-filters-docs/7.1/Filters/Video/scale.html)
- Per-frame size changes: maintainers say changing width and height mid-stream is unsupported in general, "in particular with overlay". The warning is "Changing frame properties on the fly is not supported by all filters". It sometimes works, for example scale directly followed by overlay. A 2016 patch made overlay re-evaluate expressions when its input frame size changes. — [trac #9454](https://trac.ffmpeg.org/ticket/9454); [ffmpeg-devel 2016 overlay patch](https://lists.ffmpeg.org/pipermail/ffmpeg-devel/2016-January/187469.html); [ffmpeg-devel thread](https://lists.ffmpeg.org/pipermail/ffmpeg-devel/2016-January/187491.html); [scale dynamic output patch 2019](https://ffmpeg.org/pipermail/ffmpeg-devel/2019-November/252854.html)
- sendcmd: `START[-END] COMMANDS;`, END defaults to max time, and the interval is **[START, END)**, matched against the frame time T. `[enter]` (the default) fires when T moves into the interval and `[leave]` when it moves out. `[expr]` evaluates ARG with the variables `PTS, N, T, TS, TE, TI=(T-TS)/(TE-TS), W, H`. — [ffmpeg sendcmd (7.1 docs mirror)](https://ayosec.github.io/ffmpeg-filters-docs/7.1/Filters/Multimedia/sendcmd.html); flag constants in source: [f_sendcmd.c 7.1](https://ffmpeg.org/doxygen/7.1/f__sendcmd_8c_source.html)
- Timeline `enable` expressions are evaluated per frame. `t` is the "timestamp expressed in seconds, NAN if the input timestamp is unknown", and `n` is the frame number. Options marked `T` in `ffmpeg -h filter=X` accept runtime commands. — [ffmpeg-filters (official)](https://ffmpeg.org/ffmpeg-filters.html)

### Inferences
- **Origin conversion.** Store the cam as center `(cx, cy)` plus base size `(bw, bh)` and scale `s`. Then:
  - ffmpeg: `w = 2*round(bw*s/2)`, `h = 2*round(bh*s/2)`, `x = round(cx - w/2)`, `y = round(cy - h/2)`.
  - CSS: give the element the same **already rounded** `w`/`h`/`x`/`y` (in output pixels × previewScale) with `transform-origin: 0 0`, or apply the same rounded size and position instead of `scale()`.
  - This removes the half-pixel jitter that comes from ffmpeg's even-size rounding while CSS stays subpixel.
- **Avoid per-frame resizing in ffmpeg.** For the pulsing cam, scale once to the max size (or use a fixed set of sizes) and animate with `overlay` `x`/`y` expressions. Alternatively, render the pulsing cam+border composite as an RGBA stream (for example with `geq`, `zoompan`, or pre-rendered PNG frames from the shared plan) at a constant canvas size with the content scaled inside it. A constant-size overlay input avoids the trac #9454 class of bugs.
- **Easing equivalence.** Do not rely on CSS `transition`/`animation` timing functions or on ffmpeg easing written by hand separately. Compute eased values in the shared evaluator, or bake them per frame. If you write ffmpeg expressions, port the exact formula (for example `easeInOutCubic`) and unit-test both implementations against a table of `t → value`.
- **Frame time.** Put `fps=FPS` (and `setpts=PTS-STARTPTS` after trims) before the effect filters so `t = n/fps` exactly. The preview quantizes `mediaTime` the same way. sendcmd `[START,END)` means a flash from 3.0 to 3.1 at 30 fps covers frames 90, 91 and 92 (t=3.0, 3.033, 3.067), and frame 93 (t=3.1) is excluded. The preview must use `t >= t0 && t < t1` too.
- **Flashes.** Implement them as a `color` source + overlay or `drawbox` with `enable='between(t,t0,t1)'`. Note that `between` is inclusive at both ends, unlike sendcmd's half-open interval, so pick one convention and use `gte(t,t0)*lt(t,t1)` to match the preview's `[t0,t1)`.
- **Color and alpha.** The overlay output defaults to yuv420. Saturated red and blue borders and thin arrow strokes will show chroma smearing in the export but not in CSS. Expect lower SSIM on thin red/blue edges, and consider `format=yuv444` or `gbrp` for intermediate steps if parity matters more than speed.
- **Rounding of overlay x/y.** The docs do not say how fractional x/y are handled (truncation versus rounding). Pass integers explicitly from the plan.

### Gaps
- Overlay x/y fractional handling (truncation versus rounding) is not documented in the pages consulted. Check `vf_overlay.c` source or test empirically.
- I found no authoritative CSS-versus-ffmpeg resampling comparison (bilinear in the browser versus bicubic/swscale defaults). Expect small edge differences. The scale docs do not state the default flags and point to the ffmpeg-scaler manual.

## 4. Verifying parity automatically

### Takeaway
Compare **paused, seeked preview frames** captured in the webview against `ffmpeg`-extracted frames at the same frame index. Measure SSIM (ffmpeg `ssim` filter) and, more usefully, **geometry asserts**: detect the blue border or red arrow bounding box with color thresholding and compare centers and sizes within ±1 to 2 px. Also unit-test that `evaluate(plan,t)` and the generated filtergraph values agree numerically before involving pixels.

### Cited Findings
- The ffmpeg `ssim` filter compares two inputs frame by frame. Both need the same resolution and pixel format and the same number of frames. `stats_file` writes per-frame `n`, `Y/U/V` (or `R/G/B`), `All` and `dB`. Example: `ffmpeg -i main -i ref -lavfi "ssim;[0:v][1:v]psnr" -f null -`. — [ffmpeg ssim (7.1 docs mirror)](https://ayosec.github.io/ffmpeg-filters-docs/7.1/Filters/Video/ssim.html)
- Rendering engines that guarantee determinism capture frames by seeking, not by playing, and expect small cross-machine pixel differences, about 1 px from fonts or Chrome. — [Hyperframes determinism](https://hyperframes.heygen.com/concepts/determinism)
- Drawing the current video frame to a canvas inside rVFC (`ctx.drawImage(video, …)`) is the documented way to grab presented frames. — [MDN rVFC](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback)
- The `<video>` element does not guarantee frame-accurate seeking. — [web.dev rVFC](https://web.dev/articles/requestvideoframecallback-rvfc)

### Inferences
- Three-layer test pyramid:
  1. **Numeric (fast, CI).** Use golden tables: for N sample times, check `evaluate()` in TS == the backend port, or the baked table == the values parsed back from the generated sendcmd/expressions. Tolerance is 0 for integers, and the check also covers the even-size and [t0,t1) boundary cases (t = t0 - 1/fps, t0, t1 - 1/fps, t1).
  2. **Overlay-only pixel parity.** Render the effect layer over a **solid gray test source** in both paths: ffmpeg `color=gray:s=WxH:r=FPS` as the base, and the preview over a gray div with no video. This removes decoder and seek noise.
     - Preview capture: pause, seek, wait for rVFC/seeked, then screenshot the webview. Options include Tauri/WebView2 `CapturePreview`, a CDP `Page.captureScreenshot` in a Playwright run of the same React bundle in Chromium, or `html-to-image`. A DOM overlay is not part of the `<video>` canvas, so `drawImage` alone will not capture CSS overlays. Use a page screenshot.
     - ffmpeg capture: `-vf "select=eq(n\,N)" -frames:v 1 out.png`, applied to the export itself so encoder timing matches.
     - Compare with the ffmpeg `ssim` filter on PNG pairs scaled to identical size and pix_fmt.
  3. **Geometry asserts.** Threshold the blue border (HSV) and the red arrow, take their bounding boxes or centroids, and assert |Δ| ≤ 1 to 2 px at output resolution. Check flash frames by mean luminance, for example frame n is white-flashed in both or neither. This catches off-by-one frame errors that SSIM averages away.
- Thresholds to start with, to be tuned empirically: SSIM All ≥ 0.98 on overlay-only frames; geometry ±2 px; flash frame-set equality exact.

### Gaps
- I found no published tool that automates WebView2-screenshot-versus-ffmpeg parity. The above is a recommended design, not an established product.
- I did not verify specific Tauri or WebView2 screenshot APIs (for example `ICoreWebView2::CapturePreview`) in this research pass. Confirm against the Tauri and WebView2 docs before implementing.
