# Changelog

## [未发布]

_（本周尚无改动）_

## [1.7.0] - 2026-12-01

### 1.7.0 — six improvements (researched first: outputs/AutoClip-1.7.0/research.md)
- Facecam auto-detection finds frameless corner cameras. Besides border lines, it now looks for where the calm room behind the streamer meets the moving gameplay (sides with no step snap to the frame edge), and keeps whichever box separates the two best. On the CS2 stream (YouTube mpGcQm8r53U) the camera box went from IoU 0.46 (it picked a curtain inside the room) to 0.99; both GTA stream samples stay at 0.98.
- Commentary clips preview live in the editor: the full-camera intro, the floating camera in its blue #128DFF frame, the beats, the push-in with the red arrow and the red flash play over the video while you edit. The preview reads the same effect plan the export uses (POST /studio/{project}/commentary-plan, cached per cut), so it shows what the file will show.
- The camera no longer wobbles with every loudness change. It beats on moments that hold the viewer: the stressed word or punchline the configured text model picks, laughs, and the 2–3 strongest reaction peaks. Each beat has a reason, listed in the editor ("Live effects · 1 punchline · 2 reaction · AI picked the words").
- Focus words (zoom + arrow) are picked by the configured model (point / emphasis / punchline, matched back to the word by its number, Arabic and Russian normalised). Without a model, or on a bad answer, the English/Russian/Arabic word lists plus numbers, shouts and laughs are used.
- Developer logs: the last 1,173 Chinese log messages now come out in English (catalogue + whole-line translation of f-string logs; a line is only changed when no Chinese is left). `scripts/untranslated_logs.py` lists any new one and a test keeps the list empty. Prompts are untouched.
- GitHub CI works again: the old workflow called files that are not in this repository and failed before starting. The new one runs lint, types, the 927 frontend tests and the build, and the backend tests that need only ffmpeg, on Linux.
- The "flaky" karaoke caption test was a real colour bug. On the libx264 path (used when there is no working hardware encoder), a highlighted word kept a pink tint on its thin letters for about 4 frames after its highlight ended. libx264 now gives colour more bits (`-chromaoffset -4`, about 16 % larger files on that path only). The test checks both encoders on purpose, with the same strict rule. Its "flakiness" came from another test leaving the hardware encoder marked broken, and that test now cleans up after itself.
- After an update, an export no longer reuses a file made by the older version (the render reuse key now includes the app version). Found in window QA: a commentary clip came out without its new effects.
- The "Live effects" note sits above the video instead of on the camera corner, and on short windows the editor video shrinks so its bottom and the play controls stay visible.

## [1.6.9] - 2026-12-01

### Plan 8 — ready to sell
- Licences: `scripts/license_audit.py` lists all 968 shipped packages (Python, npm, Rust), the ffmpeg build and the models, and puts copyleft/unknown ones first (THIRD-PARTY-LICENSES.md). Removed the two GPL Python packages: `pysrt` (GPL-3) is replaced by our own `backend/utils/srt.py`, and `mutagen` (GPL-2+, pulled only by yt-dlp's [default] extra) is dropped; yt-dlp's other extras are installed by name. No YOLO or InsightFace anywhere; face framing uses YuNet (MIT) on OpenCV (Apache-2.0).
- ffmpeg: the bundled build is GPL (libx264/x265). The app is now ready for an LGPL build. When libx264 is missing, every software H.264 encode switches to libopenh264 or Windows Media Foundation automatically (CRF mapped to bitrate), and hardware encoders stay first.
- Activation: offline licence keys signed with Ed25519 (`backend/services/licence.py`), a Settings → Application → Licence row, and `scripts/licence_tool.py` for the seller (make the key pair once, sign keys). A build without the seller's public key is a developer build and nothing is locked.
- Downloads: importing by URL now needs a ticked "I own this video or have permission to use it". Legal notes in docs/legal/video-downloads-review.md.
- Updates: the signed updater was already in place (plugin + minisign public key + signing script). The owner still has to add their own signing key and a public update address; see the 1.6.9 report.

## [1.6.8] - 2026-12-01

### Plan 7 — publishing and growth
- Originality check before posting, after YouTube's reused/inauthentic-content and Meta's unoriginal-content rules (2025). Every clip card shows "✓ Original enough to post", "⚠ Check before posting" or "⚠ Looks like a repost". The clip details list five checks with what to fix: your voice or commentary (share of the clip with talking), you on camera (facecam layouts), edits you added (captions, hook, layout, look, cuts, stickers, zooms), no long uncut stretch (over 60 s), and not a repeat of another clip in the set. Links to the rules are included.
- Learning from your choices: downloading a clip counts as "kept", and the new "Not for me" button hides a clip and counts as "removed". After a few choices, the clip finder gets one guidance line with your usual clip length, the moments you keep (laughter, shouting, fast action…) and the ones you hide. Settings → Project defaults → "Learning from your clips" shows what was learned and can reset it.
- Per-platform titles, descriptions and hashtags: the 16:9 ("original") version now writes in the source's language. It was always Chinese. Commentary clips use Stream's lengths in the clip finder.

## [1.6.7] - 2026-12-01

### Clip type 6 — Commentary (floating cam)
- A new clip type after Stream, studied from a reference commentary edit (1920x1080, 60 fps) frame by frame. The clip opens on the streamer's face (full screen on 16:9; full width over a blurred copy on 9:16). Then it cuts to the gameplay, and the camera pops into a corner with a small overshoot, in a thick bright-blue (#128DFF) rounded frame.
- The floating camera "breathes" with the voice: its size follows the clip's own loudness every 0.1 s (up to +9 %), fast on loud words and settling in pauses.
- When the speaker points at something ("this", "here", "look", "that guy"…), the camera hides, the gameplay pushes in toward where the picture moves most, and a red arrow with a white outline bounces next to it. The loudest moment gets a short red flash.
- The stream's own camera inside the gameplay is blurred out (and on 16:9 the floating camera sits right on top of that spot), so the face never shows twice. Captions, hook, look and loudness work as in every other type.
- Focus moments react to pointing words in English, Russian and Arabic. A black or still picture (loading screen) gets no zoom or arrow.
- Word Pop captions (one word at a time) are bigger, like commentary edits (up to 110 instead of 72 on the 9:16 canvas).
- Loudness: the final check now measures with ebur128 (the BS.1770 meter platforms use). loudnorm's estimate could leave a short clip at −15.0 LUFS while reading −14.6.
- Fix: only the wizard's Landscape/Both choice keeps the whole 16:9 frame for the "original" version (a new `landscape` option). Before, it also changed the default version that is made when no platform is sent.
- The wizard uses the same automatic camera box as Stream/Gaming, with a camera-only editor (no split buttons) and a preview of the floating result. Layout memory remembers Commentary too.

## [1.6.6] - 2026-12-01

### Plan 6 — professional UI
- One page instead of seven steps: after "Preview video", the video summary, clip type, captions, look, camera box and hook text are all on the same page. The platforms and "Generate videos" sit at the bottom of that page, so the second review page with a different style is gone. Advanced options (time window, specific moments, parts, crops, stock footage, cut silence, social banner, title style) are folded away and open by themselves when something in them needs fixing.
- Live style previews on your own video: every hook style tile is drawn on a frame of your video by the exporter's own renderer (no more stock "CAN YOU ESCAPE?" pictures). Looks and the caption preview already used your frame.
- The end of the wizard is now only Format (Vertical 9:16 for TikTok/Reels/Shorts, Landscape 16:9, or Both) and Quality (Light / Standard / High), then "Generate videos". The platform list, the "Editing style" library and the readiness line are gone from the wizard. The library added a second style system (an editorial template) on top of your captions, look and hook; a wizard run now always uses your own style (the backend enforces it too).
- Download all: one dialog to pick clips and set a format and quality per clip, or for all at once. Ready files download right away; files at another quality are remade first and then saved to Downloads.
- Fix: a run could hang for many minutes on "Locating segments". The local model (Ollama) wrote an endless answer for the template packaging step, and every other call waited behind it. Wizard clips no longer run that step: their captions and hook come from the wizard anyway. Every local-model call now has an 8192-token output cap.
- Fix: Landscape (16:9) versions of Stream/Gaming clips used to come out vertical. They now keep the whole source frame. On 16:9 the hook is sized by the frame's short side and stays on one line, and captions are 1.5× so they read like the vertical ones.
- Clearer words: Gaming and Stream now say how they differ (30 / 70 vs 50 / 50). Every advanced option has a one-line hint. The grey Generate button names its reason. The readiness line says "Local small" instead of a Chinese label.

## [1.6.5] - 2026-11-30

### Plan 5 — audio and export
- Loudness you can trust: every finished file (Studio clips, wizard clips and preset exports) is measured again after music layers, the brand outro and the AAC encode. When it misses −14 LUFS (±0.5 LU) or goes above −1 dBTP, only the audio is redone, using exact gain and a 4× oversampled limiter that learns the encoder's overshoot. The picture is copied untouched. The 1.6.0 test clip that peaked at +1.1 dB would now land under −1 dBTP. Each render reports its measured LUFS and true peak.
- Optional voice clean-up: Noise removal (Off / Light / Strong) and Game music (Keep / Lower under the voice), in the editor's Export tab and as defaults in Settings → Project defaults → Audio clean-up. Strong uses DeepFilterNet3 and Lower uses Demucs when they are installed in `<data>/audio-models`. Without them, built-in ffmpeg filters are used and the clip says so. These models are not bundled; see the 1.6.5 report.
- Faster exports on the graphics card: High and Compact quality, the cut-transition/text pass and preset exports now use NVENC (or QSV/AMF) like standard renders. If the hardware encode fails, the same command runs on libx264. Settings shows which encoder is in use.
- Light preview proxies: heavy sources (AV1/HEVC/VP9, above 1080p, above 30 fps or above 12 Mbps) get a 720p30 proxy with one keyframe per second as soon as the editor opens. It is made on the hardware encoder and shows percent and time left. The original file is never changed.
- Hook text you control (user request after plan 4): wizard step 7 has "Hook text on the video". It turns the burned hook on or off for every clip and sets its design (Custom title, Neon challenge…), text and accent colour, background box, size, position and time on screen, with a live preview drawn by the exporter. Each clip card gets a "Hook" switch (the files are remade without or with it) and an "Edit hook" button that opens the editor on the hook settings. Template clips that use your captions show the hook editor too.
- Fix: the "Custom title" hook style no longer crashes the render (Pillow 11 returns fractional text boxes; they are now rounded).
- Real time estimate: while clips render, the progress card shows "About N min left" from the measured speed of the current batch: finished files plus the running file's real encode percent, over the time since the batch was queued. It also works for re-renders, such as turning a hook off. Before rendering starts, it uses past runs.
- A smaller "Generate clips" window: the 7-step wizard is narrower (760 px), and its text, buttons and spacing are smaller, so most steps fit without scrolling. Long font names no longer push step 7 sideways.

## [1.6.4] - 2026-11-30

### Plan 4 — clip choice and titles
- A model that works: the connection trial now uses the English sample (the app is English-only) and retries one transient server error, so local llama3.1:8b passes (3/3 JSON) instead of "Did not pass the trial run". Claude is now a real provider: Anthropic connections talk to the Messages API (they used to get OpenAI requests and fail), with Claude Haiku 5.5 as the cheap default. You bring your own key.
- Two-stage clip choice: stage 1 finds candidate moments from local signals — loudness peaks, shouting, laughter in the transcript, motion / scene changes and (when a live-chat replay is next to the video) chat bursts shifted back 8 s. Stage 2 sends all candidates to the model in one request; it compares them, keeps the best and says why for each. Without a usable model the clips come from the signals, never from "the first three minutes".
- Cuts start at the strongest line (the hook) and end when the payoff is finished, 12–75 s for streams and gaming, 15–90 s for talk. The clip count follows the source: about one clip per two minutes, at least two (the 4-minute test stream now gets 3 clips instead of 1, the 13-minute one 7).
- Real titles: wizard clips keep the model's descriptive title (and its short hook for the "Clickbait" style) instead of the first words of the transcript ("Rock oh"). Every clip card on the clips board shows why it was chosen.
- Stock footage works: add your own free Pexels key in Settings → Project defaults (it is checked with Pexels before it is saved). The wizard warns when stock footage is on without a key, and the clip picker suggests the search words.
- Arabic HQ transcription (optional): Settings → Project defaults → "Arabic HQ transcription" prepares Cohere Transcribe Arabic with wav2vec2 word alignment for Arabic videos, falling back to Whisper on any problem. See the 1.6.4 report for what could not be run on the build machine.

## [1.6.3] - 2026-11-30

### Plan 3 — captions and look
- Caption style, font, colour, position and size from the wizard reach every clip. Template clips can be restyled in the editor too: any caption change replaces the template's caption look with yours. A caption size slider was added to the wizard (its preview is rendered by the exporter).
- Caption timing: Whisper lines are cut on word timing into lines of at most 2.5 s (pauses, sentence ends, 7 words / 32 characters), words that Whisper stretched over silence are shortened, and older transcripts without word timing are split evenly at export. The editor shows the same short lines the file burns.
- Stronger speech model: the default is now Whisper small, large-v3-turbo can be chosen, and when a stronger model is already downloaded it is used instead of base/tiny.
- Real stickers: the built-in stickers (Flame, Heart, Rocket…) are colour PNG images placed as sticker layers, with position, size and bounce. Preview and file show the same image — no more "▲" glyphs.
- Ready-made looks: Cinematic, Gaming, Warm and Clean (plus Black and white, Muted, Vivid) with before/after thumbnails of a real frame in the wizard and the editor. Colour grading now applies to every clip type, template clips included.
- One drawing engine: look thumbnails go through the exporter's own ffmpeg chain, and the editor's new "Exact frame" button renders the current moment with the exporter itself, so what you check is what the file will contain.

## [1.6.2] - 2026-11-30

### Plan 2 — correct Stream and Gaming layout
- The facecam box is found automatically: the app samples frames across the video, finds the face that stays in one place, and grows a box to the camera's fixed borders (or the frame edge). On the 13-minute and 4-minute test streams it finds the real camera box within a few pixels.
- Wizard step 7 shows that box on a real frame of your video. Drag it to move it, drag a corner to resize it, and optionally choose the gameplay area yourself. A 9:16 picture beside it shows the exact result.
- Splits are exact: 50/50 (960/960), 40/60 (768/1152) and 30/70 (576/1344). Both parts are cut to their exact shape — no black bars, no padding, no blurred fill.
- The original facecam is left out of the gameplay part: the gameplay window is moved beside the camera; only if that is impossible is the camera area covered.
- Gaming uses the same camera box, split and memory as Stream.
- Layout memory: the boxes and split you confirm are remembered per channel (URL sources) or per recording series (file names without numbers) and used next time.
- Editor: Stream and Gaming clips preview their camera/gameplay split exactly like the exported file (same arithmetic), and a Layout button lets you move the boxes and change the split; Save + Download renders what you see.

## [1.6.1] - 2026-11-30

### Plan 1 — stability and honesty
- Nothing starts until you press Generate. From the wizard, the review page has one Generate button; the duplicate Start buttons on the link preview are gone.
- Cancel current run now stops the download itself (checked every half second) and removes the partial files.
- Selected parts only: with your own clip list and "Only my clips" on (the default), only those parts (plus 2 s of margin) are downloaded or cut and processed. A time window downloads only that window.
- Wizard: every grey button says why; the Social handle box is a visible field; one clip per line is understood ("Big crash 1:23 - 2:45"); descriptions are optional; each clip row says what to fix.
- English only: server messages, progress text and logs are English; Douyin, Bilibili and Xiaohongshu are no longer offered; the default is TikTok + YouTube Shorts.
- TikTok and Shorts of the same clip render once; the second file is a copy of the first.

## [1.6.0] - 2026-11-24

### Clip editor (Edit clip) — reference editor layout
- Edit clip opens a full-window editor laid out like the reference: top bar (Back, title, status, Restore original, Post, Download, Save), 12-tool rail (Media, B-roll, Brand, Cards, AI edit, Sounds, Text, Stickers, Effects, Transitions, Captions, Settings) with a resizable panel, preview with timecode and transport, Properties (Text · Transform · Blending + timing) and a multi-track timeline.
- Timeline: split, split left/right, separate audio, duplicate, freeze frame, delete, bookmark, undo/redo, One Click Edit, Main scene, snapping, ripple and zoom; draggable/resizable text, card, sticker and media layers; trim handles on scenes; caption words track; scene thumbnails and waveform.
- Every tool edits the real AutoClip draft (no paywall, no watermark): M11 cards/stickers/shapes, B-roll/logo/banner/sound layers, scene effects and color grade, cut transitions, caption style/font/outline/highlight/size/position, aspect, frame rate, background, export quality.
- Download renders the current edit and saves the MP4; Post renders if needed and opens the post page. Editing from a clip card keeps that platform file's branding and template.
- Shortcuts: Space play, S split, Delete, Ctrl+Z / Ctrl+Y, Ctrl+D, Ctrl+S, arrow keys step frames.

## [1.5.9] - 2026-11-24

### New interface (app-zophous-ai reference layout)
- Sidebar Home · Create (Clips, Studio, Posts, Brand) · Account (Settings, System settings); top bar "paste a link + Generate clips". No sign-in screen.
- Home: greeting, Getting started, feedback card, latest set with Post buttons, Up next, Channels (Upload-Post accounts), Brand Assets (square logo, wide banner).
- Clips: summary sentence, create bar, How Clips works, Your sets table (Set, Clips, Posted, Kept until, delete with confirmation), example set; clip set page with All sets, Banner, Delete, Download all, Schedule all; reference clip cards (details, Copy caption, Post, Download, Edit) plus one button per platform.
- Studio: Your video, Look (Explainer, Mix, Hyper, Classic) with Theme and Mix balance, Options (Brand library, Your b-roll, Instructions), Edit my video (one AutoClip job per video), Your videos.

### Clips → Studio → download
- One card per clip (stable clip identity); per-platform buttons make the file on demand and save it as "<clip> - <Platform>.mp4" without overwriting earlier files.
- YouTube versions render 1920×1080; Shorts beyond 180 s ask for a shorter vertical range; "Remake N files in the right size" for older 9:16 YouTube files.
- Batch control: Pause, Resume (also after a restart), Keep ready files only, Cancel the rest; real encode progress and a stall warning.
- Captions: transcription fix, on-demand transcription of a clip's range, captions placeable anywhere in the frame; the publish title is no longer burned as a white headline.
