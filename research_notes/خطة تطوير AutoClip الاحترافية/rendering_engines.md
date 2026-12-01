# Caption and Motion-Graphics Rendering Engines for a Local-First Desktop Clipper (2025-2026)

Context: a Windows app built on Tauri + React UI, a Python backend, ffmpeg and a consumer NVIDIA GPU. It needs Submagic/OpusClip-style animated word captions (Arabic RTL + English), hook cards, progress bars, stickers, emoji, zooms and transitions. The look must be identical in the live preview and the final export.

Research note: these notes come from a limited pass of about 15 tool calls. Points not verified in this pass appear under Gaps or are marked "unverified".

## Q1. Which rendering options are viable, and how do they compare?

### Takeaway
Only an HTML/React-based renderer gives true preview == export when the editor is itself a React webview. That means Remotion, Revideo/Motion Canvas, or a custom Canvas/WebCodecs path. libass/ASS through ffmpeg is the cheapest and fastest option for export, but it cannot match a web preview pixel-for-pixel and has no color emoji. Native options (Skia, MLT, GStreamer, Blender) would require writing a second, matching preview renderer.

### Cited Findings
**Remotion**
- Server-side rendering uses headless Chromium. Headless Chromium disables the GPU by default, which slows rendering significantly. `--gl=angle` can make canvas/WebGL content "many times faster". The docs warn of a Chrome memory leak on long GPU renders and suggest splitting them into parts — [Remotion GPU docs](https://www.remotion.dev/docs/gpu)
- In Remotion 5.0 the `--gl` flag is no longer needed: the renderer enables WebGL/WebGPU automatically when it can and falls back to software otherwise — [Remotion GPU docs](https://www.remotion.dev/docs/gpu)
- There is no published render-time per minute of 1080p video. The official guidance is to run `npx remotion benchmark` and tune `--concurrency`, which has diminishing returns and can crash an overloaded machine — [Remotion performance](https://www.remotion.dev/docs/performance); [Remotion benchmark CLI](https://www.remotion.dev/docs/cli/benchmark); [concurrency](https://remotion.dev/docs/terminology/concurrency)
- Parallel encoding adds roughly 30-80 MB of memory for 1080p — [Remotion parallel encoding](https://www.remotion.dev/docs/parallel-encoding)
- One anecdotal (non-official) figure: a Chromium-based render took 83 s plus 4 s of encoding, versus 20 s with a custom tool. Hardware and length were unspecified — [HackerNoon article on GPU-accelerated Remotion SSR](https://sia.hackernoon.com/unlocking-gpu-accelerated-server-side-rendering-in-remotion-with-chrome-chromium-and-puppeteer)
- A client-side renderer, `@remotion/web-renderer`, renders in the browser using WebCodecs (not FFmpeg) and Mediabunny for muxing. It supports only a subset of HTML elements and runs single-threaded. CORS taints cross-origin assets, and output is a blob URL. Its status is inconsistent across doc pages: some say "experimental alpha", while the overview says "stable from 4.0.491" — [Remotion client-side rendering](https://remotion.dev/docs/client-side-rendering/); [limitations](https://www.remotion.dev/docs/client-side-rendering/limitations); [web-renderer](https://www.remotion.dev/docs/web-renderer/)
- An experimental HTML-in-Canvas path captures full DOM frames on supported Chromium. Nesting works from Remotion v4.0.491 on Chrome 152.0.7944.0+ — [Remotion HTML-in-canvas](https://www.remotion.dev/docs/client-side-rendering/html-in-canvas)

**Revideo / Motion Canvas**
- Revideo is an MIT-licensed fork of Motion Canvas that turns it into a library. It adds headless rendering (`renderVideo()` or a CLI endpoint), parallelized rendering, and ffmpeg-based video seeking instead of HTML video seek. The last push to redotvideo/revideo was around February 2025, and a community fork exists under midrender — [Revideo README (midrender fork)](https://raw.githubusercontent.com/midrender/revideo/main/README.md); [redotvideo/revideo](https://github.com/redotvideo/revideo); [ecosyste.ms listing](https://awesome.ecosyste.ms/projects/github.com%2Fredotvideo%2Frevideo)
- Some 2026 comparison blogs wrongly call Revideo a fork of Remotion, which contradicts its own README — [AutoAE blog](https://autoae.online/blog/revideo-vs-remotion-2026); [PkgPulse](https://www.pkgpulse.com/guides/remotion-vs-motion-canvas-vs-revideo-programmatic-video-2026)
- Motion Canvas renders video from its editor UI — [Motion Canvas rendering docs](https://motioncanvas.io/docs/rendering/video)

**libass / ASS through ffmpeg**
- Complex-script shaping depends on how libass was built. Without HarfBuzz, Arabic gets only basic FriBidi shaping, and FFmpeg maintainers say they cannot fix this in FFmpeg — [Arch bug FS#38249](https://bugs.archlinux.org/task/38249); [FFmpeg trac #8738](https://ffmpeg.org/pipermail/ffmpeg-trac/2020-June/054649.html)
- Color emoji: libass issue #381 "support color emoji" has been open since 2020. Two community PRs adding SBIX/CBDT bitmap color emoji (#915, #917) were closed in January 2026. This pass could not confirm that either was merged — [libass issues search](https://github.com/libass/libass/issues?q=color+emoji)
- Users report that the libass `fontsdir` option is ignored in favor of system fontconfig, which complicates bundling fonts — [Render community thread](https://community.render.com/t/ffmpeg-libass-subtitles-filter-not-using-fontsdir-parameter-on-render-deployment/39185); [FFmpeg trac #9002](https://trac.ffmpeg.org/ticket/9002)

**Skia / skia-python**
- skia-python added Skia's `skparagraph` module, which is built on FreeType + HarfBuzz and handles Arabic/Hebrew line breaking. The maintainer asked for RTL testers in August 2024 — [cairo mailing list 2024-08](https://lists.freedesktop.org/archives/cairo/2024-August/029577.html)
- HarfBuzz is MIT-licensed — [HarfBuzz GitHub](https://github.com/harfbuzz/harfbuzz)
- One report describes trouble rendering Noto Color Emoji in Skia on Windows 11, and another notes that COLRv1 fonts need a recent FreeType — [skia-discuss Win11 emoji](https://groups.google.com/g/skia-discuss/c/n5C6QdIumXw); [skia-discuss Linux emoji](https://groups.google.com/g/skia-discuss/c/opDtQEI6oMs)

**Vector animation runtimes**
- Rive's official runtimes are MIT-licensed, with "No royalties, no revenue share, no runtime fees" — [Rive runtimes](https://rive.app/runtimes); [Rive docs](https://rive.app/docs/runtimes)

**NVIDIA pipeline**
- PyNvVideoCodec 2.0 claims encode/decode FPS "close to" the Video Codec SDK. It adds frame sampling and seeking modes, NV12/YUV444/RGB24 output, encoder reconfiguration, SEI insertion and a demux→NVDEC→NVENC→mux transcode sample. Version 2.0.4 bundles FFmpeg 8.1.1. These are vendor claims, and no independent benchmarks were found — [NVIDIA blog](https://developer.nvidia.com/blog/whats-new-in-pynvvideocodec-2-0-for-python-gpu-accelerated-video-processing); [PyPI 2.0.4](https://pypi.org/project/pynvvideocodec/2.0.4/); [performance app note](https://docs.nvidia.com/video-technologies/pynvvideocodec/pynvc-api-prog-guide/application-note.html)
- In March 2023 NVIDIA raised the GeForce concurrent NVENC session limit from 3 to 5 (Maxwell 2nd gen through Ada). Professional GPUs have no limit. No source found for a later increase — [Tom's Hardware](https://www.tomshardware.com/news/nvidia-increases-concurrent-nvenc-sessions-on-consumer-gpus); [Guru3D](https://guru3d.com/story/nvidia-removes-encoding-limitations-on-consumer-gpus-allowing-up-to-5-simultaneous-streams)

### Inferences
- **Recommended architecture.** The preview already runs in a React webview (Tauri on Windows uses WebView2, which is Chromium). Defining the overlay layer (captions, hook cards, progress bars, stickers, emoji) as React/HTML/CSS/Canvas means the preview and the export run the same code in the same engine. That is the most reliable way to get preview == export.
- **Export path.** Render only the overlay layer as transparent frames, or as alpha video such as ProRes 4444 or VP9-alpha. Composite it onto the source with ffmpeg and NVENC, applying zooms and crops in ffmpeg/Python. This avoids pushing the full decoded video through Chromium, which is the slow part of Remotion-style renders.
- **Overlay engine choice.** The options are Remotion (licensed), Revideo (MIT, but maintenance has slowed since early 2025), or a custom renderer that drives WebView2/Chromium frame by frame. Remotion's client-side web-renderer is also an option, but its element subset and single concurrency are real limits.
- **libass as a fallback.** ASS is a reasonable fast "lite" export or fallback for simple word-highlight styles. It should not be the primary engine: it lacks color emoji, needs a HarfBuzz build to shape Arabic correctly, and would make the preview drift from the export.
- **Native engines.** Skia, MLT, GStreamer, Blender VSE, VapourSynth and OpenFX would need a second preview implementation to guarantee parity. Treat them as compositing or encode backends, not caption-styling engines.
- **NVENC concurrency.** The 5-session GeForce cap limits how many exports can encode in parallel on the GPU, so queue exports accordingly.

### Gaps
- No credible published numbers for render time per minute of 1080x1920 were found for Remotion, Revideo, or ASS burn-in. Benchmark locally with `npx remotion benchmark` and a test ffmpeg+NVENC pipeline.
- Not researched in this pass: editly, MLT/Shotcut, GStreamer, Blender VSE, VapourSynth, OpenFX, PixiJS, rlottie/lottie-web performance, and Vulkan/CUDA compositing.
- The skia-python license was not confirmed in this pass (believed BSD-3-Clause, unverified). Its emoji support on Windows is also unconfirmed.
- The dotLottie and ThorVG runtime licenses were not found in this pass.
- No evidence was found on how libass karaoke tags (`\k`, `\kf`) behave with Arabic joining.

## Q2. What are the licensing implications of selling the app?

### Takeaway
Remotion is free only for individuals and companies of up to 3 people. Above that, a product that renders for end users falls under "Remotion for Automators", at $0.01 per render with a $100/month minimum. FFmpeg must ship as an LGPL build, dynamically linked, without libx264 or `--enable-gpl`. Patent exposure for H.264/AAC in commercial products is a separate, real risk.

### Cited Findings
- Remotion Free License covers "individuals and companies of up to 3 people", with all features and commercial use allowed — [Remotion pricing](https://www.remotion.dev/docs/license/pricing)
- Remotion Company License options:
  - **Automators:** $0.01 per render, billed in blocks of 1,000 ($10), with a $100/month minimum. It is aimed at "video editors, prompt-to-video apps".
  - **Creators:** $25 per seat per month.
  - **Enterprise:** from $500/month.
  — [Remotion pricing](https://www.remotion.dev/docs/license/pricing)
- Remotion FAQ points:
  - Any commercial use is allowed "as long as you are not selling Remotion as a product itself".
  - Using the Remotion Player falls under Automators.
  - Customers who only receive finished videos do not need licenses.
  - Licensees must self-track render counts.
  - Client-side rendering has telemetry that "cannot be disabled".
  - Telemetry becomes mandatory for Automators in Remotion 5.0. Otherwise a monthly verifiable usage report is required.
  — [Remotion License FAQ](https://www.remotion.dev/docs/license/faq)
- The FAQ does not cover desktop apps that render on the customer's machine. It says to contact Remotion — [Remotion License FAQ](https://www.remotion.dev/docs/license/faq)
- FFmpeg is LGPL 2.1+. Using `--enable-gpl` or GPL parts such as libx264 makes the whole build GPL. The LGPL checklist:
  - No `--enable-gpl` or `--enable-nonfree`.
  - Dynamic linking (DLLs).
  - Ship the matching source, a diff and the configure flags.
  - Credit FFmpeg in the about box and EULA.
  - Do not forbid reverse engineering in the EULA.
  — [FFmpeg legal](https://www.ffmpeg.org/legal.html)
- FFmpeg warns that commercial products may face patent licensing claims, for example from MPEG LA for MPEG technologies — [FFmpeg legal](https://www.ffmpeg.org/legal.html)
- Rive runtimes are MIT-licensed with no runtime fees — [Rive runtimes](https://rive.app/runtimes)
- HarfBuzz is MIT-licensed — [HarfBuzz](https://github.com/harfbuzz/harfbuzz)

### Inferences
- **Remotion cost.** With a team of more than 3 people, every export by every customer is a billable render, at $0.01 each with a $100/month floor. Mandatory telemetry in 5.0 conflicts with a strictly offline, local-first promise. Get written confirmation from Remotion for the desktop case before committing.
- **Revideo or custom.** Both avoid per-render fees, and an MIT license is compatible with selling the app.
- **Encoding with ffmpeg.** Use h264_nvenc/hevc_nvenc, or AV1 NVENC on newer GPUs, inside an LGPL FFmpeg build instead of libx264. This keeps the app closed-source-compatible. NVENC hardware encoding still involves H.264/HEVC patents, and the H.264/AAC patent question needs legal review.

### Gaps
- No primary source was retrieved in this pass for x264's commercial license, MPEG LA/Access Advance pool terms for software distributors, or Windows Media Foundation encoders as a patent-covered alternative.
- The Remotion terms for apps that render on the customer's machine (render counting, offline telemetry) are unconfirmed and need direct contact with Remotion.

## Q3. What asset ecosystems are available (Lottie, fonts, style packs)?

### Takeaway
Free public LottieFiles animations are generally usable commercially under the "Lottie Simple License", but LottieFiles' own docs say terms can vary by creator, so check each asset. Rive runtimes are MIT-licensed. Font licensing was not verified in this pass.

### Cited Findings
- LottieFiles' help center says free public animations can be used commercially in projects, apps and products, with attribution encouraged but not required. Redistributing modified versions must keep the same license, and no DRM may be added — [LottieFiles commercial use help](https://help.lottiefiles.com/hc/en-us/articles/900002438343-Can-I-use-a-free-animation-on-Lottiefiles-for-commercial-business-use); [Lottie Simple License page](https://lottiefiles.com/free-animations/licence)
- A conflicting LottieFiles doc says licenses for free public animations "vary by creator" (CC, royalty-free, or creator-specific). Premium animations include a commercial license on paid plans — [LottieFiles premium animations docs](https://docs.lottiefiles.com/en/integrations/after-effects/02_explore/premium-animations)
- The LottieFiles Free and Individual plans do not permit commercial use of the service itself, but public animations are excluded from that restriction — [LottieFiles commercial use guide](https://help.lottiefiles.com/commercial-use-guide)

### Inferences
- **Lottie assets.** Before bundling, record each animation's license and source URL in an asset manifest. Bundling a curated pack inside a paid app is redistribution, which the Simple License appears to allow, but each asset should still be checked.

### Gaps
- Not verified in this pass: Google Fonts OFL terms for embedding and bundling, specific Arabic display fonts (for example Cairo, Tajawal, Noto Kufi/Naskh Arabic), commercial caption style packs, and emoji font licenses (Noto Color Emoji, Twemoji).

## Q4. What are best practices for caption style (safe zones, grouping, timing)?

### Takeaway
No platform publishes one fixed safe zone for organic posts. A conservative centered box of about 900x1400 inside 1080x1920 is the common guide recommendation, with captions kept clear of the bottom 300-480 px and the right 96-150 px.

### Cited Findings
- **TikTok.** One guide gives a 900x1492 safe area, with about 320 px reserved at the bottom and 120 px on the right. Another puts the obstruction at 480 px from the bottom and 150 px from the right, leaving roughly 870x1310 — [AdaptlyPost 2026 guide](https://adaptlypost.com/en/blog/social-media-safe-zones-2026-complete-guide); [wildandfreetools 2026](https://wildandfreetools.com/blog/vertical-video-safe-zones-guide-2026/)
- **Reels.** One guide gives about 996x1400, with the bottom 310 px covered. **Shorts:** bottom 300 px, right 96 px and top 120 px covered. A common box for all three is 900x1400 centered — [Reap safe-zones guide](https://reap.video/blog/short-form-video-safe-zones); [AdaptlyPost](https://adaptlypost.com/en/blog/social-media-safe-zones-2026-complete-guide)
- Official safe-zone resources from Meta, Google and TikTok mainly target ads and are not permanent rules for organic posts. Check in the TikTok drafts preview or the Reels preview — [Reap](https://reap.video/blog/short-form-video-safe-zones)
- Remotion ships a "social safe zones" overlay element that can be reused as a preview guide — [Remotion social safe zones](https://www.remotion.dev/elements/overlays/social-safe-zones/)

### Inferences
- **Safe-zone presets.** Store per-platform presets (TikTok, Reels, Shorts, and an "all" option at 900x1400 centered). Show them as a toggleable overlay in the editor, and default caption placement to the vertical band around 60-70% of frame height, inside the box.

### Gaps
- No well-sourced guidance was gathered in this pass for word grouping (words per line), characters per line, highlight lead/lag timing, minimum font size, or stroke/shadow contrast for readability.
- No well-sourced guidance was found on Arabic-specific caption practice, such as kashida, avoiding a per-word color break inside joined words, or mixed RTL/LTR lines.
