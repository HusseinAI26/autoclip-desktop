# Automatic Highlight Detection and Virality/Engagement Prediction for Long-to-Short Clipping (2024-2026 state of the art)

Scope note: researched 2026-11-24. Budget-limited pass (~16 tool calls). Model VRAM and license figures are only stated where a source was read; everything else is listed under Gaps. "Older" marks pre-2024 work.

## 1. Academic papers, benchmarks, datasets, metrics and results

### Takeaway
The most relevant 2025 benchmark for "will this short clip hold viewers" is SnapUGC / VQualA 2025 (ICCV workshop): it predicts the 5-second continuation rate (ECR), and the winners were fine-tuned 7B video LLMs with audio. They reached about 0.71 SROCC, only modestly above a feature-based baseline (0.66). For "which part of a long video is the highlight", Mr.HiSum (YouTube "Most Replayed", CC BY 4.0) is the largest weakly supervised dataset. QVHighlights is the standard query-based benchmark, and specialist DETR models still match or beat video LLMs on it.

### Cited Findings
**SnapUGC / VQualA 2025 EVQA-SnapUGC (engagement prediction for short videos)**
- Dataset: 120,651 Snapchat Spotlight videos, 5-60 s long, each with more than 2,000 views. Split: 106,192 train, 6,000 val, 8,459 test. — [VQualA 2025 challenge report, arXiv 2509.02969](https://arxiv.org/html/2509.02969v1)
- The target metric is ECR (Engagement Continuation Rate), P(watch > 5 s), the share of viewers who watch at least 5 seconds. NAWP (normalized average watch percentage) correlates 0.928 with ECR. AWT (average watch time) is hard to compare across video durations. — [arXiv 2509.02969](https://arxiv.org/html/2509.02969v1)
- Final leaderboard (SROCC / PLCC):

  | Rank | Team | SROCC / PLCC | Approach |
  |---|---|---|---|
  | Co-1st | ECNU-SJTU | 0.707 / 0.714 | VideoLLaMA2 + Qwen2.5-VL ensemble, multimodal |
  | Co-1st | IMCL-DAMO | 0.696 / 0.702 | Qwen2.5-VL-7B + DOVER quality branch |
  | 3rd | HKUST-Cardiff-MI-BAAI | 0.677 / 0.684 | CLIP ViT, visual only |
  | – | EasyVQA | 0.664 / 0.671 | CLIP + BERT + BEATs audio + Transformer |
  | – | Baseline | 0.657 / 0.665 | Li et al. 2024 features |
  | – | Text-only XGBoost (brucelyu) | 0.441 | Below baseline |
  | – | Skywork-VL-Reward used as a judge (Rochester) | 0.449 | Below baseline |

  — [arXiv 2509.02969](https://arxiv.org/html/2509.02969v1)
- Challenge lessons: engagement is not the same as perceptual quality, and human quality (MOS) scores correlate poorly with popularity. Titles, descriptions and music carry signal. Multimodal fusion and ensembles were strongest. — [arXiv 2509.02969](https://arxiv.org/html/2509.02969v1)
- Winning method (Sun et al.): 8 uniformly sampled keyframes plus title and description go into VideoLLaMA2.1-7B-AV, which also gets the audio, and into Qwen2.5-VL-7B-Instruct.
  - VideoLLaMA2: hidden states are mean-pooled into a 2-layer MLP regression head trained with MSE. Score 0.691 SROCC / 0.701 PLCC.
  - Qwen2.5-VL: generating the score as tokens gave 0.665 / 0.662. An MLP head on its features did better (0.676 final).
  - 8 frames beat 5 frames. The audio-capable model beat the vision-only one by about 0.03.
  — [arXiv 2508.02516](https://arxiv.org/html/2508.02516v2)
- Original SnapUGC dataset paper with code: — [arXiv 2410.00289 / github dasongli1/SnapUGC_Engagement](https://arxiv.org/html/2410.00289v1); challenge page — [CodaLab 23005](https://codalab.lisn.upsaclay.fr/competitions/23005)

**SMP Challenge 2025 Video Track (popularity prediction)**
- The winner, MVP, used visual features, user profile, temporal signals and metadata in a gradient-boosted regressor with 5-fold cross-validation. — [arXiv 2507.00950](https://arxiv.org/abs/2507.00950)
- The SMP-Video dataset is on Hugging Face and gated (you must share contact info to access it). — [HF smpchallenge/SMP-Video](https://huggingface.co/datasets/smpchallenge/SMP-Video)
- HyperFusion reports about 0.73 rank correlation in ablations. These are not confirmed official leaderboard numbers. — [alphaXiv 2507.00926](https://www.alphaxiv.org/overview/2507.00926)

**Mr.HiSum (NeurIPS 2023 Datasets track; older but still the key large-scale set)**
- 31,892 YouTube-8M videos. Labels come from the YouTube "Most Replayed" statistic, aggregated over at least 50,000 viewers per video. Average length is about 202 s. Summaries are built from KTS shots plus a 0/1 knapsack. License is CC BY 4.0 (GitHub MRHiSum/MR.HiSum). — [NeurIPS 2023 paper](https://papers.neurips.cc/paper_files/paper/2023/file/7f880e3a325b06e3601af1384a653038-Paper-Datasets_and_Benchmarks.pdf); [proceedings](https://proceedings.neurips.cc/paper_files/paper/2023/hash/7f880e3a325b06e3601af1384a653038-Abstract.html)
- SM-MrHiSum (2025 Zenodo) adds text summaries and audio transcripts for 29,917 videos. — [Zenodo](https://zenodo.org/records/19919955)
- HierSum (2025) uses Most Replayed as supervision and reports about +2% F1 on Mr.HiSum. — [arXiv 2504.18689](https://arxiv.org/html/2504.18689v1)
- Aha (2025) does online, causal highlight detection. It scores each frame against a natural-language task description using a VLM with lightweight heads and a "Dynamic SinkCache" that keeps memory constant. Reported gains: +5.9% mAP on TVSum and +8.3% mAP on Mr.HiSum over prior methods, including offline ones. Paper is CC BY 4.0; code at github.com/aiden200/Aha-. — [arXiv 2509.16421](https://arxiv.org/abs/2509.16421v2)

**QVHighlights (query-based moment retrieval + highlight detection; older dataset from 2021, still the standard)**
- Highlight detection metrics are mAP and HIT@1 (whether the top-scored clip is a highlight). — [QVHighlights paper](https://arxiv.org/pdf/2107.09609)
- Comparison table from a Dec 2025 paper:

  | Method | HD mAP | HIT@1 | MR mAP |
  |---|---|---|---|
  | Moment-DETR | 35.69 | 55.60 | 30.73 |
  | VTG-LLM | 16.50 | 33.50 | – |
  | VideoChat-T | 27.00 | 55.30 | – |
  | TempSamp-R1 | 30.00 | 57.60 | – |
  | BLIP-3 frame-segmentation (4.36B, Phi-3 LLM, 25 frames) | 34.48 | 56.74 | 35.28 |

  — [arXiv 2512.12246](https://arxiv.org/html/2512.12246v1)
- NumPro (CVPR 2025) numbers frames to improve temporal grounding in video LLMs. Its zero-shot Qwen2-VL-72B baseline scores only 21.6 mAP / 37.5 HIT@1 on QVHighlights. — [CVPR 2025 supplement](https://openaccess.thecvf.com/content/CVPR2025/supplemental/Wu_Number_it_Temporal_CVPR_2025_supplemental.pdf)
- MLVTG (2025) is Mamba-based with LLM purification and claims SOTA. Numbers not retrieved. — [arXiv 2506.08512](https://arxiv.org/html/2506.08512v2)

**Live-stream highlight datasets (relevant to gaming streams)**
- A 2024 multimodal transformer fuses frames, audio and chat with a temporal-alignment module. It releases the KLive dataset (frames, comments and ASR transcripts per segment) and notes there was no large public livestream highlight dataset before it. — [arXiv 2407.12002](https://arxiv.org/pdf/2407.12002)
- Older work: AntPivot (2022, audio+visual hierarchical attention) — [arXiv 2206.04888](https://arxiv.org/pdf/2206.04888). Chat-only highlight detection uses sliding windows with message-length and message-similarity features, because viewers post short, similar messages after a notable moment (2019) — [arXiv 1910.12201](https://arxiv.org/pdf/1910.12201). Twitch LoL chat+visual highlight prediction (2017) — [arXiv 1707.08559](https://arxiv.org/pdf/1707.08559).

### Inferences
- The best public engagement predictors explain only part of the variance (SROCC about 0.7, on Snapchat data that already includes titles). Treat any "virality score" as a coarse ranking aid, not a prediction of views.
- Two findings support asking the LLM to compare clips rather than give absolute scores, and keeping a learned head as an option: a zero-shot reward VLM scored far below baseline (0.449), and generated score tokens were worse than a learned head.
- ECR (did viewers get past 5 s) is a well-defined proxy that maps directly to "hook strength". The app can compute its own version from platform analytics (retention at 3-5 s) and use it as the training label for user feedback.
- For long-video moment selection, the "Most Replayed" heatmap is a free, large-scale label source. If a user's source video is on YouTube with a Most Replayed graph, that curve is a strong prior for where the highlights are.

### Gaps
- No public TikTok/Shorts dataset with per-clip retention curves was found in this pass. MicroLens and UGC-VideoCap were not checked (call budget).
- No reliable Arabic-language engagement dataset was found.
- The current QVHighlights leaderboard top numbers (CG-DETR, UniVTG, TR-DETR) were not retrieved.

## 2. Open models runnable locally (8-16 GB GPU)

### Takeaway
A practical local stack:
- Whisper-class ASR for the transcript.
- An AudioSet-style tagger (PANNs, AST or BEATs) for laughter, cheering, screaming and applause.
- A small VLM (Qwen3-VL-8B at 4-bit, or 4B) to caption and judge candidate windows from sampled keyframes.

Audio-capable video LLMs (VideoLLaMA2-AV) beat vision-only ones on engagement. A 7B model in bf16 does not fit in 8 GB without quantization.

### Cited Findings
- Qwen3-VL-8B VRAM figures conflict across sources:
  - Q4_K_M at about 5.9 GB versus 18.1 GB in BF16 — [llmrun.dev](https://llmrun.dev/model/qwen-qwen3-vl-8b-instruct)
  - 4-bit at about 4-5 GB with noticeable quality loss — [Spheron guide](https://docs.spheron.network/guide-to-deploy/llms/qwen3-vl-4b-8b)
  - Q4_K_M needs 12 GB — [Codersera 4B vs 8B](https://codersera.com/blog/qwen3-vl-4b-vs-qwen3-vl-8b-benchmarks-vram-guide/)

  It is available in LM Studio, which gives a Windows-friendly path — [LM Studio](https://lmstudio.ai/models/Qwen/qwen3-vl-8b). Official listing: text+image modalities, with video understanding, long-video and video-grounding cookbooks — [Qwen3-VL repo mirror](https://gitee.com/x-github/Qwen3-VL)
- An NVFP4 Qwen3-VL-8B-Thinking build tested on an RTX 5060 Ti (16 GB) with vLLM. — [HF murilonwt/Qwen3-VL-8B-Thinking-NVFP4](https://huggingface.co/murilonwt/Qwen3-VL-8B-Thinking-NVFP4)
- VideoLLaMA2.1-7B-AV (audio+visual) and Qwen2.5-VL-7B are the models that won SnapUGC after fine-tuning. Audio helped by about 0.03 final score. — [arXiv 2508.02516](https://arxiv.org/html/2508.02516v2)
- A 4.36B BLIP-3 (Phi-3) frame-segmentation model reaches 56.74 HIT@1 on QVHighlights with only 25 frames. Small models can be competitive at highlight detection. — [arXiv 2512.12246](https://arxiv.org/html/2512.12246v1)
- Moment-DETR (a specialist, older model from 2021) still posts the best HD mAP (35.69) in that comparison, above LLM methods. — [arXiv 2512.12246](https://arxiv.org/html/2512.12246v1)
- Laughter and audio events:
  - jrgillick/laughter-detection is now PyTorch. It is trained on Switchboard, evaluated on AudioSet, and outputs timestamps with a tunable 0-1 threshold — [GitHub](https://www.github.com/jrgillick/laughter-detection)
  - ideo/LaughDetection uses VGGish with 18,768 AudioSet samples — [GitHub](https://github.com/ideo/LaughDetection)
  - The AST AudioSet checkpoint has been discussed for finding yelling and laughter in long videos — [HF MIT/ast-finetuned-audioset-10-10-0.4593](https://huggingface.co/MIT/ast-finetuned-audioset-10-10-0.4593/discussions/8)
  - FunnyNet-W (2024) found the BEATs encoder the best audio representation for funny-moment detection — [arXiv 2401.04210](https://arxiv.org/pdf/2401.04210)
  - A 2026 preprint benchmarks four open laughter detectors (including Gillick and a Wav2Vec2 "Omine" model) and finds reasonable event-level precision — [arXiv 2605.06309](https://arxiv.org/html/2605.06309)
- BEATs audio features were used by the EasyVQA SnapUGC entry. — [arXiv 2509.02969](https://arxiv.org/html/2509.02969v1)

### Inferences
- Recommended local roles:
  1. Audio tagger, always on and cheap (AST/PANNs/BEATs on AudioSet classes Laughter, Cheering, Applause, Screaming, Shout, Gasp, Crowd, Music). Use it to produce per-second event curves.
  2. VLM on the top-K candidate windows only, never the full video. Sample about 8 keyframes per window, following the winning SnapUGC setup.
  3. Optionally, a QVHighlights-trained DETR (Moment-DETR/UniVTG/CG-DETR) for user text-prompt search ("find the moment where...", similar to ClipAnything prompts).
- On an 8 GB card, run the VLM at 4-bit and process it sequentially after ASR has unloaded. On 16 GB, an 8B 4-bit VLM can coexist with a small audio tagger.

### Gaps
- Not verified in this pass: exact VRAM for VideoLLaMA2-AV, InternVL3, LLaVA-Video, Qwen2.5-Omni/Qwen3-Omni, UniVTG and CG-DETR, and license terms for each. Check the HF model cards before adoption. Notes: Qwen-family licenses vary by size; AudioSet-trained checkpoints often carry non-commercial dataset caveats.
- CLAP zero-shot audio tagging accuracy for laughter and cheering was not verified.

## 3. Commercial tools' virality scoring and evidence

### Takeaway
OpusClip's Virality Score (0-99) is an AI rating of hook, flow, value and trend, plus prompt relevance for ClipAnything. OpusClip publishes no measured correlation with real views. The only training claim found comes from OpusClip's own marketing.

### Cited Findings
- The score ranges 0-99. "Higher scores suggest a greater chance of engagement and shares." It evaluates the hook, flow, value and trend, and prompt relevance with ClipAnything. The help page gives no validation or correlation data. — [OpusClip help: Virality Score](https://help.opus.pro/docs/article/virality-score)
- The score is available only on Starter and Pro plans, and clips are sorted by it by default. — [OpusClip help](https://help.opus.pro/docs/article/virality-score); [Shotkit review](https://shotkit.com/opus-clip-review-ai-viral-shorts/)
- OpusClip's blog claims the model is trained on "hundreds of thousands of (clip, performance) pairs". This is unverified vendor marketing. — [OpusClip blog: viral moment detection API](https://www.opus.pro/blog/viral-moment-detection-api)
- An independent write-up discusses what the score "actually measures" (same four dimensions). — [Marc Andrews](https://marcandrews.com/?p=6263)

### Inferences
- The four-part rubric (Hook / Flow / Value / Trend) is easy to copy as structured LLM output fields. Its value comes from consistency and ranking, not from proven predictive power.
- The app can show sub-scores plus a short reason per clip. That is more useful to users than a single opaque number, and it lets user feedback reweight the sub-scores.

### Gaps
- No independent study correlating OpusClip, Vizard, Klap or Submagic scores with real platform performance was found.

## 4. Practical ensembles, hook/payoff trimming, and learning from user feedback

### Takeaway
Use a two-stage design:
1. A cheap, high-recall candidate generator from fused per-second signal curves: transcript semantics, audio events and loudness, chat velocity, and scene/motion changes.
2. A precision re-ranker: the LLM/VLM rubric judge plus a small learned model trained on the user's own keep/delete/post and retention data.

Challenge results show multimodal fusion plus ensembling beats any single model. Chat bursts of short, similar messages are a proven live-stream highlight cue.

### Cited Findings
- Multimodal fusion and ensembles of differently-biased models won both 2025 engagement challenges:
  - SnapUGC — [arXiv 2509.02969](https://arxiv.org/html/2509.02969v1)
  - SMP 2025 used gradient-boosted trees over multimodal features plus metadata — [arXiv 2507.00950](https://arxiv.org/abs/2507.00950)
- Livestream highlight models need temporal alignment between chat, audio and frames, because chat reactions lag the event. — [arXiv 2407.12002](https://arxiv.org/pdf/2407.12002)
- Chat highlight cues include message rate, short message length and high inter-message similarity (spam of the same emote or word). Highlight start is estimated backwards from the chat burst. — [arXiv 1910.12201](https://arxiv.org/pdf/1910.12201)
- The first-5-seconds continuation rate (ECR) is the engagement target a top challenge chose, so the hook window is the most measurable part of a clip. — [arXiv 2509.02969](https://arxiv.org/html/2509.02969v1)
- Causal/online scoring (Aha) shows a highlight can be scored without future frames. This is useful for streaming ingestion of long VODs with constant memory. — [arXiv 2509.16421](https://arxiv.org/abs/2509.16421v2)
- "Most Replayed" peaks aggregated to shot level, plus knapsack selection under a duration budget, is a published recipe for choosing segments. — [Mr.HiSum](https://papers.neurips.cc/paper_files/paper/2023/file/7f880e3a325b06e3601af1384a653038-Paper-Datasets_and_Benchmarks.pdf)

### Inferences (concrete recommendations; these are design proposals, not sourced results)
- **Candidate generation.** Compute 1 Hz curves:
  - LLM-scored transcript sentences
  - Loudness z-score
  - AudioSet event probabilities (laughter/cheer/scream)
  - Chat messages/sec z-score and message similarity, shifted back about 5-15 s to account for chat lag
  - Shot-cut density and optical-flow magnitude (PySceneDetect / frame differencing)

  Normalize each curve per video (rank or z-score). Weighted-sum the curves, with weights per content type (gaming vs podcast vs education), then take peaks with non-max suppression. Snap boundaries to sentence ends from ASR word timestamps, and to shot cuts.
- **Hook trimming.** For each candidate:
  - Generate 2-4 start variants (at the sentence start, at the punchline setup, at the first loud event).
  - Have the LLM judge each variant's first 3-5 s of transcript against a hook rubric (question, bold claim, conflict, curiosity gap, no greeting or filler).
  - Pick the best. Cut payoffs at the sentence end after the laughter or audio event decays. Hard-ban starts that open with filler or with a pronoun that has no referent.
- **LLM judging.** Ask the cheap paid LLM for pairwise or listwise comparisons of the top 10-20 candidates, with structured JSON fields (hook / flow / value / trend / standalone-context / reason). Do not rely on a single absolute 0-100 score; the SnapUGC results show zero-shot absolute scores are weak.
- **Learning from the user.**
  - Log every candidate's feature vector, including all sub-scores. Labels: deleted = 0, kept = 1, posted = 2, plus real 3-5 s retention or views where available.
  - Train a small LightGBM LambdaRank or logistic model per user/channel once about 50-100 labels exist. Gradient boosting is what SMP 2025 used.
  - Before that, apply Bayesian shrinkage: start from global default weights, and update per-feature weights with a Beta/Normal prior so a few labels nudge rather than flip rankings.
  - Use Thompson sampling or epsilon-exploration to occasionally surface lower-ranked clips, so the model keeps getting informative feedback.
  - Normalize view counts by channel baseline (log-views minus channel median) before using them as labels.

### Gaps
- No published study found that specifically evaluates hook-trimming algorithms or LLM pairwise judging for clip virality. The recommendations above are inferences.
- MINT (interpretable Twitch clip model) was mentioned in a blog but its venue and date were not verified.

## 5. Arabic-specific considerations

### Takeaway
ASR quality is the main risk for Arabic transcript scoring:
- Zero-shot Whisper performs poorly on dialects (Egyptian, Gulf), with WER often 40-50%+.
- Dialect-fine-tuned Whisper or SeamlessM4T-v2 does much better.

Transcript-based scoring should therefore lean more on audio and visual signals and use character-tolerant handling for Arabic.

### Cited Findings
- The Open Universal Arabic ASR Leaderboard benchmarks whisper-large-v2/v3/v3-turbo, SeamlessM4T and community models across multi-dialect datasets. — [arXiv 2412.13788](https://arxiv.org/html/2412.13788v1)
- Emirati (Gulf) zero-shot: Whisper-large-v2 scored best on that subset, at 52.03 WER / 19.15 CER. — [arXiv 2603.08125](https://arxiv.org/pdf/2603.08125)
- NADI 2025 shared-task results:
  - SeamlessM4T-based systems beat Whisper on all dialects. On Egyptian validation: 30.05 WER for Seamless versus 39.38 for fine-tuned Whisper-medium — [ACL Anthology 2025.arabicnlp-sharedtasks](https://aclanthology.org/2025.arabicnlp-sharedtasks.103.pdf)
  - Per-dialect fine-tuned SeamlessM4T-v2 averaged 38.54% WER / 14.53% CER across 8 dialects — [ELYADATA & LIA, arXiv 2511.10090](https://arxiv.org/pdf/2511.10090)
  - Dialect adaptation cut Whisper WER from 93.89 to 39.78 — [ACL Anthology](https://preview.aclanthology.org/ingest-emnlp/2025.arabicnlp-sharedtasks.102.pdf)

### Inferences
- CER is much lower than WER for Arabic (for example 19 vs 52). An LLM reading a noisy dialect transcript can often still grasp meaning. Prompt the LLM that the transcript is noisy dialectal ASR, and ask it to judge meaning rather than wording.
- Normalize text before keyword or hook heuristics:
  - Strip diacritics and tatweel.
  - Unify alef forms, ta marbuta/ha and ya/alef maqsura.
- Handle code-switching (Arabic/English) and Arabizi in gaming streams and chat. Count emoji and laughter tokens in chat ("ههههه", "lol", "😂") as reaction signals for both languages.
- Generate hooks and captions in the same dialect as the speaker. Ask the LLM to detect the dialect first.
- Write rubric prompts in English but require output reasons in the user's UI language. Most cheap LLMs judge more reliably in English instructions. This is an assumption; test it.

### Gaps
- No published research was found on virality or hook scoring specifically for Arabic short-form content.
- Per-dialect WER for whisper-large-v3-turbo on the Open Universal Arabic leaderboard was not retrieved.
