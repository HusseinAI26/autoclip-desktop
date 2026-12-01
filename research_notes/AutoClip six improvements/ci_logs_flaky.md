# CI workflow failures, translating Chinese log messages, and flaky karaoke timing tests (researched 2026-12-01)

## A) GitHub Actions runs with "This run likely failed because of a workflow file issue" (0 jobs), and cheap CI for a private repo

### Takeaway
A run that ends with 0 jobs is a run-level `startup_failure`. GitHub could not compile the workflow on the ref that triggered it, so no job was created and no job logs exist. The usual culprits are expressions that use a context the key does not allow (for example `secrets`, `env` or `matrix` in `jobs.<id>.if`), YAML or schema errors, or `uses:` references that cannot be resolved. To diagnose: run actionlint locally, read the run-page or run-level annotation, and lint the file *at the triggering ref*. A re-run only helps if the error was transient on GitHub's side.

### Cited Findings
- **What it is:** `startup_failure` is a run conclusion recorded before any job exists, so there are no job, step or runner logs. The API shows `"status": "completed"` with `"conclusion": "startup_failure"`. — [DEV: GitHub Actions startup_failure](https://dev.to/kalemi/github-actions-startupfailure-4n4d)
- **The file is compiled on the triggering ref,** not on your working copy. That is the default branch for `schedule` and `workflow_dispatch`, the pushed ref for `push`, and the base branch for `pull_request_target`. — [DEV](https://dev.to/kalemi/github-actions-startupfailure-4n4d)
- **Common causes** — [DEV](https://dev.to/kalemi/github-actions-startupfailure-4n4d):
  - invalid YAML, unknown keys or bad expressions
  - a matrix that resolves to nothing
  - a reusable workflow that cannot be resolved (deleted tag or branch, renamed path, or a private repo that has not shared its workflows with the caller)
  - a caller `permissions` block that lacks the scopes the called workflow needs
  - required approvals or environments
  - rarely, a transient GitHub error, which goes away on re-run
- **Context availability is restricted per key.** The docs say: "The listed contexts are only available for the given workflow key, and may not be used anywhere else." — [GitHub Docs: Contexts reference](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts)
  - `jobs.<job_id>.if`: only `github, needs, vars, inputs`. So `secrets`, `env` and `matrix` are invalid there.
  - `jobs.<job_id>.runs-on`: `github, needs, strategy, matrix, vars, inputs`.
  - `jobs.<job_id>.strategy`: `github, needs, vars, inputs`.
  - `steps.if`: `github, needs, strategy, matrix, job, runner, env, vars, steps, inputs`, plus `hashFiles`. `hashFiles` is listed only for step-level keys, so using it in a job-level `if` is invalid.
- **Secrets in `if:`:** using `secrets` in a job `if:` fails with "Unrecognized named-value: 'secrets'". The common workaround is to map the secret to `env` and test `env.X != ''` in a **step** `if:`, or to condition on something else such as `github.repository_owner`. — [actions/runner#1138](https://github.com/actions/runner/issues/1138); [GitHub Docs: Use secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets)
- **Missing `jobs` or empty `steps`:** a missing `jobs` key gives "Required property is missing: jobs", and an empty `steps` list gives "No steps defined in `steps`". — [ghasec invalid-workflow rule](https://pkg.go.dev/github.com/koki-develop/ghasec/rules/invalid-workflow); example thread: [community discussion #26095](https://github.com/orgs/community/discussions/26095)
- **actionlint checks:**
  - workflow syntax, including unexpected or missing keys
  - type checks on `${{ }}` expressions, including nonexistent properties
  - action `with:` inputs and step outputs
  - reusable-workflow inputs, outputs and secrets
  - runner label validation, `needs:` dependencies, glob and cron syntax
  - shellcheck and pyflakes on `run:` scripts
  - script injection
  - The full list of checks is in [docs/checks.md](https://github.com/rhysd/actionlint/blob/v1.7.12/docs/checks.md). — [rhysd/actionlint README](https://github.com/rhysd/actionlint)
- **Installing actionlint:** release binary, Homebrew, `go install github.com/rhysd/actionlint/cmd/actionlint@latest`, Docker, an online WASM playground, pre-commit, reviewdog or VS Code. Run `actionlint` at the repo root; it finds the workflows automatically. — [actionlint README](https://github.com/rhysd/actionlint); [usage.md](https://github.com/rhysd/actionlint/blob/v1.7.12/docs/usage.md)
- **Diagnosis steps** — [DEV](https://dev.to/kalemi/github-actions-startupfailure-4n4d):
  1. Confirm the conclusion through the runs API.
  2. Fetch the file at the triggering ref: `gh api repos/{o}/{r}/contents/.github/workflows/ci.yml?ref=main --jq .content | base64 -d`.
  3. Run actionlint on it.
  4. Check that every `uses:` reference still exists.
  5. Check the caller's `permissions`.
  6. Look for a run-level annotation on the run page; there may be no line-level annotation.
  7. Re-run once.
- **`gh run view` flags:** `--log-failed` shows logs for failed steps only, `--log` the full log, `-v` adds steps, `--exit-status` gives a non-zero exit when the run failed, plus `--json` and `--web`. For a startup failure there are no job logs, so `--log-failed` returns nothing useful. Check annotations or the web page instead. — [gh run view manual](https://cli.github.com/manual/gh_run_view)
- **Billing for private repos** (monthly included usage is now stated in dollars) — [GitHub Docs: Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions):
  - Included: Free $12, Pro $18, Team $18, Enterprise Cloud $300 (stated as 50,000 Linux-minutes at $0.006).
  - Per-minute rates: Linux 2-core $0.006, Linux 1-core $0.002, Linux arm64 2-core $0.005, Windows 2-core $0.010, macOS $0.062.
  - Standard runners and self-hosted runners are free in public repos.
- **Cancel superseded runs:** `concurrency: { group: ${{ github.ref }}, cancel-in-progress: true }`. — [GitHub Docs: Control concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)
- **Tauri CI recipe** — [Tauri v2: GitHub pipelines](https://v2.tauri.app/distribute/pipelines/github/):
  - Matrix with `fail-fast: false` over `ubuntu-22.04` and `windows-latest` (plus macOS).
  - On Ubuntu, `apt-get install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf xdg-utils`.
  - `dtolnay/rust-toolchain@stable` and `swatinem/rust-cache@v2` with `workspaces: './src-tauri -> target'`.
  - `actions/setup-node@v6` with `cache: 'npm'`.
  - `tauri-apps/tauri-action@v1`, which needs `contents: write` for releases.
  - `ubuntu-22.04-arm` is "only available in public repos".
  - An uncached emulated-Arm build takes about an hour.

### Inferences
- **Cheapest private-repo setup:**
  - Run lint and unit tests (Python with pytest, Node, `cargo check`) on `ubuntu-latest` only. Windows is about 1.7x the per-minute price ($0.010 vs $0.006).
  - Run `windows-latest` Tauri bundling only on tags or `workflow_dispatch`, or nightly.
  - Use `paths:` filters, `concurrency` cancel-in-progress and rust-cache/npm/pip caches.
  - Avoid macOS entirely, at about 10x the Linux price.
  - At $12 per month, the Free plan covers roughly 2,000 Linux minutes or 1,200 Windows minutes (computed from the stated rates).
- **Add actionlint as a pre-commit hook or as the first CI job.** It catches nearly every 0-job failure before push.
- **Safe pattern for an optional secret:** set it in job `env: HAS_KEY: ${{ secrets.KEY != '' }}`, then use a step-level `if: env.HAS_KEY == 'true'`. Never use `secrets` in `jobs.<id>.if`.

### Gaps
- I found no official GitHub doc page that quotes the exact "workflow file issue" banner or explains its annotation UI. The cause list relies on a DEV article and the contexts table.
- I did not find whether `gh workflow view` surfaces parse errors. It shows workflow summary and runs; this was not verified.
- The billing page did not mention any late-2026 price changes. The rates above are as fetched on 2026-12-01.

## B) Translating Chinese developer log messages (Python logging) to English safely

### Takeaway
The safest options are exact string replacement in source, done with a tokenizer that has character-accurate positions (`tokenize`) or a lossless CST (LibCST), or translation at runtime in a logging Filter or Formatter that maps known message templates to English. Never splice source text using `ast` `col_offset`, which is a UTF-8 **byte** offset and corrupts lines that contain CJK characters. Do not translate LLM prompt strings or user-facing content, which change behaviour.

### Cited Findings
- **`ast` offsets are bytes.** The docs say `col_offset`/`end_col_offset` "are the corresponding UTF-8 byte offsets of the first and last tokens that generated the node. The UTF-8 offset is recorded because the parser uses UTF-8 internally." — [Python docs: ast](https://docs.python.org/3/library/ast.html)
- **`tokenize` positions are characters.** "Columns count Unicode code points; a tab counts as one column." `untokenize` guarantees round-trips of token type and string only: "column positions may change". — [Python docs: tokenize](https://docs.python.org/3/library/tokenize.html)
- **LibCST is lossless.** It "preserves all whitespace and can be reprinted exactly". `ast` drops comments and whitespace, so it is unsuitable for round-trip editing. — [LibCST: Why LibCST](https://libcst.readthedocs.io/en/latest/why_libcst.html)
- **How logging builds the message:**
  - The message is `msg % args`. `msg` keeps the raw format string, and `message` is only computed when `Formatter.format()` runs.
  - Without args, no `%` formatting is applied.
  - A non-string `msg` is converted with `str()`.
  - Source: [Python docs: logging](https://docs.python.org/3/library/logging.html)
- **Filters can rewrite records.** "Filters can either modify log records in-place or return a completely different record instance". From 3.12, a handler filter can return a new `LogRecord`, which avoids side effects on other handlers. — [Python docs: logging](https://docs.python.org/3/library/logging.html); [Logging Cookbook](https://docs.python.org/3/howto/logging-cookbook.html)
- **Other hooks:**
  - `setLogRecordFactory()` can also alter records, but the Cookbook warns that each factory adds overhead to every log call and should be used "only ... when the use of a Filter does not provide the desired result".
  - Arbitrary objects can serve as messages; logging calls `str()` on them lazily.
  - Source: [Logging Cookbook](https://docs.python.org/3/howto/logging-cookbook.html)

### Inferences
- **f-strings defeat runtime catalogs.** `logger.info(f"处理 {n} 个片段")` arrives already formatted, so `record.msg` holds the variable values. A runtime translator then needs regex templates with placeholders, for example `^处理 (\d+) 个片段$` → `Processing {0} clips`.
  - Plan for an "untranslated passthrough" fallback, and log misses so they can be found.
  - Converting calls to `%`-style (`logger.info("处理 %d 个片段", n)`) makes `record.msg` a stable key, which allows a dict or gettext-style lookup. This is the cleanest catalog approach.
- **Rewriting source:** iterate `tokenize` STRING/FSTRING_MIDDLE tokens, or LibCST string nodes, only inside `logger.*`/`logging.*` call arguments. Replace by exact old→new text, then re-parse and run tests.
  - In Python 3.12+, f-strings tokenize into FSTRING_START/MIDDLE/END. This is a version-dependent detail I did not verify from the docs here.
- **Scope rules:** restrict translation to logger call sites. Exclude prompt templates, regexes that match Chinese text, test fixtures and UI strings. Translating an LLM prompt changes model output; this is reasoning, not cited.

### Gaps
- I did not fetch the gettext docs. A gettext-like catalog is feasible with `%`-style messages, but I have no citation for gettext with logging specifically.
- I found no authoritative source on the tokenize behaviour of f-string internals in 3.12+.

## C) Stabilizing load-flaky ffmpeg/libass karaoke-highlight timing tests

### Takeaway
Most flakiness in "colour X visible at time t" assertions comes from sampling at or near a boundary. Karaoke `\k` switches instantly at centisecond boundaries, frames are quantized to 1/fps, and `-ss` placement changes seek semantics. The fix is to make the time maths deterministic:
- Seek accurately, or better, render with no seek.
- Sample the frame at the *centre* of each syllable's interval.
- Express tolerance in whole frames.
- Remove wall-clock timeouts as pass/fail criteria.
- Isolate the heavy tests rather than rerunning them.

### Cited Findings
- **`-ss` placement:**
  - As an input option (before `-i`), `-ss` "seeks in this input file to position". In most formats exact seeking is impossible, so ffmpeg seeks to the closest seek point *before* the position.
  - When transcoding with `-accurate_seek` (the default), the extra segment between that seek point and the position is decoded and discarded. With stream copy or `-noaccurate_seek`, that segment is kept.
  - As an output option (after `-i`), `-ss` "decodes but discards input until the timestamps reach position".
  - Source: [ffmpeg documentation](https://ffmpeg.org/ffmpeg.html)
- **ASS karaoke timing:**
  - Durations are "given in centiseconds".
  - With `\k` the syllable starts in the secondary colour and switches instantly to the primary colour when the syllable begins.
  - `\K` and `\kf` sweep left to right over the syllable's duration, so a point-in-time colour check during a sweep is partial.
  - Source: [Aegisub: ASS override tags](https://aegisub.org/docs/latest/ass_tags/)
  - Durations are cumulative offsets from the line start. — [Emby: Subtitle karaoke](https://emby.media/learn/articles/subtitles/rendering/fonts-typesetting/Subtitle-Karaoke.html) (secondary source)
- **Fowler on non-determinism:**
  - Quarantine non-deterministic tests, but cap the quarantine's size or duration.
  - Keep tests isolated.
  - "never use bare sleeps"; poll with a generous timeout instead.
  - "Always wrap the system clock".
  - Watch for resource leaks.
  - Source: [Martin Fowler: Eradicating Non-Determinism in Tests](https://martinfowler.com/articles/nonDeterminism.html)
- **Google's experience:** Google reported about 63k tests with a flaky run in a week, under 2% of tests, yet a significant drag on engineers. Its root causes include concurrency, non-deterministic behaviour, third-party code and infrastructure. — [Google Testing Blog 2017: Where do our flaky tests come from?](https://testing.googleblog.com/2017/04/where-do-our-flaky-tests-come-from.html); [Google Testing Blog 2016](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html) (body not retrievable; figures from search snippets)
- **Reruns mask real bugs.** Commenters on the Google post note that marking tests flaky "gives one permission to ignore failures" and that a real bug "can still succeed 4 out of 5 times". — [Google Testing Blog 2016 comments](https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html)
- **pytest-rerunfailures caveats:**
  - Fixtures at class scope or higher are not re-executed on rerun.
  - It is incompatible with `--looponfail`, `--pdb` and the `flaky` plugin.
  - Crash recovery needs xdist.
  - Source: [pytest-rerunfailures on PyPI](https://pypi.org/project/pytest-rerunfailures/)

### Inferences
- **Deterministic sampling recipe:**
  1. Compute each syllable's window [t0, t1) from the ASS line start plus the cumulative `\k` centiseconds.
  2. Choose a sample time t = (t0 + t1) / 2, then snap it to the frame index `round(t*fps)` and confirm that index is at least one frame inside the window.
  3. Extract that frame with `-ss` *after* `-i`, or with `-i in -vf "select=eq(n\,N)" -frames:v 1`, which selects by frame index instead of time.
  4. Assert the highlight colour by ROI pixel average with a colour-distance tolerance.
  - For `\kf`, assert a fill *fraction* range instead of a single colour.
- **Avoid sampling near boundaries.** Make test syllables at least 3 frames long (for example ≥ 10 cs at 30 fps) so the centre sample has a margin of at least one frame each way. Express tolerances as ±1 frame, never as milliseconds.
- **Remove load dependence:**
  - No wall-clock timeouts as assertions. Give the subprocess a generous timeout, and if it fires, report an infrastructure error rather than an assertion failure.
  - Render tiny clips: low resolution, short duration, `-threads 1` for reproducibility.
  - Mark the tests `@pytest.mark.slow`/`render`, run them in a separate non-xdist job, or use `xdist_group` / `-p no:xdist`.
  - Do not paper over failures with `--reruns`. If you must, quarantine with a tracking issue and an expiry date, per Fowler.
- **Pin the toolchain.** Use the same libass/ffmpeg build locally and in CI. Different builds may round differently; this is unverified.

### Gaps
- The ffmpeg wiki Seeking page was bot-blocked. Details of `-ss` behaviour with filters or subtitles and the `fps` filter `round` option were not verified; check them with `ffmpeg -h filter=fps`.
- I found no libass-specific documentation on how it converts the event time to the centisecond karaoke boundary, or how it rounds frame time to ASS time. The libass source would need inspection.
- The Google 2016 post's statistics (the 1.5% / 16% figures often quoted) could not be confirmed from the fetched page.
