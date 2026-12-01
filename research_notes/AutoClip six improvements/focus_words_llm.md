# LLM-selected focus/emphasis words for short-video captions (with keyword-list fallback)

## 1. How auto-caption tools choose highlighted/emphasis keywords

### Takeaway
No vendor publishes its real selection algorithm. Their public descriptions point to the same few categories: hooks, emotional words, key facts, questions and calls to action. Captions.ai also gives an explicit density rule of 1 or 2 highlighted words per sentence. Academic work on emphasis selection finds that people mostly emphasise proper nouns, common nouns and adjectives, and rarely emphasise determiners, pronouns or punctuation.

### Cited Findings
- Submagic: its "AI Auto Edit" generates captions, adds emojis, "highlights key words", and adds animations and B-roll. It says nothing about how the words are chosen — [Submagic auto video editor](https://submagic.co/features/auto-video-editor)
- Submagic: users can apply a highlight colour to chosen words, either from the Themes tab or by clicking a word in "Edit Captions". Not every theme supports word highlighting — [Submagic help](https://care.submagic.co/en/article/how-to-apply-highlighting-colors-to-your-words-16ttppq/)
- Opus Clip: keyword highlighting is one caption toggle alongside emoji, colour, position and casing. A third-party page says it identifies "the most important keywords" and styles them with a different colour or a larger font. No method is given — [Opus Clip captions](https://www.opus.pro/captions); [pollo.ai on OpusClip](https://pollo.ai/m/opusclip)
- Captions.ai: its automatic "Word Emphasis" highlights the word being spoken right now, not a keyword. Keyword emphasis ("Supersize" and manual word styling) is done by hand. Its guidance is to emphasise 1–2 words or phrases per sentence and to Supersize 1–2 words per video at most, because "if every other word is supersized, none of them feel special" — [Captions.ai help, highlight keywords](https://captions.ai/help/docs/fr/guides/engagement/highlight-keywords.md)
- Bytecap "Auto Highlight Keywords" lists its criteria as hooks, punchlines, key information, emotional words, questions and calls to action. It gives no density guidance — [Bytecap](https://www.bytecap.io/tools/auto-highlight-keywords)
- CapCut says its AI tool analyses speech patterns, picks out relevant keywords, and lets users edit which ones are highlighted. VEED says its AI highlights "the key words that grab attention" — [CapCut video keywords](https://www.capcut.com/tools/video-keywords); [VEED dynamic subtitles](https://www.veed.io/tools/auto-subtitle-generator-online/dynamic-subtitles)
- SemEval-2020 Task 10 (Emphasis Selection for Written Text in Visual Media, built on Adobe Spark data) is the closest academic task:
  - Systems score each token from 0 to 1, and the top-scoring tokens are emphasised.
  - The data is 3,876 short texts averaging 11.6 words, each labelled by 9 annotators.
  - Agreement between annotators was low (Fleiss' kappa 24.6), so many different choices are valid.
  - Proper nouns, common nouns and adjectives were emphasised most often. Determiners, pronouns and punctuation were emphasised least.
  - Part-of-speech tags were the most useful hand-made feature, and BERT/RoBERTa were the most common models.
  - The best Match_m score was 0.823 (ERNIE), against a 0.75 baseline.
  - [SemEval-2020 Task 10 overview](https://ar5iv.labs.arxiv.org/html/2008.03274); [ACL Anthology](https://aclanthology.org/2020.semeval-1.184)
- Match_m is scored by word position, not by the word string: it takes the overlap of the top-m predicted and top-m gold tokens and averages over m = 1 to 4 — [SemEval-2020 Task 10](https://ar5iv.labs.arxiv.org/html/2008.03274)
- One third-party review claims "highlighted keywords increase watch time by 65%". No study supports it, so treat it as unverified marketing — [search summary, Opus third-party review via cretanbeaches](https://www.cretanbeaches.com/en/good-to-know/insert-highlighted-keywords-with-an-ai-caption-generator)

### Inferences
- A reasonable priority order to put in the prompt, built from the vendor categories and the SemEval POS findings:
  1. Numbers, amounts and percentages
  2. Named entities (people, brands, places)
  3. Emotional, intense or superlative words ("never", "best", "insane")
  4. Contrast and negation words that carry the point ("but", "not") — only when they are the punchline
  5. Words that act as calls to action or questions
  6. Key nouns and adjectives
  7. Never: function words such as determiners, pronouns and auxiliaries
- Density: aim for about 1 word per caption line or sentence. A practical cap is around 6–10 focus words per minute for caption highlighting, and far fewer (about 1 per 8–15 s) for zoom or arrow effects. These numbers extrapolate the Captions.ai guidance and are not a published standard.
- Low annotator agreement means "good enough and spread out" matters more than "exactly right". Spacing words out over time, and never highlighting 2 adjacent words unless they form a phrase, is probably worth more than model quality.

### Gaps
- None of Submagic, Opus Clip, CapCut, Vizard or Captions.ai documents its algorithm, model or heuristics. No Vizard source was found.
- No public A/B data links keyword highlighting to retention.

## 2. Prompt and output-schema design

### Takeaway
Send the transcript as indexed tokens and ask for a strict JSON object listing word indices, with a short reason or category for each. Enforce the schema through each provider's native structured-output mode. Enforce limits that the schema cannot express (such as the maximum count) in code, because Anthropic's schema subset does not support `maxItems`.

### Cited Findings
- OpenAI Structured Outputs:
  - `text.format = {type: "json_schema", strict: true, schema}` guarantees schema adherence. JSON mode only guarantees valid JSON.
  - Examples set `additionalProperties: false` and mark every property as required.
  - Code must still handle refusals (which may not match the schema) and incomplete output when `max_output_tokens` is reached.
  - The first request with a new schema has extra latency.
  - [OpenAI structured outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs)
- Anthropic structured outputs:
  - The request field is `output_config.format = {type: "json_schema", schema}`. It is generally available, and no beta header is needed. The old `output_format` plus beta header still works during a transition period.
  - Supported: `enum`, `required`, `anyOf`, `$ref`, and `additionalProperties: false` (required on objects).
  - Not supported: `minimum`/`maximum`, `minLength`/`maxLength`, `maxItems`, array `minItems` other than 0 or 1, `oneOf`, and recursive schemas. Using one of these returns a 400 error.
  - Compiled grammars are cached for 24 h. Strict tool use (`strict: true`) is the alternative.
  - [Claude structured outputs docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- Ollama:
  - Pass a JSON schema in the `format` field (or `"json"` for plain JSON mode). The OpenAI-compatible endpoint accepts `response_format: {type: "json_schema"}`.
  - The docs recommend temperature 0 and descriptive field descriptions.
  - [Ollama structured outputs docs](https://docs.ollama.com/capabilities/structured-outputs); [Ollama blog](https://ollama.com/blog/structured-outputs)
  - Practitioners report that local models can still leak preamble text even with `format` set, so validate anyway — [DEV article](https://dev.to/jangwook_kim_e31e7291ad98/ollama-structured-outputs-in-practice-getting-type-safe-json-from-local-llms-with-pydantic-m38)
- In zero-shot keyphrase extraction, ChatGPT beat YAKE and TextRank on several datasets but still trailed supervised state-of-the-art models — [Song et al., arXiv 2312.15156](https://arxiv.org/abs/2312.15156)
- In a COLING 2025 study of zero-shot keyword extraction, open models (Llama3, Gemma2) were the strongest. This suggests small local models are viable — [Kang & Shin, COLING 2025](https://aclanthology.org/2025.coling-main.248.pdf)

### Inferences (recommended design)
- **Input format:** one line per word, `idx|word|start_s`, for example `12|million|4.31`, grouped by caption line or sentence. Include the language code and clip duration. Indices make the reply unambiguous and avoid re-tokenising Arabic or Russian text.
- **Schema** (portable across all 3 providers; no `maxItems`/`minimum`, so it works on Anthropic):
  ```json
  {"type":"object","additionalProperties":false,"required":["focus"],
   "properties":{"focus":{"type":"array","items":{"type":"object","additionalProperties":false,
     "required":["i","word","kind","strength"],
     "properties":{"i":{"type":"integer"},"word":{"type":"string"},
       "kind":{"type":"string","enum":["number","entity","emotion","superlative","contrast","cta","keyword"]},
       "strength":{"type":"string","enum":["zoom","highlight"]}}}}}}
  ```
  - Echoing `word` lets the code check each index (see section 3).
  - Use an `enum` for `kind` rather than a free-text `reason`. It costs fewer tokens and is easier for small models to fill.
- **Prompt rules:**
  - "Pick at most N = ceil(duration_min × 8) highlight words and at most M = ceil(duration_s / 12) zoom words."
  - "At most 1 per caption line."
  - "Never pick function words."
  - "Prefer numbers, names, emotional or superlative words, and the punchline word."
  - "Answer in the transcript's own language. Copy the word exactly as given."
  - "If unsure, return fewer."
  - Add 1 short few-shot example per language (EN/RU/AR) when using small local models.
- **Settings:** temperature 0. Set max tokens to about 30 tokens per allowed item plus some headroom, so the output cannot be truncated mid-JSON.
- **Long transcripts:** split into windows of about 60–90 s, and keep global indices.

### Gaps
- No published prompt specifically for caption emphasis was found. The design above is synthesised and untested.
- No benchmark of LLM emphasis selection for Arabic or Russian was found.

## 3. Mapping LLM output back to word timestamps

### Takeaway
Use indices as the primary key and the echoed word as a check. If they disagree, search a small window around the index using a normalised (and, for Arabic, diacritic-folded) comparison. Never do a global fuzzy search, because repeated words would snap to the wrong occurrence.

### Cited Findings
- SemEval emphasis scoring is position-based (token index), not string-based, which supports making the index canonical — [SemEval-2020 Task 10](https://ar5iv.labs.arxiv.org/html/2008.03274)
- Arabic diacritic removal should target only the tashkeel marks (U+064B–U+065F, plus U+0670 superscript alef). A naive U+0610–U+064A range also deletes the consonants — [AraToken, arXiv 2512.18399](https://arxiv.org/pdf/2512.18399)
- Common Arabic folding steps:
  - Unify alef variants (أ إ آ ٱ → ا).
  - Unify hamza carriers.
  - Optionally fold ta marbuta ة→ه and alef maqsura ى→ي. This loses information, so apply it only when matching, never to displayed text.
  - Order matters: apply NFKC first, then strip marks, then map letters.
  - [devsamhan-arabic-text (PyPI)](https://pypi.org/project/devsamhan-arabic-text/); [PyArabic](https://pypi.org/project/PyArabic/0.6.2); [Hadith entity-resolution paper, arXiv 2607.05424](https://arxiv.org/pdf/2607.05424)
- PyArabic strips harakat and normalises hamza and ligatures — [PyArabic](https://pypi.org/project/PyArabic/0.6.2)

### Inferences (recommended algorithm)
1. Define `norm(w)`:
   - Apply NFKC, then lowercase (with `casefold`).
   - Strip leading and trailing punctuation and quotes, including Arabic «» ، ؟ and Russian «».
   - Arabic: strip U+064B–U+065F and U+0670, remove tatweel U+0640, and unify alef variants.
   - Russian: fold ё→е.
2. Accept the item if `0 <= i < n` and `norm(words[i]) == norm(item.word)`.
3. Otherwise search indices `i-3 … i+3` for an exact normalised match. Then accept a prefix or containment match, which handles Arabic clitics such as و/ال/ب attached in Whisper tokens, and Russian inflection. Choose the candidate nearest to `i`.
4. If there is still no match, drop the item. Never search globally.
5. Deduplicate by index, enforce the per-line and per-minute caps, and enforce a minimum gap (for example 1.5 s between zooms). If the model over-returns, keep items by kind priority.
6. Whisper sometimes emits tokens with a leading space or punctuation attached. Normalise both sides of the comparison, but display the original text.

### Gaps
- No source specifically evaluates mapping LLM output back to Whisper word timestamps. The algorithm above is engineering judgement.

## 4. Reliability: timeouts, parse failures, small models, caching, fallback, combining with acoustic emphasis

### Takeaway
Treat the LLM as an optional enhancer. Use a strict schema where the provider supports it, then apply tolerant parsing, local validation and a deterministic fallback (keyword list plus heuristics). Cache results per clip. Acoustic prominence (energy, F0, duration) is a well-studied, language-independent signal that can re-rank or break ties between candidates.

### Cited Findings
- Even with structured outputs, code must handle refusals and responses cut off by token limits (`max_output_tokens` on OpenAI, `max_tokens` on Anthropic) — [OpenAI guide](https://developers.openai.com/api/docs/guides/structured-outputs); [Claude docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- Schema compilation adds latency on first use. Anthropic caches compiled grammars for 24 h, and changing the schema invalidates both that cache and the prompt cache. So keep the schema constant — [Claude docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs); [OpenAI guide](https://developers.openai.com/api/docs/guides/structured-outputs)
- Local Ollama models can leak preamble text despite `format` — [DEV article](https://dev.to/jangwook_kim_e31e7291ad98/ollama-structured-outputs-in-practice-getting-type-safe-json-from-local-llms-with-pydantic-m38). The Ollama docs recommend temperature 0 — [Ollama docs](https://docs.ollama.com/capabilities/structured-outputs)
- Acoustic cues for prominence:
  - Prominent (pitch-accented) words show longer duration, higher intensity and more extreme F0 — [Stanford/Jurafsky emphasis paper](https://web.stanford.edu/~jurafsky/p1034.pdf); [Kakouros & Räsänen 2015](https://sites.socsci.uci.edu/~lpearl/colareadinggroup/readings/KakourosRasanen2015_ProminenceDetection.pdf)
  - Energy-only features predicted pitch accent with 81.9% accuracy on read speech — [Rosenberg & Hirschberg](https://www.cs.columbia.edu/~julia/papers/rosenberg_hirschberg_06b.pdf)
  - Duration should be normalised by speaking rate (the utterance's mean) — [Tamburini, Eurospeech 2003](https://www.isca-archive.org/eurospeech_2003/tamburini03_eurospeech.pdf)
  - Unsupervised prominence detection reached 86% agreement with annotators — [Kakouros & Räsänen 2015](https://sites.socsci.uci.edu/~lpearl/colareadinggroup/readings/KakourosRasanen2015_ProminenceDetection.pdf)

### Inferences (recommended pipeline)
- **Cache key:** sha1 of (transcript word list + language + provider/model + prompt version + caps). Store the validated indices in the clip's project JSON so re-renders never call the LLM again.
- **Call policy:**
  - Timeout of about 20 s for cloud providers and 60–90 s for local Ollama (first-load model warm-up).
  - 1 retry on a network error or HTTP 429/5xx, with backoff that honours `Retry-After`.
  - No retry on a schema or parse failure. Go straight to the fallback.
  - Limit concurrency to 1–2 clips at a time.
- **Parsing order:**
  1. Native schema mode.
  2. Otherwise, take the text from the first `{` to the last `}` and run `JSON.parse`.
  3. Otherwise, use a regex for `"i"\s*:\s*(\d+)`.
  4. Otherwise, fall back.
- Then validate: indices in range, word check (section 3), caps.
- **Deterministic fallback score per word:**
  - A big boost if the word is in the EN/RU/AR keyword list (match on normalised forms, and on prefix for RU/AR inflection and clitics).
  - A boost if it contains a digit or a spelled-out number.
  - A boost for a capitalised word that is not sentence-initial (EN/RU only, since Arabic has no case).
  - A boost for a long word (≥ 7 characters).
  - Excluded if it is a stopword.
  - Plus an acoustic term: z-scored RMS loudness of the word's span (and optionally F0 range and duration ÷ mean duration). This can be computed with ffmpeg or librosa from the existing audio.
  - Then apply the same caps and spacing. Mark the fallback's results in the UI or logs as "fallback" so users know the LLM was not used.
- **Hybrid mode:** when the LLM succeeds, still use loudness to pick between candidates within a caption line, and to choose which highlight words get promoted to zoom.

### Gaps
- No published work combines LLM text selection with acoustic prominence for caption emphasis. The hybrid weighting above is untested.
- No reliability statistics were found for small local models (for example Qwen/Llama 3–8B) on this exact task.

## 5. Non-LLM keyword extraction alternatives (fallback references)

### Takeaway
YAKE is the best-suited classical fallback. It is unsupervised, needs no corpus, works on single documents and covers many languages. However, it targets document-level keyphrases, not emphasis within a sentence, so it should be combined with the heuristics above. RAKE and TF-IDF are weaker or need a corpus.

### Cited Findings
- YAKE! is an unsupervised, corpus-independent extractor for single documents with a language-independent scoring function. The official docs say it supports 25+ languages, with no dictionaries, thesauri or training — [INESC TEC YAKE](https://www.inesctec.pt/en/technologies/yake); [YAKE docs](https://oss.inesctec.pt/yake/docs/--home); [PyPI yake](https://pypi.org/project/yake/)
- YAKE! outperformed TextRank, RAKE and SingleRank across four datasets (ECIR 2018 Best Short Paper). The journal version is in Information Sciences vol. 509; sources disagree on the year (2019 online, 2020 print) — [YAKE paper (paperswithcode)](https://paperswithcode.com/paper/yake-keyword-extraction-from-single-documents); [academia.edu ECIR paper](https://www.academia.edu/99937030/A_Text_Feature_Based_Automatic_Keyword_Extraction_Method_for_Single_Documents)
- Zero-shot ChatGPT outperformed YAKE/TextRank/TF-IDF on several keyphrase datasets — [Song et al., arXiv 2312.15156](https://arxiv.org/abs/2312.15156). A 2025 workshop paper reports that LLM methods beat TextRank, YAKE and KeyBERT on precision (workshop-level evidence) — [AISD 2025](https://preview.aclanthology.org/fix-sig-urls/2025.aisd-main.2.pdf)
- A survey covers statistical through deep keyphrase methods (TF-IDF, RAKE, graph-based methods, neural methods) — [Keyphrase prediction survey, arXiv 2305.02579](https://arxiv.org/pdf/2305.02579)

### Inferences
- On a 30–90 s clip (about 80–250 words), statistical methods have very little signal: TF-IDF needs a background corpus, and RAKE relies on stopword-delimited phrases. YAKE is usable but mainly picks topic nouns, not numbers, emotion or punchlines. The fixed EN/RU/AR keyword list plus number, length and loudness heuristics is likely as good as YAKE for this purpose, and has no dependencies. YAKE is worth adding only if a Python sidecar already exists. YAKE is a Python package; no maintained JS port was verified.

### Gaps
- No found evaluation covers YAKE/RAKE quality on Arabic speech transcripts, or emphasis (as opposed to topic keyphrase) quality.
