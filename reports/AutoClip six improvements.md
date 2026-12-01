# Anchor six AutoClip 1.7.0 fixes in evidence

The sources agree on one design rule across all six items: **make one deterministic thing the source of truth, and treat everything else as checks or fallbacks.** Facecam detection should be anchored on a face that stays in one place across the clip, with its rectangle refined by where motion starts and stops. The chat panel bug happens because the current rectangle detector has no face requirement. Preview-to-export parity follows from one time-to-state plan that both renderers read, with time quantized to frame indices. Focus words should come from an LLM call that returns word indices under a strict schema, with a keyword-list and loudness fallback that always gives an answer. A GitHub Actions run with 0 jobs is a compile-time `startup_failure`, which actionlint catches before push. Chinese log lines are safest to translate with character-accurate tokens or LibCST, never `ast` byte offsets. The flaky karaoke test is fixed by sampling at the centre of each syllable using frame indices, not by reruns. None of the vendors (Opus Clip, Eklipse, StreamLadder, Vizard, Submagic, Captions.ai) publish their algorithms. The concrete numbers below therefore come from open-source code, official docs and academic tasks, and the thresholds still need tuning on AutoClip's own VODs, starting with the failing CS2 file.

## 1. A persistent face, not a rectangle, defines the facecam

**Sampling and YuNet settings.** YuNet detects faces of roughly **10x10 to 300x300 px**. The current default model, `face_detection_yunet_2026may.onnx`, accepts any input height and width. The older `2023mar.onnx` has a fixed input shape and needs `setInputSize` ([opencv_zoo YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet)). The opencv_zoo wrapper defaults are `inputSize=[320,320]`, `confThreshold=0.6`, `nmsThreshold=0.3` and `topK=5000`. The demo CLI uses `--conf_threshold 0.9`, and you call `setInputSize([w,h])` with the real frame size before `detect()` ([yunet.py](https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/yunet.py); [demo.py](https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/demo.py)). A 320x320 analysis size would shrink a 100–180 px webcam face to about 30 px. The better reference is Twitch-Clipper, which analyses at **960 px width**:

- It samples **16 frames** between 5% and 95% of the clip and uses `score_threshold=0.6`.
- It treats each detection as a seed. Detections in other frames count as hits when the centre is within `0.5*seed_w` and the width ratio is between 0.6 and 1.6.
- The winning seed needs at least **`max(3, ceil(0.35*n))` frames**, and the output is the median box.
- A face taller than **40% of the frame height** is treated as a full-screen IRL camera, not an overlay.

([facecam.py](https://raw.githubusercontent.com/Ethmaster400/Twitch-Clipper/HEAD/claud/facecam.py); [README](https://github.com/Ethmaster400/Twitch-Clipper)).

Clipping-bot takes a different route ([detect.py](https://raw.githubusercontent.com/vijayavenkatesh975/Clipping-bot/HEAD/detect.py); [repo](https://github.com/vijayavenkatesh975/Clipping-bot)):

- It samples 12 frames and keeps detections with confidence ≥0.65 and face height ≥4.5% of the frame.
- It clusters face centres within 0.08 (normalized).
- A cluster qualifies when it has at least 3 members, median area ≤12% of the frame, centre standard deviation <0.04, and a centre near an edge.

Hobby projects built on Haar cascades simply assume a well-lit frontal face in a fixed position ([cliptok-ai](https://github.com/F1DF1SFD/cliptok-ai); [TwitchClip2Vertical](https://github.com/gantoin/TwitchClip2Vertical)). Requiring persistence also filters out game characters, which appear only briefly. Static HUD portraits can still pass that test, so two cheap guards help: real webcam faces show some motion inside the box, and their five YuNet landmarks form a plausible face. These guards are engineering judgement, not published results. No source benchmarks YuNet on stream webcams.

**Refining the rectangle for frameless corner cams.** Twitch-Clipper solves exactly AutoClip's frameless corner case:

- **Prior box from the face:** `cam_h = 3.0*face_h`, `cam_w = 1.5*cam_h`, `top = face_cy - 0.42*cam_h`.
- **Motion map:** `mean(|diff(gray samples)|)`, with gameplay motion taken as the median.
- **Side search:** it looks for a step where motion drops, comparing 12-px strips on each side. A step counts when the inside is below 0.6 times the outside and the difference is at least 8 grey levels.
- **Edge snap:** a side with no step snaps to the frame edge if the estimate is within 8% of that edge, or if the gap between estimate and edge is still (below 0.6 times gameplay motion).
- **Rejections:** it rejects boxes that do not contain the face or that cover more than 50% of the frame.

([facecam.py](https://raw.githubusercontent.com/Ethmaster400/Twitch-Clipper/HEAD/claud/facecam.py); [README](https://github.com/Ethmaster400/Twitch-Clipper)). For a top-left CS2 cam, the left and top sides snap to 0, and the right and bottom find the step at about x=0.27 and y=0.36.

Clipping-bot does no border search. It only frames a fixed-aspect crop around the face ([detect.py](https://raw.githubusercontent.com/vijayavenkatesh975/Clipping-bot/HEAD/detect.py)). Research on static logos and overlays uses the same signals Twitch-Clipper relies on:

- edge persistence, for example about 70% of mask edge pixels surviving from one frame to the next ([EUSIPCO 2009](https://new.eurasip.org/Proceedings/Eusipco/Eusipco2009/contents/papers/1569186727.pdf));
- variance masks ([US 2010/0166257](https://patents.justia.com/patent/20100166257));
- motion estimation that separates static from moving regions ([US8396302B2](https://patents.google.com/patent/US8396302B2/en)).

Twitch-Clipper's thresholds were tuned at 960 px width by its author and have no published validation.

**Why the chat panel wins today.** A chat panel has a static frame and changing text, so it looks like an overlay or logo, not a camera ([US8396302B2](https://patents.google.com/patent/US8396302B2/en); [EUSIPCO 2009](https://new.eurasip.org/Proceedings/Eusipco/Eusipco2009/contents/papers/1569186727.pdf)). Both open-source detectors return nothing unless the box contains the persistent face. If a text penalty is still needed, `cv2.MSER_create` is in core OpenCV. ER filters and SWT live in the contrib `text` module and may be missing from a plain `opencv-python` install ([OpenCV text module](https://docs.opencv.org/4.x/d8/de7/namespacecv_1_1text.html); [Edge-enhanced MSER, ICIP 2011](https://projet.liris.cnrs.fr/imagine/pub/proceedings/ICIP-2011/papers/1569404723.pdf)). No public dataset for chat-panel detection exists.

**What commercial tools actually ship.** They market auto-detection, but their help pages describe templates and manual fixes:

- **Opus Clip** says its AI detects the facecam and gameplay separately ([opus.pro/for-gamers](https://opus.pro/for-gamers)). Its help centre only covers Fill, PiP and Split layouts and per-scene relayout ([Opus help](https://help.opus.pro/docs/article/layout-and-reframing)).
- **Eklipse** markets facecam identification ([Eklipse features](https://eklipse.gg/features/voice-command/)). Its help describes setting the facecam in Studio and saving a template, with bulk-apply "not currently available" ([Eklipse help](https://eklipse.gg/help/how-to-resolve-template-slider-or-facecam-issues)). Its tutorial tells users to "select your facecam area" ([Eklipse blog](https://blog.eklipse.gg/beginner-guide-2/how-to-crop-a-video-on-tiktok.html)).
- **StreamLadder** says "templates and AI do the heavy lifting" but makes no detection claim ([streamladder.com](https://streamladder.com/); [clypse.ai guide](https://clypse.ai/blog/how-to-make-vertical-gaming-clips-facecam-2026)).
- **Vizard** stacks the facecam over the game from a typed instruction and notes that a small corner cam "limits how much there is to work with" ([Vizard how-to](https://agent.vizard.ai/how-to/cut-gaming-highlights-that-keep-your-facecam-in-shot.html)).
- **Twitch's native vertical clips** reportedly suggest a crop and then reuse the saved layout ([Oakgen summary](https://oakgen.ai/blog/facecam-gameplay-layout), citing [Twitch Help](https://help.twitch.tv/s/article/how-to-use-clips?language=en_US)).
- **Choppity** makes a marketing-only claim ([Choppity](https://www.choppity.com/tools/free-ai-clip-maker/ai-clip-maker-for-twitch)).

Open-source projects all offer manual `x,y,w,h` overrides and preview images ([Twitch-Clipper](https://github.com/Ethmaster400/Twitch-Clipper); [Clipping-bot](https://github.com/vijayavenkatesh975/Clipping-bot); also [twitch-tiktok-generator](https://github.com/chand1012/twitch-tiktok-generator), [sharkyclips](https://github.com/utkualsir/sharkyclips), [twitchytclips](https://github.com/Waldron18/twitchytclips)). The common product pattern is: auto-detect once, show the box, let the user fix it, and remember it per channel.

**Decision for AutoClip**
- Make the facecam face-anchored. Use YuNet (2026may model) at about 960 px analysis width (about 960–1280 px for 4K sources), score threshold 0.6, NMS 0.3, and 12–16 frames between 5% and 95% of the clip. Require persistence in at least max(3, 35%) of frames, and reject faces taller than 40% of the frame height.
- Build the cam from the face prior (3x face height, 3:2), refine each side by the drop from moving to still pixels, and snap to the frame edge when there is no step and the gap is still. Reject boxes that miss the face or cover more than 50% of the frame.
- Never fall back to a rectangle that contains no face; this removes the chat bug. Fall back instead to the channel template, the manual box, or the no-cam layout.
- Score confidence from persistence, stability, border evidence, shape and corner prior. Auto-apply at ≥0.6, pre-fill the box for review at 0.35–0.6, and go manual below that. These bands are a proposal and need tuning on the CS2 VOD.
- Cache the confirmed box per channel or source, write a debug preview PNG with the box drawn, and keep a manual override.

## 2. One baked per-frame plan makes the preview match ffmpeg

**Tools that get parity run one time-to-state function.**
- **Hyperframes** spells out the contract: "the same hyperframe.runtime drives both preview and render". `seekFrame` must be idempotent, `Date.now()`/rAF/timers and unseeded random are banned, and time is `floor(frame)/fps`. Renders still differ by about a pixel across machines because of fonts and Chrome versions ([Hyperframes determinism](https://hyperframes.heygen.com/concepts/determinism)).
- **Remotion** shares one React component between the Player and the renderer ([Remotion Player API](https://www.remotion.dev/docs/player/player); [Player overview](https://www.remotion.dev/docs/player)). Its video paths still differ: the render extracts exact frames with FFmpeg, while the preview `<video>` only re-seeks once drift passes **0.45 s** ([OffthreadVideo](https://www.remotion.dev/docs/offthreadvideo)). It also recommends isolating per-frame subscribers with `useSyncExternalStore` ([Remotion current time](https://www.remotion.dev/docs/player/current-time)).
- **Revideo** uses the same project for its player and its headless-Chromium+ffmpeg render ([Revideo README](https://raw.githubusercontent.com/midrender/revideo/main/README.md); [Revideo vs Remotion](https://autoae.online/blog/revideo-vs-remotion-2026)).
- **Motion Canvas** exports through a separate FFmpeg exporter with no stated parity guarantee ([rendering](https://motioncanvas.io/docs/rendering); [video exporter](https://motioncanvas.io/docs/rendering/video)).
- **editly** has a declarative JSON spec but no live preview ([editly README](https://raw.githubusercontent.com/mifi/editly/master/README.md)).
- **Diffusion Studio** previews and exports in the same browser engine ([@diffusionstudio/core](https://npmjs.com/package/%40diffusionstudio%2Fcore)).
- Practitioners report that preview and export often take different paths. Their fixes are to map each frame index to an exact timestamp, and to share the draw functions between preview and export ([Timeline Studio write-up](https://dev.to/martindelophy/how-i-built-a-local-first-ai-video-editor-with-webcodecs-webgpu-and-wasm-4lkn); [Canvas pipeline reuse](https://dev.to/nareshipme/how-to-reuse-your-canvas-2d-rendering-pipeline-for-live-video-preview-no-duplicate-code-65p)).

AutoClip has two different renderers, CSS and ffmpeg. The most robust equivalent is for the backend to bake a per-frame table from one plan. That table then generates the ffmpeg expressions, and the preview reads the same table, so no easing math exists twice.

**Sync the preview to the presented frame, not to `timeupdate`.**
- `requestVideoFrameCallback` fires per presented frame and supplies `mediaTime`, the PTS of the frame on screen. It must be re-registered after each call and can run one v-sync late ([MDN rVFC](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback)).
- In Chromium, `currentTime` follows the audio clock while `mediaTime` is the frame timestamp. DOM updates can land 2 v-syncs later, and `<video>` seeking is not frame-accurate ([web.dev rVFC](https://web.dev/articles/requestvideoframecallback-rvfc)).
- rVFC is supported in Chrome/Edge 83+, so WebView2 has it ([caniuse](https://caniuse.com/mdn-api_htmlvideoelement_requestvideoframecallback)).
- `timeupdate` fires about every 250 ms and skips frames ([Remotion Player API](https://www.remotion.dev/docs/player/player)).

No WebView2- or Tauri-specific rVFC report was found, so keep a feature-detect fallback.

**Four mismatches cause most drift.**
- **Scale origin.** CSS scales around the element centre by default ([MDN transform-origin](https://developer.mozilla.org/en-US/docs/Web/CSS/transform-origin)). ffmpeg's overlay places the scaled image by its top-left `x`/`y`, and only `x` and `y` can change at runtime ([overlay docs](https://ayosec.github.io/ffmpeg-filters-docs/7.1/Filters/Video/overlay.html)).
- **Integer, even sizes.** `scale` evaluates only once by default (`eval=init`), and the docs' examples use `trunc(...)*2` to keep sizes even ([scale docs](https://ayosec.github.io/ffmpeg-filters-docs/7.1/Filters/Video/scale.html)).
- **Resizing every frame.** Maintainers say changing frame size mid-stream is generally unsupported, "in particular with overlay" ([trac #9454](https://trac.ffmpeg.org/ticket/9454); [2016 overlay patch](https://lists.ffmpeg.org/pipermail/ffmpeg-devel/2016-January/187469.html); [thread](https://lists.ffmpeg.org/pipermail/ffmpeg-devel/2016-January/187491.html); [2019 scale patch](https://ffmpeg.org/pipermail/ffmpeg-devel/2019-November/252854.html)).
- **Interval edges.** sendcmd intervals are **half-open [START,END)** on frame time ([sendcmd docs](https://ayosec.github.io/ffmpeg-filters-docs/7.1/Filters/Multimedia/sendcmd.html); [f_sendcmd.c](https://ffmpeg.org/doxygen/7.1/f__sendcmd_8c_source.html)). Timeline `enable` expressions are evaluated per frame using `t` and `n` ([ffmpeg-filters](https://ffmpeg.org/ffmpeg-filters.html)), and `between()` is inclusive at both ends, so it does not match sendcmd's half-open interval.

Exports in yuv420 will also smear thin red and blue strokes that CSS draws cleanly. How overlay handles fractional x/y is undocumented, so the plan should pass integers.

**Verification.** The ffmpeg `ssim` filter compares frames and writes per-frame stats ([ssim docs](https://ayosec.github.io/ffmpeg-filters-docs/7.1/Filters/Video/ssim.html)). Frames should be captured by seeking, not during playback ([Hyperframes](https://hyperframes.heygen.com/concepts/determinism)). `drawImage` inside rVFC grabs only the video frame, not CSS overlays ([MDN rVFC](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback)), so preview captures need a page screenshot.

**Decision for AutoClip**
- Define one JSON effect plan in output-pixel space. Have the backend bake a per-frame state table (`n = round(t*fps)`) covering cam x/y/w/h, border pulse, zoom, arrow and flash. Generate the ffmpeg expressions from that table, and have the preview read the same table.
- Compute loudness interpolation and easing only in the plan evaluator. Pick sample-and-hold or linear, document it, and test it.
- Store rounded even sizes and integer top-left positions. Use `transform-origin: 0 0` or absolute rounded boxes in CSS.
- Avoid per-frame ffmpeg resizing: render the pulsing cam on a canvas of constant size, or use a small fixed set of sizes.
- Use [t0,t1) everywhere: `gte(t,t0)*lt(t,t1)` in ffmpeg and `t>=t0 && t<t1` in the preview. Put `fps=` and `setpts=PTS-STARTPTS` before the effect filters.
- Drive the preview from rVFC `mediaTime` quantized to a frame index, and write styles through refs outside React render. Use rAF plus `currentTime` only when paused or seeking.
- Test in three layers: golden numeric tables in CI; overlay-only pixel checks on a grey test source with SSIM ≥0.98; and colour-threshold geometry asserts within ±2 px, with exact frame sets for flashes. These thresholds are starting points to tune.

## 3. Index-based LLM picks plus a loud-word fallback

**What vendors and research say.** Vendors describe the same categories but no algorithms:

- Submagic "highlights key words" and lets users recolour words by hand ([Submagic](https://submagic.co/features/auto-video-editor); [Submagic help](https://care.submagic.co/en/article/how-to-apply-highlighting-colors-to-your-words-16ttppq/)).
- Opus Clip offers a keyword-highlight toggle ([Opus captions](https://www.opus.pro/captions); [pollo.ai](https://pollo.ai/m/opusclip)).
- Bytecap lists hooks, punchlines, key information, emotional words, questions and calls to action ([Bytecap](https://www.bytecap.io/tools/auto-highlight-keywords)).
- CapCut and VEED claim AI keyword picking with no method given ([CapCut](https://www.capcut.com/tools/video-keywords); [VEED](https://www.veed.io/tools/auto-subtitle-generator-online/dynamic-subtitles)).
- Captions.ai gives the only density rule: emphasize **1–2 words per sentence**, and Supersize at most 1–2 words per video, because "if every other word is supersized, none of them feel special" ([Captions.ai](https://captions.ai/help/docs/fr/guides/engagement/highlight-keywords.md)).

The closest academic task is SemEval-2020 Task 10:

- It has 3,876 short texts, each labelled by 9 annotators.
- Annotators agreed weakly (Fleiss' kappa **24.6**), so many different choices are valid.
- Proper nouns, common nouns and adjectives were emphasized most; determiners and pronouns least.
- The best system scored a Match_m of 0.823 against a 0.75 baseline, and scoring is by token **position**, not by word string.

([SemEval overview](https://ar5iv.labs.arxiv.org/html/2008.03274); [ACL Anthology](https://aclanthology.org/2020.semeval-1.184)). One third-party page claims a 65% watch-time gain; no study supports it ([cretanbeaches](https://www.cretanbeaches.com/en/good-to-know/insert-highlighted-keywords-with-an-ai-caption-generator)). Because annotators agree so little, spreading picks sensibly over time matters more than which model picks them.

**Schema and providers.**
- **OpenAI** strict `json_schema` guarantees the output matches the schema. Code must still handle refusals and output cut off at the token limit ([OpenAI](https://developers.openai.com/api/docs/guides/structured-outputs)).
- **Anthropic** `output_config.format` supports `enum`, `required` and `additionalProperties:false`. It rejects `maxItems`, `minimum`/`maximum` and most `minItems` values with a 400 error, and it caches compiled grammars for 24 h ([Claude structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)). Limits on how many words come back must therefore live in code.
- **Ollama** takes a schema in `format` and recommends temperature 0 ([Ollama docs](https://docs.ollama.com/capabilities/structured-outputs); [Ollama blog](https://ollama.com/blog/structured-outputs)). Local models still leak preamble text, so the reply needs validating ([DEV](https://dev.to/jangwook_kim_e31e7291ad98/ollama-structured-outputs-in-practice-getting-type-safe-json-from-local-llms-with-pydantic-m38)).
- **Small models are viable.** Zero-shot ChatGPT beat YAKE and TextRank at keyphrase extraction ([Song et al.](https://arxiv.org/abs/2312.15156)), and open Llama3 and Gemma2 models did well zero-shot ([Kang & Shin, COLING 2025](https://aclanthology.org/2025.coling-main.248.pdf)).

**Mapping words back to timestamps.** Use the word index as the key, and the echoed word as a check. For Arabic, strip only the tashkeel range U+064B–U+065F plus U+0670; a naive U+0610–U+064A range also deletes consonants ([AraToken](https://arxiv.org/pdf/2512.18399)). Unify alef and hamza variants, and fold ة/ى only when matching, applying NFKC first ([devsamhan-arabic-text](https://pypi.org/project/devsamhan-arabic-text/); [PyArabic](https://pypi.org/project/PyArabic/0.6.2); [arXiv 2607.05424](https://arxiv.org/pdf/2607.05424)).

**Fallback signals.** Prominent spoken words are longer, louder and have more extreme pitch ([Jurafsky](https://web.stanford.edu/~jurafsky/p1034.pdf); [Kakouros & Räsänen](https://sites.socsci.uci.edu/~lpearl/colareadinggroup/readings/KakourosRasanen2015_ProminenceDetection.pdf)). Energy alone predicted pitch accent with **81.9%** accuracy on read speech ([Rosenberg & Hirschberg](https://www.cs.columbia.edu/~julia/papers/rosenberg_hirschberg_06b.pdf)). Word duration should be normalized by speaking rate ([Tamburini](https://www.isca-archive.org/eurospeech_2003/tamburini03_eurospeech.pdf)).

YAKE is unsupervised, works on single documents and covers 25+ languages ([INESC TEC](https://www.inesctec.pt/en/technologies/yake); [docs](https://oss.inesctec.pt/yake/docs/--home); [PyPI](https://pypi.org/project/yake/)). It beat TextRank and RAKE ([paperswithcode](https://paperswithcode.com/paper/yake-keyword-extraction-from-single-documents); [academia.edu](https://www.academia.edu/99937030/A_Text_Feature_Based_Automatic_Keyword_Extraction_Method_for_Single_Documents)), but LLMs now beat YAKE ([AISD 2025](https://preview.aclanthology.org/fix-sig-urls/2025.aisd-main.2.pdf); [survey](https://arxiv.org/pdf/2305.02579)). YAKE also targets topic keyphrases, not punchlines or numbers, so on 80–250-word clips it adds little over a keyword list. No source evaluates any of this on Arabic or Russian speech.

**Decision for AutoClip**
- Send the transcript as `idx|word|start_s` lines. Ask for `{focus:[{i, word, kind(enum), strength: zoom|highlight}]}` with `additionalProperties:false`, at temperature 0, using each provider's native schema mode. Enforce counts in code: about 1 per caption line, about 6–10 highlights per minute, and about 1 zoom per 8–15 s with a minimum 1.5 s gap. These densities extend the Captions.ai guidance; they are not a standard.
- In the prompt, rank numbers, then names, then emotional or superlative words, then the punchline contrast word, then calls to action, then key nouns and adjectives. Never pick function words. Say "if unsure, return fewer".
- Map each item by index and check it against the normalized echoed word, searching only ±3 words. Drop unmatched items, and never search the whole transcript.
- Parse in this order: native schema, then the first `{` to the last `}`, then a regex for `"i"`, then the fallback. Use a 20 s timeout for cloud and 60–90 s for Ollama. Retry once on network errors or 429/5xx, and never retry on a parse failure.
- The fallback scores each word: an EN/RU/AR keyword-list hit, a digit, a capitalized word that does not start a sentence, a long word, and z-scored loudness, with stopwords excluded. Label its results "fallback" in the UI and logs.
- Cache by a hash of the words, language, model, prompt version and caps, stored in the project JSON. Use loudness to break ties between LLM candidates. Skip YAKE unless a Python sidecar is already present.

## 4. A 0-job "workflow file issue" is a compile error on the triggering ref

**What the failure is.** A 0-job run with the "workflow file issue" banner is a run-level `startup_failure`. GitHub could not compile the workflow, so no jobs ran and no job logs exist. Two details matter:

- The file is compiled **on the triggering ref**: the default branch for `schedule`/`workflow_dispatch`, the pushed ref for `push`, and the base branch for `pull_request_target`.
- Common causes are bad YAML or expressions, a matrix that resolves to nothing, reusable workflows that cannot be resolved, missing `permissions`, and required approvals. Only rarely is it a transient GitHub error.

([DEV: startup_failure](https://dev.to/kalemi/github-actions-startupfailure-4n4d)).

**Context rules per key.** GitHub limits which contexts each workflow key may use ([Contexts reference](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts)):

- `jobs.<id>.if` allows only `github, needs, vars, inputs`.
- `secrets`, `env`, `matrix` and `hashFiles` are invalid there.
- A secret in a job `if:` fails with "Unrecognized named-value: 'secrets'" ([actions/runner#1138](https://github.com/actions/runner/issues/1138); [Use secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)).
- A missing `jobs` key or empty `steps` is also fatal ([ghasec](https://pkg.go.dev/github.com/koki-develop/ghasec/rules/invalid-workflow); [discussion #26095](https://github.com/orgs/community/discussions/26095)).

**Tools.** actionlint checks the following, and finds workflow files automatically when run at the repository root ([actionlint](https://github.com/rhysd/actionlint); [checks.md](https://github.com/rhysd/actionlint/blob/v1.7.12/docs/checks.md); [usage.md](https://github.com/rhysd/actionlint/blob/v1.7.12/docs/usage.md)):

- workflow syntax and expression types;
- action inputs and reusable-workflow inputs, outputs and secrets;
- runner labels, `needs:`, glob and cron syntax;
- shellcheck and pyflakes on `run:` scripts.

`gh run view --log-failed` returns nothing useful for a startup failure; the run page's annotation is what to check ([gh run view](https://cli.github.com/manual/gh_run_view)).

**Cost on a private repo.** The Free plan includes **$12/month**. Linux 2-core costs $0.006/min and Windows $0.010/min ([Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)). `concurrency` with `cancel-in-progress` stops runs that a newer push has made obsolete ([concurrency docs](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)). Tauri's recipe uses Ubuntu 22.04 with libwebkit2gtk-4.1, rust-cache, setup-node with an npm cache, and `tauri-action@v1` with `contents: write` ([Tauri v2 pipelines](https://v2.tauri.app/distribute/pipelines/github/)). No official GitHub page quotes the banner text itself.

**Decision for AutoClip**
- Diagnose the failing run in this order:
  1. Confirm `conclusion: startup_failure` through the API.
  2. Fetch the workflow file at the triggering ref with `gh api .../contents/...?ref=`.
  3. Run actionlint on that copy.
  4. Check that every `uses:` reference exists and that `permissions` are sufficient.
  5. Read the run-page annotation.
  6. Re-run once only after that.
- Remove any `secrets`/`env`/`matrix`/`hashFiles` from job-level `if:`. Set `HAS_KEY: ${{ secrets.KEY != '' }}` in job `env` and test `env.HAS_KEY == 'true'` in a step `if:`.
- Add actionlint as a pre-commit hook and as the first CI job.
- Keep per-push CI on `ubuntu-latest` only (pytest, Node, `cargo check`), with `paths:` filters, cancel-in-progress and caches. Build Windows Tauri only on tags, `workflow_dispatch` or nightly. Avoid macOS.

## 5. Translate Chinese log strings by character tokens, never by AST byte offsets

**Why `ast` offsets corrupt lines.** Python's `ast` records `col_offset` as **UTF-8 byte offsets**. Each CJK character takes three bytes, so splicing source text with these offsets corrupts any line containing Chinese ([ast docs](https://docs.python.org/3/library/ast.html)).

**Safe ways to edit source.**
- `tokenize` columns "count Unicode code points", but `untokenize` does not preserve column positions ([tokenize docs](https://docs.python.org/3/library/tokenize.html)). Use tokenize positions to find strings and replace them by exact text; do not regenerate the file with `untokenize`.
- LibCST "preserves all whitespace and can be reprinted exactly" ([LibCST](https://libcst.readthedocs.io/en/latest/why_libcst.html)).

**Runtime translation.** Logging builds `message = msg % args` lazily, so `record.msg` keeps the raw template ([logging docs](https://docs.python.org/3/library/logging.html)). Filters may modify records or return new ones (3.12+). A record factory adds overhead to every log call and should be used only when a filter cannot do the job ([Logging Cookbook](https://docs.python.org/3/howto/logging-cookbook.html)). f-strings arrive already formatted, so a runtime catalog would need regex templates for them. Converting to `%`-style messages makes `record.msg` a stable lookup key. The risks of translating prompts and the details of 3.12 f-string tokens are reasoning only; neither is cited.

**Decision for AutoClip**
- Do a one-time source rewrite with LibCST (or tokenize positions with exact old→new replacement). Limit it to string arguments of `logger.*`/`logging.*` calls.
- Exclude LLM prompts, regexes that match Chinese text, test fixtures and UI strings.
- While rewriting, convert f-string log calls to `%`-style, then re-parse every file and run the test suite.
- Never splice source using `ast` `col_offset`.
- Optionally add a handler-level logging Filter with a `%`-template dictionary for leftover or third-party Chinese messages. It should pass unknown messages through untranslated and count the misses.

## 6. Sample the centre of each syllable by frame index; do not rerun failures

**Why the test flakes.** Karaoke timing in ASS has hard edges:

- `\k` durations are in **centiseconds** and switch colour instantly. `\K` and `\kf` sweep across the syllable, so a single-point colour check during a sweep sees a partial fill ([Aegisub ASS tags](https://aegisub.org/docs/latest/ass_tags/)).
- Durations add up from the line start ([Emby karaoke](https://emby.media/learn/articles/subtitles/rendering/fonts-typesetting/Subtitle-Karaoke.html)).
- An input `-ss` seeks to the nearest seek point before the position and then decodes and discards up to the exact time. An output `-ss` decodes and discards until the position ([ffmpeg docs](https://ffmpeg.org/ffmpeg.html)).

A check sampled close to a syllable boundary can therefore change result by one frame depending on rounding and seek behaviour. A timeout that counts as a test failure also turns machine load into failed assertions.

**What testing guidance says.** Fowler advises:

- quarantining non-deterministic tests with a cap on how many and for how long;
- never using bare sleeps;
- wrapping the system clock.

([Fowler](https://martinfowler.com/articles/nonDeterminism.html)). Google traced flakiness to concurrency, non-determinism and infrastructure ([Google 2017](https://testing.googleblog.com/2017/04/where-do-our-flaky-tests-come-from.html)). Commenters on Google's 2016 post warn that a real bug "can still succeed 4 out of 5 times" under reruns ([Google 2016](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html)). pytest-rerunfailures does not re-run fixtures scoped to a class or wider, and it conflicts with `--pdb` and `flaky` ([pytest-rerunfailures](https://pypi.org/project/pytest-rerunfailures/)). How libass rounds frame time to centisecond boundaries is undocumented.

**Decision for AutoClip**
- In the test, compute each syllable's [t0,t1) window from the line start plus cumulative `\k` values. Sample the frame index `round(((t0+t1)/2)*fps)` and assert that it lies at least one frame inside the window.
- Extract that frame with `select=eq(n\,N)` (or `-ss` after `-i`). Assert the colour by ROI average with a colour-distance tolerance. For `\kf`, assert a fill-fraction range instead.
- Make test syllables at least 3 frames long and express tolerances as ±1 frame, never in milliseconds.
- Render tiny clips with `-threads 1`. Give the subprocess a generous timeout and report it as an infrastructure error, not an assertion failure. Mark the test `render`/`slow` and run it outside xdist.
- Do not use `--reruns`. If a quarantine is unavoidable, tie it to an issue with an expiry date, and pin the same ffmpeg/libass build locally and in CI.

## Conclusion

Four of the six fixes share one root cause: two systems, or two moments in time, each derive the same fact on their own and then drift apart. The facecam detector trusts geometry over the face. The preview and export each compute their own animation. The LLM's reply is matched by word text rather than by position. The karaoke test samples near boundaries that ffmpeg and libass may round differently. In each case the fix makes one deterministic fact canonical (a persistent face, a baked frame table, a word index, a syllable-centre frame index) and turns everything else into a check against it. The CI and log-translation items are simpler versions of the same lesson: lint the file GitHub actually compiles, and edit text using the units it is actually stored in.

The main gap is calibration. No vendor publishes facecam or emphasis algorithms, and no source benchmarks YuNet on stream webcams or LLM emphasis selection in Arabic or Russian. The thresholds above (35% persistence, 0.6/0.35 confidence bands, SSIM 0.98, about 8 highlights per minute) are therefore starting points. For 1.7.0, the lowest-cost proof is to run the new detector on the failing CS2 VOD with its debug preview PNG and to confirm that the karaoke test passes under parallel load before release.
