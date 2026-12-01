# Smart Vertical (9:16) Reframing and Tracking for AutoClip (2025-2026)

Scope: techniques and models a local-first Windows app (Python + ffmpeg, consumer NVIDIA GPU, CPU fallback, possibly sold commercially) can use to keep the important content in a 9:16 frame for gaming streams (facecam + HUD), 2-4 person podcasts and talking heads, with smooth camera motion. Researched 2026-11-24.

## Active speaker detection (ASD) beyond TalkNet/LoCoNet: accuracy, speed, licenses

### Takeaway
Light-ASD (CVPR 2023, MIT license, ~1M params, 94.1% mAP on AVA) is still the most practical shippable ASD model: roughly 1 mAP below the 2024-2026 state of the art (95.2-95.6%) but 20-30x smaller. Newer models (LR-ASD 2025, D2Stream Dec 2025, TalkNCE, AFs-Net) add little accuracy for a clipping app, and their code licenses are unverified.

### Cited Findings
- Light-ASD: about 1.0M params / 0.6 GFLOPs vs 22.5M / 2.6G for the previous SOTA, 94.1% mAP on the AVA-ActiveSpeaker validation set. Design: fewer input candidates, split 2D/3D convs, a GRU for cross-modal modelling. — [CVPR 2023 paper](https://openaccess.thecvf.com/content/CVPR2023/papers/Liao_A_Light_Weight_Model_for_Active_Speaker_Detection_CVPR_2023_paper.pdf); [arXiv 2303.04439](https://ar5iv.labs.arxiv.org/html/2303.04439)
- The Light-ASD repo is **MIT-licensed** and ships weights. It reports 94.06% mAP on AVA val and 81.1% average F1 on Columbia ASD (95.5% with TalkSet fine-tuned weights). It has a demo script (`Columbia_test.py`) that writes a video with the active speaker in a green box. The README gives no FPS claims and does not name the face detector. — [GitHub Junhua-Liao/Light-ASD](https://github.com/Junhua-Liao/Light-ASD)
- Comparison table from D2Stream (arXiv 2512.19130), AVA mAP / params / GFLOPs: TalkNet 92.3 / 15.7M / 0.51; Light-ASD 94.1 / 1.02M / 0.20; **LR-ASD (IJCV 2025) 94.5 / 0.84M / 0.51**; LoCoNet (2024) 95.2 / 34.3M; TalkNCE (2024) 95.5 / 34.3M; AFs-Net (ICASSP 2025) 95.4 / 18.9M / 2.6; SPELL+ 94.9 / 51.2M; GateFusion (2026) 95.0; LASER (2026) 95.4; **D2Stream 95.6 / 24.3M / 0.54**. (FLOPs for Light-ASD differ between sources: 0.6G in its own paper, 0.20 in this table.) — [D2Stream arXiv html](https://arxiv.org/html/2512.19130v2)
- LR-ASD (IJCV 2025) claims accuracy competitive with LoCoNet using 97.6% fewer params and 89.5% fewer FLOPs, plus SOTA cross-dataset results on Talkies, Columbia and RealVAD without fine-tuning. — [LR-ASD IJCV 2025 PDF](https://duanhaihan.github.io/publications/2025/IJCV2025.pdf)
- D2Stream says its code is public via an anonymised project page. No license is stated. — [D2Stream](https://arxiv.org/html/2512.19130v2)
- FabuLight-ASD (a Light-ASD follow-up) reports 94.3% mAP on the WASD dataset, vs 93.7% for Light-ASD (a different benchmark from AVA). — [arXiv 2411.13674](https://arxiv.org/html/2411.13674v2)
- All accuracy and efficiency numbers are self-reported by the authors. I found no independent same-hardware benchmark. — [search synthesis; see D2Stream table caveats](https://arxiv.org/html/2512.19130v2)

### Inferences
- Recommended default: Light-ASD (MIT) running on face tracks from a permissively licensed face detector. LR-ASD is a candidate upgrade if its repo license is permissive. With ~1M params, Light-ASD should run far faster than real time on any CUDA GPU and is plausibly usable on CPU for offline clipping. This is an inference from the FLOPs; no FPS figures were found.
- AVA is movie footage. Podcasts and talking heads (frontal, well-lit faces, clean audio) are an easier domain, so the ~1 mAP gap between Light-ASD and SOTA is unlikely to matter. Bigger wins will come from temporal smoothing of ASD scores (hysteresis, a minimum shot length) and from fusing with diarization (WhisperX/pyannote) when faces are small or turned away.
- For a 2-4 person podcast: run ASD per face track and smooth the scores over about 0.5-1 s windows. Switch only when another speaker leads for more than ~1 s, and use a 2-up or 3-up split layout when people overlap or talk fast. These are design heuristics, not sourced.

### Gaps
- Verified FPS or VRAM for Light-ASD, LR-ASD or D2Stream on consumer GPUs: none published.
- Licenses for LR-ASD, LoCoNet, TalkNCE, AFs-Net and D2Stream code and weights: not verified (TalkNet and LoCoNet are commonly MIT but were not checked this session).
- Several ASD weights are trained on AVA (YouTube movies). Whether training-data terms affect commercial use of the weights is unclear.

## Face/person detection and tracking; segmentation (SAM 2/3) and licenses

### Takeaway
Avoid Ultralytics YOLO (v8/v11) in a commercial closed-source app: it is AGPL-3.0, and community YOLO-face weights often add non-commercial data restrictions. Permissive stack: YuNet (MIT, CPU-fast) or MediaPipe face detection for faces; RF-DETR N/S (Apache 2.0) or D-FINE (reportedly Apache 2.0) for persons; ByteTrack (MIT) via Roboflow `trackers` (Apache 2.0). InsightFace model packs (buffalo_l, SCRFD weights) are non-commercial. SAM 3 is under Meta's custom SAM License, which allows commercial use with conditions.

### Cited Findings
- YOLO11 is AGPL-3.0. Commercial closed use needs an Ultralytics Enterprise license, or Roboflow as an authorised licensor. — [Roboflow YOLO11 license page](https://roboflow.com/model-licenses/yolo11); [Roboflow: why AGPL is a risk](https://blog.roboflow.com/why-agpl-3-0-is-a-risk-for-computer-vision-teams/)
- Community YOLO-face weights: an example HF face model is AGPL code and weights, with training data under CC BY-NC-ND 4.0. WIDER FACE terms are non-commercial research. InsightFace buffalo_l ONNX models are "non-commercial research only". — [HF Banaxi-Tech/face-model card](https://huggingface.co/Banaxi-Tech/face-model)
- YuNet (OpenCV Zoo): MIT license, ~75,856 params, "millisecond-level". WIDER Face val AP easy/medium/hard 0.834/0.824/0.708. One anecdotal CPU timing: ~11.6 ms/image vs ~1051 ms for RetinaFace. OpenCV DNN needs a fixed input shape for the latest version. — [OpenCV Zoo YuNet model card](https://huggingface.co/opencv/face_detection_yunet); [YuNet paper (MIR 2023)](https://link.springer.com/content/pdf/10.1007/s11633-023-1423-y.pdf); [dev.to benchmark](https://dev.to/kiarina/high-speed-face-detection-and-scale-invariance-with-opencv-yunet-4m7f)
- RF-DETR: Nano/Small/Medium/Large are Apache 2.0. Atto/Femto/Pico/XL/2XL fall under the Platform Model License 1.0, which requires a Roboflow plan. Code and weights were first released in March 2025. — [Roboflow RF-DETR license page](https://roboflow.com/model-licenses/rf-detr); [Roboflow blog: RF-DETR free commercially](https://blog.roboflow.com/rf-detr-is-free-to-use-commercially/)
- D-FINE N/S are listed as Apache 2.0 in third-party benchmark tables. This is secondary evidence only. — [rf-detr README mirror](https://github.com/Boulaouaney/rf-detr)
- ByteTrack is MIT, with commercial use permitted. The Roboflow `trackers` package (Apache 2.0) implements SORT and ByteTrack, with BoT-SORT/OC-SORT in development. Docs show an RF-DETR + ByteTrack quickstart. — [Roboflow ByteTrack page](https://playground.roboflow.com/models/bytedance/bytetrack); [trackers on PyPI](https://pypi.org/project/trackers/2.2.0/); [trackers docs](https://trackers.roboflow.com/develop/details/)
- SAM 3 (Nov 2025): Meta's custom "SAM License". It is not Apache, but it is royalty-free and allows commercial use. Conditions: pass the license on when redistributing; no military, weapons or espionage use; the license terminates if you sue Meta over IP. SAM and SAM 2 were Apache 2.0. The SAM 3 tracker reuses SAM 2's memory bank. Latency scales with object count ("near real-time" for ~5 objects, on datacenter GPUs; ~30 ms per image with 100+ objects on an H200). — [Roboflow SAM 3 license page](https://roboflow.com/model-licenses/segment-anything-3); [SAM 3 paper arXiv 2511.16719](https://arxiv.org/html/2511.16719v2); [facebookresearch/sam3](https://github.com/facebookresearch/sam3)

### Inferences
- Pipeline suggestion: run a face detector (YuNet on CPU, or a GPU detector) at 5-10 fps on downscaled frames, then IoU/ByteTrack association to get face tracks, then Light-ASD on 112x112 face crops plus audio. Person detection (RF-DETR-N) is only needed as a fallback when faces are not visible (back turned, gameplay characters).
- SAM 2.1/SAM 3 is overkill for reframing. Its value is cutting out the streamer from a facecam for "floating head over gameplay" layouts. A cheaper alternative is a portrait matting or segmentation model on the facecam rectangle only (not researched here). SAM 3 VRAM on 8-12 GB consumer cards is unverified; use the small/tiny SAM 2.1 checkpoints (Apache 2.0) for video if needed.
- MediaPipe (Apache 2.0, widely known) BlazeFace is an alternative face detector, but its license was not verified in this session.

### Gaps
- No VRAM or real-time-factor figures were found for SAM 2.1/SAM 3 on consumer GPUs.
- SCRFD code (InsightFace repo) vs weights license: code is believed MIT and model packs non-commercial, but only the buffalo_l restriction was confirmed.
- RT-DETR/RT-DETRv2 and YOLOX licenses (believed Apache 2.0) were not verified this session.
- BoT-SORT original repo license was not verified.

## Saliency and "where to look" for gameplay; AutoFlip approach; HUD/minimap detection

### Takeaway
Google AutoFlip's design (buffer a whole scene, detect weighted signals, choose stationary/pan/track per scene, fit a smooth path) remains the reference architecture. The pyautoflip (MIT) reimplementation adds UNISAL saliency and split layouts. For gameplay, generic video saliency models (ViNet-S, TinyHD) are fast but trained on natural video. No gaming-specific saliency dataset or HUD detector was found, so gameplay reframing should rely on layout heuristics (fixed regions) rather than per-frame saliency.

### Cited Findings
- AutoFlip: buffers video until a scene is complete before deciding. Scene cuts come from colour-histogram comparison. Each detected object type gets a weight. Per scene it picks stationary, panning or tracking. Raw boxes jitter, so it fits a smooth low-degree polynomial path by minimising residuals (Euclidean norm). It is built on MediaPipe, and the docs note it only works with OpenCV 3. — [Google Research blog](https://research.google/blog/autoflip-an-open-source-framework-for-intelligent-video-reframing/); [MediaPipe AutoFlip docs](https://chuoling.github.io/mediapipe/solutions/autoflip.html)
- pyautoflip (PyPI, MIT, Python 3.10+, FFmpeg): reimplements AutoFlip with UNISAL saliency, face detection, per-scene motion classification and trajectory smoothing. It switches to a two-panel split when two faces are too far apart for one crop. — [pyautoflip PyPI](https://pypi.org/project/pyautoflip/)
- AI-Youtube-Shorts-Generator (SamurAIGPT): Haar-cascade static face-centred 9:16 crop, with a motion-tracking fallback when no face is found. This is an example of the naive baseline. — [docs](https://www.mintlify.com/SamurAIGPT/AI-Youtube-Shorts-Generator/features/smart-cropping)
- ViNet-S (Feb 2025): ~9.5M params, 36 MB, reported >1000 fps, SOTA on visual-only and audio-visual saliency datasets (as an ensemble with ViNet-A). TMFI-Net is ~61M params / 234 MB. — [arXiv 2502.00397](https://arxiv.org/abs/2502.00397v1)
- TinyHD: an efficient video saliency model (DHF1K, UCF-Sports, Hollywood2). — [arXiv 2301.04619](https://arxiv.org/pdf/2301.04619)
- OpusClip's gameplay guidance concedes that auto-crop can miss the kill feed or minimap, and tells users to double-click and set framing by hand. — [OpusClip gaming editor](https://www.opus.pro/tools/gaming-video-editor)

### Inferences
- For gameplay, do not pan a 9:16 window around a 16:9 game frame: HUD elements (minimap, killfeed, health) sit in the corners and get cut. A better default is a stacked layout (facecam top ~30-40%, gameplay bottom ~60-70%, cropped to the centre with a mild zoom), as the vendors do. Optional "HUD panels" can be user-defined rectangles saved per game or per streamer profile.
- Cheap per-frame "action" signals for gameplay: frame-difference or optical-flow magnitude (OpenCV Farneback/DIS, CPU-capable) to bias the crop horizontally. Static-pixel masks (pixels with near-zero temporal variance over a scene) identify HUD and overlays. OCR (e.g. PaddleOCR) on the killfeed region can detect events for highlight scoring rather than framing. None of this is sourced; it is engineering inference.
- UNISAL/ViNet-S saliency can be a CPU/GPU-cheap tie-breaker for non-face content, such as B-roll and screen shares.

### Gaps
- No public gaming-saliency dataset or pretrained HUD/minimap/killfeed detector was found in 2024-2026 sources.
- UNISAL and ViNet code and weights licenses were not verified.

## Facecam detection, split-screen, picture-in-picture and blur-fill layouts

### Takeaway
No off-the-shelf open-source facecam-rectangle detector exists. Build one: find a persistent axis-aligned rectangle (strong static edges across sampled frames) that contains a tracked face, then use stacked layouts (cam top / gameplay bottom). Vendors use a ~30/70 split and per-region (panel-bounded) face crops.

### Cited Findings
- OpusClip "Gameplay" layout: 30% speaker view on top, 70% gameplay below. — [OpusClip gaming editor](https://www.opus.pro/tools/gaming-video-editor)
- OpusClip claims it segments the frame into regions (panels) before running face detection, so face crops are bounded by their panel and cannot straddle two participants. It treats shared screens and graphics as content, and removes source lower-thirds in favour of its own captions. — [OpusClip Reframe Benchmark (vendor blog)](https://www.opus.pro/blog/the-reframe-benchmark)
- Edge-based screen-region detection (grayscale, keep strongest edges, group into candidate rectangles) is a documented approach. ffmpeg `edgedetect` can visualise candidate borders. — [mVideoCast paper arXiv 1011.2538](https://ar5iv.arxiv.org/html/1011.2538); [Transloadit edgedetect demo](https://transloadit.com/demos/video-encoding/detect-video-edges/)
- pyautoflip already implements a two-panel split when faces are too far apart. — [pyautoflip](https://pypi.org/project/pyautoflip/)

### Inferences
- Facecam detection algorithm (design, unsourced):
  1. Sample about 30-60 frames across the clip.
  2. Compute a per-pixel temporal median and variance plus Canny edges. Keep lines found by Hough that persist in more than 80% of frames.
  3. Form axis-aligned rectangles 8-35% of the frame area near the corners.
  4. Accept a rectangle if a face track sits inside it for most frames, and if the inside has camera-like statistics (motion, skin tones) that differ from the outside.
  5. Fall back to the face bounding box expanded about 2.5x when there is no border (borderless or chroma-keyed cams).
  6. Cache the result per streamer and source and let the user drag-correct it.
- Layout set to offer: (a) full-frame tracked crop for talking heads; (b) cam top / gameplay bottom; (c) 2-up or 3-up stacked speakers for podcasts; (d) the full 16:9 frame fitted to width with a blurred, scaled copy behind it ("blur-fill"); ffmpeg `split -> scale+boxblur -> overlay` is the standard filter graph; (e) PiP, with a facecam bubble over gameplay.
- Per-clip layout consistency matters (see user complaints below): choose the layout per scene, not per frame, and keep it stable across adjacent clips from the same source.

### Gaps
- No academic or open-source evaluation of facecam-rectangle detection accuracy was found.
- How Klap, Vizard and Choppity detect facecams internally is undocumented publicly.

## Camera path smoothing: One Euro, Kalman, L1-optimal paths, dead zones, cut vs pan

### Takeaway
Because clipping is offline, use AutoFlip and Grundmann-style global path optimisation per scene (constant, linear or parabolic segments, i.e. L1-minimised derivatives) rather than purely causal filters. Use the One Euro filter for any live preview. Add a dead zone and hard cuts on speaker change instead of long pans.

### Cited Findings
- Grundmann, Kwatra, Essa (CVPR 2011, Google), "Auto-Directed Video Stabilization with Robust L1 Optimal Camera Paths": the path is composed of constant, linear and parabolic segments "mimicking professional cinematographers". It is solved with linear programming that minimises the 1st, 2nd and 3rd derivatives, with constraints that allow retargeting (the crop window must contain salient content). A public implementation exists. — [Google Research pub](https://research.google/pubs/auto-directed-video-stabilization-with-robust-l1-optimal-camera-paths/); [paper PDF](https://sites.cc.gatech.edu/cpl/projects/videostabilization/stabilization.pdf); [GitHub implementation](https://github.com/n5596/Auto-Directed-Video-Stabilization-with-Robust-L1-Optimal-Camera-Paths)
- AutoFlip fits a smooth low-degree polynomial path to the boxes per scene, and picks a stationary path when possible. — [Google Research blog](https://research.google/blog/autoflip-an-open-source-framework-for-intelligent-video-reframing/)
- One Euro filter tuning (from the author): set beta=0 and min_cutoff to about 1 Hz. If there is jitter at low speed, decrease min_cutoff; if there is lag at high speed, increase beta. The paper targets low jitter with lag below ~60 ms. NVIDIA DeepStream ships an implementation. — [1€ filter page (Casiez)](https://cristal.univ-lille.fr/~casiez/1euro); [NVIDIA DeepStream OneEuroFilter](https://docs.nvidia.com/metropolis/deepstream/9.0/sdk-api/classOneEuroFilter.html)

### Inferences
- Recommended offline algorithm per scene (design):
  1. Compute a per-frame target x-centre from the weighted face, ASD and saliency signals.
  2. If the target's range in the scene fits inside about 15% of the crop width, use a **static** crop (AutoFlip "stationary").
  3. Otherwise solve an L1 (or L2 + L1) problem: minimise |x−target| (with a dead-zone hinge so small deviations cost nothing) + λ1|Δx| + λ2|Δ²x| + λ3|Δ³x|, with box constraints keeping the face inside the window. cvxpy/OSQP or scipy linprog work on CPU.
  4. On active-speaker change with a large displacement, insert a **hard cut** (only when the last cut was more than ~1.5-2 s earlier) instead of a whip pan. Use a smooth eased pan only for small moves.
- A Kalman/RTS smoother (forward-backward) is a simpler alternative to LP with good results offline. One Euro is causal, so it lags; use it only for real-time preview.
- Crop height: keep a fixed zoom per scene. Zoom changes read as unprofessional unless they are deliberate punch-ins tied to emphasis.

### Gaps
- No 2024-2026 paper specifically on smoothing for 16:9→9:16 social reframing was found. Recommendations rely on the 2011 stabilisation literature and AutoFlip (2020).
- No sourced numeric thresholds for dead zones or minimum shot duration; the values above are heuristics to tune.

## How OpusClip, Vizard, Klap, Choppity do reframing, and user complaints

### Takeaway
Vendors converge on layout templates (single speaker, split, gameplay 30/70, screen share) plus ASD-driven face tracking and manual override. The dominant complaints are: wrong speaker framed, second speaker not detected in split layouts, inconsistent crops across clips from the same video, and missed HUD elements in gaming.

### Cited Findings
- OpusClip self-published "Reframe Benchmark": 301 tests vs Klap, Vizard, Veed, Submagic, Descript and Riverside, on webinar/news/livestream sources. An LLM-style judge scores 0-3 on Active Speaker Focus (35%), Information Capture (30%) and Layout Aesthetics (35%). News scores: OpusClip 2.59, Klap 2.32, Riverside 1.41. This is vendor-run and not independent. — [OpusClip blog](https://www.opus.pro/blog/the-reframe-benchmark)
- Failure modes OpusClip lists: cropping to the listener instead of the speaker; cropping out charts or slides; locking one region for the whole clip while webinar layouts change; crops bleeding across panel edges (half of two people); cutting through lower-third chyrons; framing going stale in long livestreams. — [OpusClip blog](https://www.opus.pro/blog/the-reframe-benchmark)
- User complaints: "framing is normally wrong", and the split screen does not detect the second speaker (Product Hunt review). — [Product Hunt OpusClip reviews](https://www.producthunt.com/products/opus-clip/reviews)
- A feature request reports inconsistent cropping across clips from the same video, causing manual fix work. — [OpusClip Canny](https://opusclip.canny.io/feature-requests/p/inconsistent-cropping-across-clips-from-the-same-video-causes-manual-fix-workloa)
- OpusClip's remedies: choose the reframing layout in the Brand Template before processing; refine manually afterward; enable face tracking. — [OpusClip help: layout & reframing](https://help.opus.pro/docs/article/layout-and-reframing.md); [How to enable face tracking](https://help.opus.pro/docs/article/how-to-enable-face-tracking)
- Third-party guidance (from a competitor, Cut.pro): auto reframe will sometimes get it wrong, so let AI reframe everything, then fix only the bad clips. — [cut.pro blog](https://cut.pro/en/blog/auto-reframe-vertical-clips-2026)

### Inferences
- AutoClip differentiators worth building:
  - panel/region segmentation before face detection;
  - a per-source "layout memory", so the same streamer or podcast keeps a consistent layout and facecam rectangle across all clips;
  - fast manual override of keyframes on the timeline;
  - a reframing confidence score that flags low-confidence clips for review.
- Choppity's and Vizard's internals are undocumented. Treat their behaviour as similar to OpusClip's (layout templates + face/speaker tracking) unless tested.

### Gaps
- No independent, systematic benchmark of reframe quality across vendors was found. The only benchmark is OpusClip's own.
- No specific public documentation was found for Klap, Vizard or Choppity reframing algorithms, or for complaint volumes about them.
