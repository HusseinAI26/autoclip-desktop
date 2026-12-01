# Local ASR, Word Alignment, Diarization and Audio Polish for Arabic + English Short-Form Clips (2025-2026)

Scope: a local-first Windows desktop app with a Python backend, a consumer NVIDIA GPU (8-16 GB) and CPU fallback. Research cutoff: Nov 2026. Commercial-use licensing is flagged throughout.

## Q1. Which ASR engine is best for Arabic (MSA and dialects) and English?

### Takeaway
For Arabic, the strongest open model as of mid-2026 is **Cohere Transcribe Arabic** (2B, Apache-2.0, Avg WER 25.87 on the Open Universal Arabic ASR Leaderboard). It beats Meta OmniASR-LLM-7B (28.32) and Whisper large-v3 (36.86) by a wide margin, and it also leads on Gulf, Egyptian, Levantine and AR-EN code-switching. However, it produces **no word timestamps**, so a separate aligner is needed.

For English, and for a mixed pipeline that already provides word timestamps, **faster-whisper (CTranslate2) large-v3 / turbo** is still the most practical Windows-friendly default (MIT, about 3-4.5 GB VRAM).

**Qwen3-ASR-1.7B** (Apache-2.0) beats Whisper-large-v3 on most English sets and on Fleurs-ar. NVIDIA Parakeet/Canary v3 do **not** support Arabic.

### Cited Findings
**Open Universal Arabic ASR Leaderboard (Interspeech 2025)**
- The leaderboard uses six test sets spanning MSA and dialects:

  | Test set | Dialects | Test hours |
  |---|---|---|
  | SADA | 10 | 10.7 |
  | Common Voice 18 | 25 | 12.6 |
  | MASC clean | 7 | 10.5 |
  | MASC noisy | 8 | 8.9 |
  | MGB-2 | unspecified | 9.6 |
  | Casablanca | 8 | 7.7 |

  Source: [GitHub repo](https://github.com/Natural-Language-Processing-Elm/open_universal_arabic_asr_leaderboard); [Interspeech 2025](https://www.isca-archive.org/interspeech_2025/wang25_interspeech.html)
- Models added over 2025-2026 — [GitHub repo](https://github.com/Natural-Language-Processing-Elm/open_universal_arabic_asr_leaderboard):
  - Parakeet-CTC-XXL-1.1B Universal/Concat and the Casablanca dataset (2025-01)
  - Voxtral-Small-24B and Voxtral-Mini-3B (2025-09)
  - Qwen3-Omni-30B-A3B (2025-09)
  - 8 omnilingual-asr CTC/LLM models (2025-11)
  - Qwen3-ASR-0.6B/1.7B and VibeVoice-ASR-7B (2026-01)
  - cohere-transcribe-03-2026 (2026-04)
  - gemma-4-E2B/E4B (2026-04)
- In the original Dec-2024 paper, NVIDIA Conformer-CTC-large-Arabic plus a 4-gram LM ranked first at 25.71% Avg WER and 10.02% CER. Whisper large and SeamlessM4T followed closely, and small Whisper models and fine-tuned SSL models ranked last — [arXiv 2412.13788](https://arxiv.org/abs/2412.13788v1)

**Leaderboard WER (%) as of the 23.06.26 snapshot** — [HF blog, Cohere Transcribe Arabic](https://huggingface.co/blog/CohereLabs/cohere-transcribe-arabic-07-2026-release)

| Model | Avg | SADA | CV | MASC clean | MASC noisy | MGB-2 | Casablanca |
|---|---|---|---|---|---|---|---|
| Cohere Transcribe Arabic | 25.87 | 37.47 | 5.82 | 15.54 | 27.07 | 15.54 (likely typo in source) | 49.71 |
| OmniASR-LLM-7B | 28.32 | 41.61 | 9.75 | 19.69 | 29.29 | 14.13 | 56.46 |
| Cohere Transcribe (general) | 30.67 | 60.11 | 8.17 | 8.66 | 19.01 | 25.33 | 62.71 |
| Whisper large-v3 | 36.86 | 55.96 | 17.83 | 24.66 | 34.63 | 16.26 | 71.81 |

**Cohere internal dialect and code-switch WER (%)** — [HF blog](https://huggingface.co/blog/CohereLabs/cohere-transcribe-arabic-07-2026-release)

| Model | AR-EN code-switch | Gulf | Najdi | Hijazi | Egyptian | Levantine | North African |
|---|---|---|---|---|---|---|---|
| Cohere Transcribe Arabic | 27.84 | 24.36 | 26.18 | 16.24 | 19.16 | 39.78 | 36.94 |
| OmniASR-LLM-7B | 35.37 | 36.45 | 47.74 | 16.47 | 21.38 | 74.50 | 47.17 |
| Whisper large-v3 | 36.90 | 46.14 | 44.97 | 30.60 | 28.25 | 58.64 | 71.54 |

These are vendor-run numbers, so treat them with caution.

**Cohere Transcribe Arabic: other details** — [HF blog](https://huggingface.co/blog/CohereLabs/cohere-transcribe-arabic-07-2026-release)
- Architecture: 2B FastConformer encoder with a light Transformer decoder. License is Apache-2.0.
- Speed: RTFx 525, against 146 for Whisper v3 Large and 66 for OmniASR-LLM-7B. Serving is optimised for vLLM.
- Missing features: no word timestamps and no diarization.
- Usage requirements: needs a language tag. It tends to transcribe non-speech sounds, so the authors recommend a VAD or noise gate.
- Training: trained on real Arabic-English bilingual speech. It works best when the tag names the matrix language.
- Human evaluation: preferred over Whisper in 95.8% of Arabic tests.

**Qwen3-ASR (Jan 2026)**
- Sizes: Qwen3-ASR-1.7B (300M AuT encoder) and 0.6B (180M encoder). License is Apache-2.0 — [arXiv 2601.21337](https://arxiv.org/html/2601.21337); [Alibaba Cloud blog](https://www.alibabacloud.com/blog/602843)
- Languages: 30 languages plus 22 Chinese dialects, Arabic included — [arXiv 2601.21337](https://arxiv.org/html/2601.21337)
- Arabic WER (%) — [arXiv 2601.21337](https://arxiv.org/html/2601.21337):

  | Model | Common Voice ar | Fleurs ar |
  |---|---|---|
  | Qwen3-ASR-1.7B | 37.97 | 16.98 |
  | Qwen3-ASR-0.6B | 45.99 | 25.51 |

- English WER (%), Qwen3-ASR-1.7B vs Whisper-large-v3. Whisper is slightly better only on LibriSpeech clean. Source: [arXiv 2601.21337](https://arxiv.org/html/2601.21337)

  | Benchmark | Qwen3-ASR-1.7B | Whisper-large-v3 |
  |---|---|---|
  | LibriSpeech clean | 1.63 | 1.51 |
  | LibriSpeech other | 3.38 | 3.97 |
  | GigaSpeech | 8.45 | 9.76 |
  | CommonVoice-en | 7.39 | 9.90 |
  | TED-LIUM | 4.50 | 6.84 |
  | VoxPopuli | 9.15 | 12.05 |

- Streaming: supported through a 1-8 s dynamic window. The 1.7B model's average WER rises from 2.69 offline to 3.33 when streaming — [arXiv 2601.21337](https://arxiv.org/html/2601.21337)
- A third-party LoRA fine-tune (lemura-arabic-asr-qwen3, Apache-2.0) claims 22.6% average WER on six Arabic benchmarks. It uses its own evaluation, so this number is not verified — [Friendli listing](https://friendli.ai/models/lemuralabs/lemura-arabic-asr-qwen3)

**Meta Omnilingual ASR (Nov 2025)**
- Covers 1,600+ languages. Code and models are Apache-2.0, and the corpus is CC-BY-4.0 — [Meta AI blog](https://ai.meta.com/blog/omnilingual-asr-advancing-automatic-speech-recognition/); [HF model card](https://huggingface.co/facebook/omniASR-LLM-7B/blob/main/README.md)
- Comes in CTC and LLM variants at 300M, 1B, 3B and 7B.
- Approximate inference VRAM (BF16, A100, batch 1, 30 s audio). Model cards are partly inconsistent with each other — [HF model card](https://huggingface.co/facebook/omniASR-LLM-3B/blob/main/README.md):

  | Variant | VRAM |
  |---|---|
  | CTC-300M | ~2 GiB |
  | CTC-1B | ~3 GiB |
  | CTC-3B | ~8 GiB |
  | LLM-3B | ~10 GiB |
  | LLM-7B | ~17 GiB |

- Inference only accepts audio shorter than 40 s; newer v2 and unlimited-length variants are listed — [PyPI](https://pypi.org/project/omnilingual-asr/)

**NVIDIA Parakeet / Canary**
- Canary-1B-v2 and Parakeet-TDT-0.6B-v3 cover 25 **European** languages only, with no Arabic — [arXiv 2509.14128](https://arxiv.org/html/2509.14128v2); [NeMo checkpoints](https://docs.nvidia.com/nemo/speech/nightly/asr/asr_checkpoints.html)
- NVIDIA offers a separate Arabic checkpoint, `stt_ar_fastconformer_hybrid_large_pcd_v1.0`, with punctuation and capitalisation — [NeMo checkpoints](https://docs.nvidia.com/nemo/speech/nightly/asr/asr_checkpoints.html)
- License statements conflict: one source says CC-BY-4.0, another says NVIDIA Open Model License — [NVIDIA FAQ](https://perspectives.nvidia.com/nemotron-speech/task/faq/what-are-the-most-production-ready-open-speech-recognition-models-for-european-l/); [build.nvidia.com](https://build.nvidia.com/nvidia/parakeet-tdt-0_6b/modelcard)

**faster-whisper (CTranslate2)**
- MIT license — [GitHub](https://github.com/SYSTRAN/faster-whisper)
- GPU benchmark: large-v2 on 13 min of audio, RTX 3070 Ti 8 GB, beam 5 — [GitHub](https://github.com/SYSTRAN/faster-whisper)

  | Implementation | Precision | Time | VRAM |
  |---|---|---|---|
  | openai/whisper | fp16 | 2m23s | 4708 MB |
  | faster-whisper | fp16 | 1m03s | 4525 MB |
  | faster-whisper | int8 | 59s | 2926 MB |
  | faster-whisper, batch 8 | fp16 | 17s | 6090 MB |
  | faster-whisper, batch 8 | int8 | 16s | 4500 MB |

- CPU benchmark: the small model on an i7-12700K (8 threads) — [GitHub](https://github.com/SYSTRAN/faster-whisper)

  | Implementation | Precision | Time | RAM |
  |---|---|---|---|
  | openai/whisper | fp32 | 6m58s | — |
  | faster-whisper | int8 | 1m42s | 1477 MB |
  | faster-whisper, batch 8 | int8 | 51s | — |

- Distil-large-v3 with batch 16 reaches 13.53 WER on YT Commons — [GitHub](https://github.com/SYSTRAN/faster-whisper)
- GPU requirements: cuBLAS for CUDA 12 and cuDNN 9. On Windows, the project recommends the Purfview whisper-standalone-win libs, placed on PATH. Pins: CTranslate2 3.24.0 for CUDA 11 with cuDNN 8, and 4.4.0 for CUDA 12 with cuDNN 8 — [GitHub](https://github.com/SYSTRAN/faster-whisper)
- Audio decoding uses PyAV, which bundles FFmpeg — [GitHub](https://github.com/SYSTRAN/faster-whisper)
- Features: `word_timestamps=True` returns per-word start and end times. Silero VAD is enabled with `vad_filter=True` — [GitHub](https://github.com/SYSTRAN/faster-whisper)

### Inferences
- **Recommended tiered design:**
  - **Default (8 GB GPU or CPU):** faster-whisper large-v3-turbo with int8/fp16, Silero VAD and word timestamps. It covers English and acceptable MSA.
  - **"Arabic HQ" mode:** run Cohere Transcribe Arabic or Qwen3-ASR-1.7B for the text, then force-align it for word timings (see Q2). The size and VRAM figures are an inference: a 2B model in fp16 is roughly 4-5 GB, which fits 8-16 GB.
  - **CPU fallback:** faster-whisper small/medium int8, or OmniASR-CTC-300M/1B.
- All recommended models are Apache-2.0 or MIT, so they are safe to ship in a paid app. Avoid NVIDIA models until the license is confirmed. They are irrelevant for Arabic anyway.
- **Dialects:**
  - Iraqi has no dedicated public benchmark row.
  - Gulf, Egyptian and Levantine are the closest proxies.
  - Levantine and Maghrebi remain the hardest: 37-50% WER even for the best model.
  - Captions for dialectal clips will need a quick user review and edit step.

### Gaps
- I could not retrieve the full live leaderboard table, so Voxtral, Qwen3-ASR, Parakeet-XXL and Gemma-4 per-set numbers are not in these notes.
- Voxtral's license, VRAM and Arabic WER were not verified. From memory, Voxtral is Apache-2.0, but this is unverified.
- Cohere Transcribe Arabic VRAM and Windows (non-vLLM) inference support are not stated.
- No source gave Iraqi-specific WER.
- Kyutai STT and SeamlessM4T v2 were not re-checked. From memory, SeamlessM4T is CC-BY-NC, which would rule it out commercially. This is unverified.
- I did not fetch the English Open ASR Leaderboard (HF) ranking.

## Q2. How should word-level alignment and diarization be done?

### Takeaway
**Qwen3-ForcedAligner-0.6B** is the most accurate open aligner as of 2026: about 33-43 ms average shift, against roughly 130 ms for WhisperX and NeMo NFA. It is Apache-2.0, but it supports **only 11 languages and not Arabic**.

For Arabic, use CTC forced alignment with an Arabic wav2vec2 model (the WhisperX path, e.g. jonatasgrosman/wav2vec2-large-xlsr-53-arabic) or an MMS-based aligner. For diarization, **pyannote community-1** is the right default: CC-BY-4.0 weights, MIT code, and commercial use allowed with attribution, though a Hugging Face gate must be accepted.

### Cited Findings
**Qwen3-ForcedAligner-0.6B**
- Average alignment shift (AAS, ms) on MFA-labelled data — [arXiv 2601.21337](https://arxiv.org/html/2601.21337):

  | Aligner | Raw audio | Concatenated 300 s audio |
  |---|---|---|
  | Qwen3-ForcedAligner | 42.9 | 52.9 |
  | NeMo NFA | 129.8 | 246.7 |
  | WhisperX | 133.2 | 2708.4 |

- On human-labelled data it scores 32.4 ms, against 101.2 ms for NFA — [arXiv 2601.21337](https://arxiv.org/html/2601.21337)
- It is non-autoregressive and handles up to 300 s of audio — [arXiv 2601.21337](https://arxiv.org/html/2601.21337)
- Its 11 languages are zh, en, yue, fr, de, it, ja, ko, pt, ru and es, so **no Arabic** — [arXiv 2601.21337](https://arxiv.org/html/2601.21337)

**Arabic wav2vec2 alignment model**
- jonatasgrosman/wav2vec2-large-xlsr-53-arabic is XLSR-53 fine-tuned on Common Voice 6.1 and the Arabic Speech Corpus. It needs 16 kHz input and was last updated in 2022-23 — [HF model card](https://huggingface.co/jonatasgrosman/wav2vec2-large-xlsr-53-arabic)
- A derivative Arabic aligner, parseh/aligner-ar, exists — [HF](https://huggingface.co/parseh/aligner-ar)

**pyannote speaker-diarization-community-1**
- Weights are CC-BY-4.0 and the code is MIT. Commercial use is allowed with attribution — [HF model card](https://huggingface.co/pyannote/speaker-diarization-community-1); [pyannote blog](https://pyannote.ai/blog/community-1)
- Download needs a Hugging Face account and acceptance of the user conditions. Ungated mirrors exist — [pyannote README](https://cdn.jsdelivr.net/gh/pyannote/pyannote-audio@main/README.md); [gradually.ai](https://www.gradually.ai/en/ai-models/pyannote-community-1/)

### Inferences
- **Recommended pipeline:**
  - **English** (and the other 10 supported languages): ASR text, then Qwen3-ForcedAligner, which gives a big gain over WhisperX on longer audio.
  - **Arabic:** ASR text, normalisation (strip tashkeel and map numerals to fit the CTC vocabulary), then wav2vec2-Arabic CTC alignment via WhisperX or `torchaudio.functional.forced_align`. Fall back to faster-whisper's native word timestamps if alignment fails.
- **Model hosting:** the app should bundle or mirror pyannote community-1 under CC-BY-4.0 with attribution, so end users don't need HF tokens. CC-BY permits redistribution.
- **Arabic-English code-switching:**
  - Align each language segment with its own aligner after per-word script detection: Arabic script goes to the Arabic CTC model, Latin script to the English aligner.
  - Cohere reports its Arabic model handles code-switching best when the matrix language tag is set — [HF blog](https://huggingface.co/blog/CohereLabs/cohere-transcribe-arabic-07-2026-release)

### Gaps
- I did not verify WhisperX's current `DEFAULT_ALIGN_MODELS_HF` entry for "ar". Check `whisperx/alignment.py`.
- I did not verify the license of the torchaudio MMS_FA bundle. From memory, MMS weights are CC-BY-NC-4.0, which would be a commercial risk. Check before shipping.
- No source gave a DER for pyannote community-1 versus 3.1 or NeMo Sortformer on Arabic.
- The Sortformer license and VRAM were not researched.
- I found no published accuracy figure for Arabic word alignment.

## Q3. How should Arabic captions be rendered (RTL, shaping, diacritics, numbers)?

### Takeaway
Burning in Arabic subtitles with ffmpeg/libass requires libass built with **HarfBuzz**. Without it, only FriBidi's basic shaping applies and letters render incorrectly or disconnected. Check the ffmpeg log for the "COMPLEX" shaper, or use `ass=...:shaping=complex`.

### Cited Findings
- Without HarfBuzz, libass renders Arabic incorrectly and gives only basic FriBidi shaping — [Arch bug FS#38249](https://bugs.archlinux.org/task/38249)
- FFmpeg developers say the problem cannot be fixed in FFmpeg if libass lacks HarfBuzz — [FFmpeg trac #8738](https://lists.ffmpeg.org/pipermail/ffmpeg-trac/2020-June/054649.html)
- The ffmpeg log shows the active shapers, for example `Shaper: FriBidi ... (SIMPLE) HarfBuzz-ng ... (COMPLEX)` — [FFmpeg trac #10384](https://trac.ffmpeg.org/ticket/10384)
- The `ass` filter has a `shaping` option with values `simple`, `complex` and the default — [ffmpeg ass filter docs](https://ayosec.github.io/ffmpeg-filters-docs/7.0/Filters/Video/ass.html)
- The bidi algorithm handles ordering, while shaping handles glyph forms; they are separate stages — [Emby RTL docs](https://emby.media/learn/articles/subtitles/rendering/encoding-scripts/Subtitle-RTL.html)

### Inferences
- Ship an ffmpeg build whose libass includes HarfBuzz (gyan.dev and BtbN "full" Windows builds typically do; verify via the log).
- Use fonts with full Arabic coverage, such as Noto Naskh/Kufi Arabic, Cairo or Tajawal.
- For word-by-word "karaoke" highlighting, render whole RTL lines and highlight spans rather than placing words left-to-right.
- Wrap mixed Latin and digits in RLM/LRM marks so they order correctly.
- Strip diacritics by default to improve readability and alignment.
- Offer an Eastern Arabic (٠-٩) versus Western numeral toggle.

### Gaps
- I found no authoritative 2025-26 guide on word-level highlighting for RTL text in libass.
- Browser-side (Canvas/CSS) rendering was not researched.

## Q4. What audio-polish settings and models should the app use?

### Takeaway
- **Loudness:** target about **-14 LUFS integrated and -1 dBTP**, measured with a two-pass ffmpeg `loudnorm` and the second pass's JSON verified, or via `ffmpeg-normalize`. Only secondary sources support these figures; no official platform specification was found.
- **Denoise:** DeepFilterNet3, real-time on CPU, MIT/Apache.
- **Heavy repair:** Resemble Enhance (MIT, GPU).
- **Removing game music:** Demucs htdemucs_ft vocal stem (MIT code).
- **Generated music and SFX:** Stable Audio Open is usable commercially only under $1M annual revenue (Stability Community License).

### Cited Findings
**Loudness targets**
- YouTube Shorts: -14 LUFS / -1 dBTP, and quieter audio is not boosted — [OpenClip](https://openclip.app/learn/audio-normalization); [Fora Soft 2026](https://www.forasoft.com/learn/audio-for-video/articles-audio/lufs-targets-per-platform-2026)
- TikTok sources disagree:
  - -14 LUFS / -1 dBTP — [OpenClip](https://openclip.app/learn/audio-normalization)
  - "not officially published", estimated -14 to -16 — [dj-master blog](https://dj-master-web.vercel.app/en/blog/tiktok-bgm-mastering-en)
  - -10 to -12 claimed, which looks like an outlier — [DEV](https://dev.to/arthurvalle1_a2586dd2b4bc/mastering-for-reels-tiktok-and-youtube-shorts-the-lufs-14-standard-2ck5)

**Two-pass loudnorm**
- Pass 1 measures and prints JSON. Pass 2 feeds `measured_I`, `measured_TP`, `measured_LRA`, `measured_thresh` and `offset` back in with `linear=true` — [DEV guide](https://dev.to/masonwritescode/two-pass-loudness-normalization-with-ffmpeg-loudnorm-the-right-way-1nm3); [ffmpeg-devel patch](https://lists.ffmpeg.org/pipermail/ffmpeg-devel/2018-August/233372.html)
- `linear=true` is "a request, not a guarantee": loudnorm can silently fall back to dynamic mode, so read the second pass's JSON. This is one developer's anecdote — [DEV guide](https://dev.to/masonwritescode/two-pass-loudness-normalization-with-ffmpeg-loudnorm-the-right-way-1nm3)
- ffmpeg-normalize adjusts the target LRA to prevent that fallback — [ffmpeg-normalize](https://docsearch.algolia.com/mcp/docs/repo/slhck/ffmpeg-normalize)

**Ducking**
- `sidechaincompress` is the ffmpeg filter used for ducking music under voice. No vetted example command was found — [ffmpeg-user 2021](https://ffmpeg.org/pipermail/ffmpeg-user/2021-July/053266.html)

**Denoise and enhancement**
- DeepFilterNet3 runs at RTF 0.19 on a single-threaded notebook CPU, and its framework and weights are open source — [Interspeech 2023 paper](https://arxiv.org/abs/2305.08227v1)
- DeepFilterNet3 is listed as dual Apache-2.0/MIT, but only on a third-party mirror — [HF MLX mirror](https://huggingface.co/aufklarer/DeepFilterNet3-MLX)
- Resemble Enhance is MIT (2023). It has a UNet denoiser plus an enhancer that restores distortion and extends bandwidth, and a `--denoise_only` mode — [GitHub](https://www.github.com/resemble-ai/resemble-enhance); [PyPI](https://pypi.org/project/resemble-enhance)

**Source separation (Demucs)**
- Demucs code is MIT — [GitHub](https://github.com/facebookresearch/demucs)
- The weight license was questioned in an HF discussion, citing MUSDB research-only terms — [HF discussion](https://huggingface.co/adefossez/HTDemucs/discussions/1)
- Vocal SDR on MUSDB18-HQ (third-party figures) — [StemSplit card](https://huggingface.co/StemSplitio/htdemucs-ft-pytorch):

  | Model | Vocals SDR |
  |---|---|
  | htdemucs_ft | 9.19 |
  | htdemucs | 8.53 |
  | mdx_net_inst_hq3 | 5.81 |

**Stable Audio Open**
- Released under the Stability AI Community License: free commercial use for individuals or organisations with less than $1M annual revenue; above that, an enterprise license is needed — [Stability license](https://stability.ai/license); [Stability research page](https://stability.ai/news/stable-audio-open-research-paper)
- Stable Audio 3.0 with open weights was reported in May 2026 — [Digital Music News](https://www.digitalmusicnews.com/2026/05/21/stability-ai-3-0-release/)

### Inferences
- **Suggested chain:**
  1. Optionally run Demucs vocals and accompaniment split (gaming streams with music or game audio).
  2. DeepFilterNet3 denoise, which also works on CPU. Offer Resemble Enhance as a GPU "studio" mode.
  3. EQ and compression (ffmpeg `highpass`, `acompressor`).
  4. Mix the music bed with `sidechaincompress` keyed by the voice.
  5. Two-pass `loudnorm` to I=-14, TP=-1.5 for safety margin after AAC encoding, LRA≈7-11. Verify the measured output.
- Running ASR on the Demucs or denoised vocal stem should also reduce Whisper hallucinations on music. This is an inference and was not benchmarked.
- **Licensing risks to clear before selling:**
  - Demucs weights: training-data terms are ambiguous.
  - Stable Audio Open: $1M revenue cap, and possibly a cap that applies to the end users who generate audio.
  - The safest route for music is a licensed royalty-free library, or Apache/MIT-licensed generators.

### Gaps
- I found no official TikTok, Instagram Reels or YouTube help page stating LUFS targets; the figures above are secondary.
- I found no source for RNNoise's 2025 status, VoiceFixer's license, de-reverb models, or MDX/Roformer (UVR) model licenses and SDR.
- AudioLDM licenses, AI SFX generators, and royalty-free library terms (e.g. Pixabay, YouTube Audio Library, Epidemic) were not researched in this pass.
- I found no tested `sidechaincompress` parameter set for speech-over-music ducking.
