# Facecam Region Detection in Gaming-Stream VODs (frameless corner cams)

Context: the app already ships YuNet (`cv2.FaceDetectorYN`) and an edge/rectangle detector. On a CS2 VOD the cam sits frameless at roughly x 0-0.27, y 0-0.36, and the rectangle detector picks the chat panel instead. The rest of these notes favour a **face-anchored** pipeline. The best public reference implementation found is `Ethmaster400/Twitch-Clipper/claud/facecam.py`. It solves exactly the frameless-corner case using a motion-step border search plus snapping to the frame edge, with CPU only and no extra dependencies.

## Q1. Face detection + temporal stability (YuNet settings, sampling, clustering, size heuristics)

### Takeaway
Sample about 12-16 frames spread across the clip (skip the first and last 5%). Run YuNet at an analysis width of about 960 px with score_threshold 0.6. Keep the face that appears in the same place (centre within 0.5 x face width, size ratio 0.6-1.6) in at least 35% of frames, with a minimum of 3. Reject faces taller than 40% of the frame height, because that means a full-screen camera (IRL) rather than an overlay. Faces of game characters come and go, so the persistence test filters them out.

### Cited Findings
- YuNet in opencv_zoo: the model "can detect faces between around 10x10 to 300x300" pixels because of how it was trained. The default model is now `face_detection_yunet_2026may.onnx`, which has dynamic input height and width. The older `2023mar.onnx` has a fixed input shape and needs `setInputSize`. There are int8 and block-quantized variants with nearly the same accuracy. Reported WIDER Face AP is 0.884 / 0.866 / 0.750 (easy / medium / hard), and the intro gives a different set (0.834 / 0.824 / 0.708) — [opencv_zoo YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet)
- Defaults in the opencv_zoo wrapper `yunet.py`: `inputSize=[320,320], confThreshold=0.6, nmsThreshold=0.3, topK=5000`. The demo CLI uses `--conf_threshold 0.9`. Before `detect()` you call `setInputSize([w, h])` with the actual frame size — [yunet.py](https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/yunet.py); [demo.py](https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/demo.py)
- Twitch-Clipper (open source, YuNet 2023mar) works as follows:
  - **Sampling:** `ANALYSIS_WIDTH=960`. It samples 16 frames at `np.linspace(total*0.05, total*0.95, n)` and uses `score_threshold=0.6`.
  - **Persistence:** each detection is tried as a "seed". Detections in other frames count as hits when the centre distance is under `0.5*seed_w` and the width ratio is in (0.6, 1.6). The seed with the most distinct frames wins, and it needs at least `max(3, ceil(0.35*n))` frames. The output is the median box.
  - **Size gate:** a face taller than `0.4*frame_h` is treated as a full-screen camera, not an overlay.
  - [facecam.py](https://raw.githubusercontent.com/Ethmaster400/Twitch-Clipper/HEAD/claud/facecam.py); [README](https://github.com/Ethmaster400/Twitch-Clipper)
- Clipping-bot (open source, YuNet) uses different rules:
  - **Detector and filters:** `score_threshold=0.6, nms=0.3`. It keeps detections with conf >= 0.65 and face height >= 4.5% of frame height.
  - **Clustering:** greedy clustering of face centres with `max_dist=0.08` (normalized).
  - **Facecam test:** a cluster qualifies when it has 3 or more members, median area <= 12% of the frame, centre std < 0.04 in x and y, and its centre is "near an edge" (cx < 0.35 or > 0.65, or cy < 0.35 or > 0.65).
  - **Sampling:** 12 frames.
  - [detect.py](https://raw.githubusercontent.com/vijayavenkatesh975/Clipping-bot/HEAD/detect.py); [repo](https://github.com/vijayavenkatesh975/Clipping-bot)
- Other hobby projects use Haar cascades and need "a reasonably lit, frontal face and a stable facecam position" (cliptok-ai), or assume "a fixed webcam with only one face" (TwitchClip2Vertical) — [cliptok-ai](https://github.com/F1DF1SFD/cliptok-ai); [TwitchClip2Vertical](https://github.com/gantoin/TwitchClip2Vertical)

### Inferences
- **Small faces:** for the CS2 case at 1080p, the cam is about 518x389 px, so the face is probably about 100-180 px. That is well inside YuNet's 10-300 px range at full resolution or at 960 px width. Do **not** downscale to 320x320: the face would shrink to about 30 px and recall drops. At 4K, downscale to about 960-1280 px wide so the face stays at or below 300 px.
- **Thresholds:** use 0.6 for detection, then require persistence; this is better than a high single-frame threshold of 0.9. Webcam faces are often low-light, side-lit or partly hidden by a headset, so a 0.9 threshold would cut recall.
- **False positives on game characters:** CS2 player models and agent portraits move or appear only briefly, so they fail the persistence test. Static HUD portraits (for example kill-feed avatars and scoreboard pictures) can persist. Add two guards: the face box must show some motion inside it (a real webcam face has nonzero temporal variance), and landmark geometry must be plausible (YuNet returns 5 landmarks).
- **Corner prior:** add a soft prior, not a hard one. Clipping-bot's hard `is_edge` rule would accept a top-left cam (centre about 0.13, 0.18).

### Gaps
- I found no published per-domain benchmark of YuNet on stream webcams or game characters, so false-positive rates are unknown.
- I could not fetch the OpenCV `FaceDetectorYN` C++ docs page (HTTP 403). Signature defaults above come from the opencv_zoo wrapper instead.

## Q2. Expanding the face box into the full cam rectangle with no border

### Takeaway
Start with a prior box around the face. The face is about 1/3 of the cam height and a bit above centre, and the cam is about 3:2. Then refine each side using a **temporal motion map**: the mean of |frame[i+1] - frame[i]| over the widely spaced samples. Search the column and row profiles for a step from high motion (gameplay) to low motion (cam). If a side has no step, snap it to the frame edge when the gap between the prior and the edge is "still", or when the prior is within 8% of the edge. This is exactly what fixes frameless corner cams.

### Cited Findings
- Twitch-Clipper algorithm — [facecam.py](https://raw.githubusercontent.com/Ethmaster400/Twitch-Clipper/HEAD/claud/facecam.py):
  - **Prior box:** `cam_h = 3.0*face_h`, `cam_w = 1.5*cam_h`, `top = face_cy - 0.42*cam_h`, clamped to the frame.
  - **Motion map:** `motion = mean(|diff(stack of gray samples)|)`. `gameplay_motion = median(motion)`.
  - **Left/right search:** column profile = median of motion over rows `[fy-0.3fh, fy+1.3fh]`. Left border is searched in `[left-0.5*span, fx-0.1fw)` and right in `[fx+1.1fw, right+0.5*span]`.
  - **Top/bottom search:** row profile = median over the refined columns, inset by 10%.
  - **Step test (`_find_step`):** compare 12-px strips on either side. Accept a step if `inside < 0.6*outside` and `outside - inside >= 8` (grey levels), keeping the largest step.
  - **Fallback when no step is found:** snap to the frame edge if `|estimate - edge| < 0.08*dim`, or if `mean(profile between estimate and edge) < 0.6*gameplay_motion`. Otherwise keep the estimate.
  - **Rejections:** reject if the box does not contain the face, or if it covers more than 50% of the frame.
- README summary of the same logic: borders are found "where the picture changes from still (webcam) to moving (gameplay)". A side without a visible border, such as a corner cam, is extended to the frame edge — [Twitch-Clipper README](https://github.com/Ethmaster400/Twitch-Clipper)
- Clipping-bot does not search for borders. It builds a fixed-aspect crop around the face, with height `max(1.9*face_h, 0.16*H)` at aspect 1080/640, centred horizontally and clamped. This is a "good-enough framing" approach, not true cam-boundary recovery — [detect.py](https://raw.githubusercontent.com/vijayavenkatesh975/Clipping-bot/HEAD/detect.py)
- Static-overlay and logo-detection research and patents use the same signals:
  - per-pixel temporal stability or variance;
  - **edge persistence**, where for example about 70% of mask edge pixels must survive from frame t-1 to t ([EUSIPCO 2009](https://new.eurasip.org/Proceedings/Eusipco/Eusipco2009/contents/papers/1569186727.pdf));
  - variance masks, because edge persistence alone says nothing about region interiors ([US 2010/0166257](https://patents.justia.com/patent/20100166257));
  - motion estimation to separate static from moving regions ([US8396302B2](https://patents.google.com/patent/US8396302B2/en)).

### Inferences
Implementation recipe for the CS2 case. Everything uses OpenCV and NumPy only.
1. **Use enough temporal spread.** Take 16-32 frames spread over at least 60 s of VOD where possible, not consecutive frames. CS2 gameplay changes almost completely between distant samples (camera turns, round changes). The cam background (wall, chair, lights) stays nearly pixel-identical apart from the person.
   - Compute `motion` on blurred grey frames (GaussianBlur 5x5) to suppress compression noise.
   - Also compute a per-pixel **median absolute deviation** across samples. This is more robust than the mean diff when a few frames are scene cuts or replays.
2. **Expect the cam interior to be mixed.** The person moves, so the face and torso area shows moderate motion, while the background is near 0. That is why Twitch-Clipper takes the row and column profiles as *medians* over a band and compares them against the gameplay median.
3. **Snap to edges, which is key for top-left frameless cams.**
   - The left and top sides will find no step because the cam touches the frame edge, so they snap to 0.
   - The right and bottom sides find the still-to-moving step at about x=0.27 and y=0.36.
   - If the stream has a thin static HUD strip next to the cam (for example the CS2 radar, which sits top-left in many configs), it may be included in the cam. Guard against this with colour discontinuity (step 4) and an aspect check (cam aspect usually between 1.2 and 1.9).
4. **Optional colour/texture refinement.** At each candidate border, compare HSV histograms (`cv2.compareHist`, Bhattacharyya) of a strip just inside and just outside, using the median frame. Also compare Sobel-x/Sobel-y magnitude on the temporal *median* image. A real cam edge often shows a sharp static gradient line even without a frame, because of the cut between the webcam image and the game.
5. **Hough/line edges only as a bonus.** On the temporal-median image, `cv2.Canny` plus `cv2.HoughLinesP` that finds long horizontal or vertical lines near the motion-step position raises confidence. Do not rely on it alone: frameless cams often have no line.
6. **Fallback.** If border refinement fails but a persistent face exists, use the face-prior box (3x face height, 3:2) clamped to the nearest corner. It is still far better than picking the chat panel.

### Gaps
- I found no academic paper specifically on webcam-overlay segmentation in game streams. The method above comes from open-source code and logo-detection literature.
- Twitch-Clipper's step thresholds (`8` grey levels, `0.6` ratio, 12-px strips) are tuned by its author at 960 px width. I found no validation data for them.

## Q3. Rejecting chat panels and other overlays

### Takeaway
The current failure (it picks the chat area) is structural: a pure rectangle or edge detector cannot tell a chat box from a cam. Fix it by **requiring a persistent face inside any candidate**: no face, no cam. Then add text and scroll penalties for the remaining ambiguous cases.

### Cited Findings
- Both open-source implementations are face-anchored. They never return a region that does not contain the persistent face, and Twitch-Clipper explicitly returns None unless the box contains the face — [facecam.py](https://raw.githubusercontent.com/Ethmaster400/Twitch-Clipper/HEAD/claud/facecam.py); [detect.py](https://raw.githubusercontent.com/vijayavenkatesh975/Clipping-bot/HEAD/detect.py)
- Static-overlay detectors use temporal stability and edge persistence. A chat panel's frame and background are static, while its text area changes. That pattern resembles a logo or overlay, not a camera — [US8396302B2](https://patents.google.com/patent/US8396302B2/en); [EUSIPCO 2009](https://new.eurasip.org/Proceedings/Eusipco/Eusipco2009/contents/papers/1569186727.pdf)
- Classic text-region detectors are available in OpenCV, with caveats:
  - MSER is in core OpenCV (`cv2.MSER_create`).
  - ER filters and SWT (`detectTextSWT`) are in the contrib `text` module, so they may **not** be in a plain `opencv-python` install. The ER filters also need trained classifier XMLs.
  - Edge-enhanced MSER, which prunes regions with Canny and geometric checks, is a known classical approach.
  - [OpenCV text module](https://docs.opencv.org/4.x/d8/de7/namespacecv_1_1text.html); [Edge-enhanced MSER, ICIP 2011](https://projet.liris.cnrs.fr/imagine/pub/proceedings/ICIP-2011/papers/1569404723.pdf)

### Inferences
These are cheap features that need no new installs.
- **Text density:** on the temporal-median grey image, compute `MORPH_GRADIENT` (3x3), Otsu threshold, then `MORPH_CLOSE` with a wide horizontal kernel (for example 15x3). Then take connected components. Many short, wide components (aspect > 3, height 8-30 px at 1080p) laid out in regular left-aligned rows means text, so penalize the candidate heavily. `cv2.MSER_create` plus geometric filters is an alternative.
- **Scroll signature:** for each candidate, run `cv2.phaseCorrelate` between consecutive *closely spaced* frames (for example 0.5-1 s apart).
  - Chat shows a pure **vertical translation** with a high response peak (lines scroll up).
  - A webcam shows non-rigid local motion with a low peak.
  - Gameplay shows large or global motion.
- **Motion layout:**
  - Chat: a static background with changes concentrated in text rows, and the change is often at the bottom (new messages) or affects all rows at once (scroll).
  - Cam: a still background ring around a moving blob of skin and hair.
  - You can measure this with the spatial distribution of the motion map: chat motion is spread across rows, while cam motion is centred on the face.
- **Skin and face prior:** a cam region contains a YuNet face in at least 35% of samples. Chat may contain small emotes or avatars, but these are tiny (under 4.5% of frame height, which Clipping-bot's size gate already filters) and usually do not persist in one location as chat scrolls.
- **Location prior:** chat is usually tall and narrow, on the right or left side, with aspect height/width > 1.2. Cams are usually landscape 4:3 to 16:9. Penalize portrait-shaped candidates unless a face is clearly present.

### Gaps
- I found no published dataset or benchmark for chat-panel detection in stream VODs.

## Q4. What commercial tools and open source publicly say

### Takeaway
Commercial tools market "AI detects your facecam". Their public docs, though, mostly describe **template or manual layout** workflows: a saved layout, dragging a split line, or selecting the facecam area. Manual override is standard everywhere. Open-source projects that do this (YuNet + persistence) all expose a manual `facecam: [x,y,w,h]` override.

### Cited Findings
- **Opus Clip:** the gamers page says the AI can detect your facecam and gameplay separately and arrange them top and bottom ([opus.pro/for-gamers](https://opus.pro/for-gamers)). The help centre describes layout selection (Fill, PiP, Split) and per-scene relayout. On the free plan the AI picks layouts automatically, and occasional split-screen output is "not a bug" ([Opus help: layout and reframing](https://help.opus.pro/docs/article/layout-and-reframing)). The help centre does not document a facecam-box editor or the detection method.
- **Eklipse:** marketing says it identifies display assets such as the facecam and HUD and fits them into vertical frames ([search summary of Eklipse feature pages](https://eklipse.gg/features/voice-command/)).
  - Its help centre describes a **manual** workflow: set up the facecam position and gameplay crop in Eklipse Studio, save it as a "Saved Template", then apply it clip by clip. Bulk-apply to all clips is "not currently available" ([Eklipse help](https://eklipse.gg/help/how-to-resolve-template-slider-or-facecam-issues)).
  - An Eklipse tutorial tells game streamers to "select your facecam area" in the crop step ([Eklipse blog](https://blog.eklipse.gg/beginner-guide-2/how-to-crop-a-video-on-tiktok.html)).
- **StreamLadder:** the homepage lists "AI Reframing" and says "templates and AI do the heavy lifting", with no statement about facecam auto-detection ([streamladder.com](https://streamladder.com/)). A third-party guide describes it as split-screen templates for streamers ([clypse.ai guide](https://clypse.ai/blog/how-to-make-vertical-gaming-clips-facecam-2026)).
- **Vizard:** its agent page describes stacking "the facecam over the game rather than cropping one away", driven by the user's typed instruction. It notes that a small corner facecam "limits how much there is to work with" ([Vizard how-to](https://agent.vizard.ai/how-to/cut-gaming-highlights-that-keep-your-facecam-in-shot.html)).
- **Twitch's native vertical clips:** according to a third-party summary of Twitch Help, Twitch's automatic crop detects where the camera and gameplay sit and suggests a crop, then reuses your saved layout for later clips. Manual control is Edit Layout, then Stacked, then dragging the divider ([Oakgen summary](https://oakgen.ai/blog/facecam-gameplay-layout), citing [Twitch Help](https://help.twitch.tv/s/article/how-to-use-clips?language=en_US); I could not render the Twitch page directly).
- **Choppity:** claims its speaker tracking "detects your facecam" for vertical conversion. This is marketing only ([Choppity](https://www.choppity.com/tools/free-ai-clip-maker/ai-clip-maker-for-twitch)).
- **Open source:**
  - **Twitch-Clipper:** YuNet + persistence + motion-step borders. It has a manual `facecam: [x,y,w,h]` in config.yaml, `detect_facecam: false`, and a `detect --preview box.png` command for checking ([repo](https://github.com/Ethmaster400/Twitch-Clipper)).
  - **Clipping-bot:** YuNet clustering, with a `/facecam x,y,w,h` manual override ([repo](https://github.com/vijayavenkatesh975/Clipping-bot)).
  - Also: chand1012/twitch-tiktok-generator ([repo](https://github.com/chand1012/twitch-tiktok-generator)), sharkyclips ([repo](https://github.com/utkualsir/sharkyclips)), twitchytclips ([repo](https://github.com/Waldron18/twitchytclips)).
- I found no public Klap or Powder documentation on facecam detection in this search pass.

### Inferences
- The product pattern is: auto-detect once per streamer or channel, show a preview box, let the user drag or fix it, then **remember it as a per-channel template**. Twitch and Eklipse both save layouts. AutoClip should cache the confirmed cam rect per source channel or video and reuse it.

### Gaps
- No vendor discloses its detection algorithm. Klap and Powder had no findable facecam docs. Eklipse and StreamLadder auto-detect claims could not be verified from first-party help pages.

## Q5. Scoring, confidence, and when to fall back to manual

### Takeaway
Score each candidate as a weighted product of face persistence, border evidence, shape and corner priors, and a non-text check. Auto-apply only above a high threshold. Between thresholds, show the box pre-filled for confirmation. Below the low threshold, or with no persistent face, fall back to manual (or no-cam layout) and never guess the chat panel.

### Cited Findings
- Twitch-Clipper's hard gates are: persistence of at least max(3, 35% of samples); face height at most 0.4 x H; box contains the face; box area at most 50% of the frame; otherwise None. On None it falls back to a blurred full-frame layout, with manual config and a preview image for the user to check — [facecam.py](https://raw.githubusercontent.com/Ethmaster400/Twitch-Clipper/HEAD/claud/facecam.py); [README](https://github.com/Ethmaster400/Twitch-Clipper)
- Clipping-bot's gates are: at least 3 detections, area at most 12%, centre std < 0.04, near an edge; otherwise "Normal Mode" (no cam). It saves a preview with a "FACECAM DETECTED" rectangle — [detect.py](https://raw.githubusercontent.com/vijayavenkatesh975/Clipping-bot/HEAD/detect.py)

### Inferences
This is a proposed scoring scheme, not taken from any source.
- `P = frames_with_face / N`. Require P >= 0.35. Full score at P >= 0.7.
- `S = 1 - clamp(centre_std / (0.25*face_w))` for stability.
- `B` = the share of the 4 sides that are a detected still-to-moving step **or** snapped to a frame edge with a still gap. For top-left frameless cams you expect 2 steps and 2 snaps, so B = 1.
- `R` = shape prior:
  - aspect (w/h) in [1.2, 1.9] gives 1, falling off outside;
  - cam area between 3% and 25% of the frame;
  - face height / cam height between 0.2 and 0.5.
- `C` = corner or edge prior: 1 if the box touches 2 frame edges, 0.8 for 1 edge, 0.6 if floating.
- `T` = 1 - text_density_penalty - scroll_penalty.
- `score = P^0.5 * S * (0.5+0.5B) * R * C * T`.
- Decision bands:
  - **>= 0.6:** auto-apply.
  - **0.35-0.6:** auto-apply but flag "check facecam", and open the editor with the box pre-filled.
  - **< 0.35, or no persistent face:** use the manual drag box, a channel template, or the no-cam layout.
  - **Never** fall back to a non-face rectangle candidate (that is the current chat bug).
- **Persistence check over time:** run detection on 2-3 separate windows of the VOD (for example 10%, 50% and 90%) and require the rects to agree (IoU > 0.7). Streamers sometimes move or hide the cam between scenes. If they disagree, detect per clip rather than per VOD.
- **Debugging:** always produce a preview PNG with the rectangle drawn, as both reference projects do.

### Gaps
- None of the sources publish a calibrated confidence metric or precision/recall numbers, so the weights and bands above need tuning on the user's own VODs (including the failing CS2 file).
