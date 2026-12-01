# AutoClip M10 — Media, B-roll, Brand and Sounds

## Implementation

- Studio imports supported files or an entire selected folder into a project-local catalog. It preserves folder-relative names, shows file details, previews assets and stores notes, favorites and license information. Relink verifies the original contents before repairing a missing catalog copy and preserves its ID.
- The editor inserts assets on the output timeline. B-roll can be replaced while preserving the layer's timing. Logo, banner, intro and outro are independently timed visual layers within the draft. The draft stores three brand swatches and can apply its first swatch to supported title artwork.
- Sound layers have start, duration, gain, fade-in/out and mute. Export mixes them with the source audio when enabled. Visual media overlays are composited above the base render, including any overlapping source captions or titles. The editor's source transport still uses scene footage time and does not simulate timeline gaps and freezes in real time.
- Pexels video and Wikimedia Commons audio can be searched, previewed and copied into the catalog with source and license. Wikimedia results are limited to supported file formats and recorded CC BY/CC0 URLs. Pexels uses the backend's PEXELS_API_KEY. Provider results are separate from the local catalog and imported media works locally.

## Verification

- Frontend TypeScript, production build, targeted lint and 861 frontend tests passed. The updated mounted Studio test and locale checks passed after adding the M10 insertion assertion. The mounted test inserts B-roll at 0.5 s and checks the timeline position and preview.
- Seven focused backend tests passed. A subsequent two-test M10 rerun also passed with an added decoded logo check. The renderer produced a real MP4 with the expected B-roll color, timed logo, 440 Hz original audio and timed 1200 Hz sound. Relink of a moved file preserved the ID, a wrong file was rejected and a range read returned HTTP 206.
- Provider fixtures verified Pexels search and import, the missing-key error, isolation of the API credential from the media CDN, and Wikimedia search and license parsing.
- Live Pexels is **BLOCKED** because the backend test environment had no key. Live Wikimedia is **BLOCKED** because the host could not resolve its API hostname. Installed desktop acceptance remains with M15.
- An additional M09 probe returned 16 passes and one title-color threshold failure across a combined run. The failed assertion measured red at 206 against a threshold above 210. M10's layer composition is inactive in that fixture.

## References

- https://www.pexels.com/api/documentation/
- https://www.pexels.com/license/
- https://www.mediawiki.org/wiki/API:Imageinfo/en
- https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia/en
- https://www.ffmpeg.org/ffmpeg-filters.html
- https://developer.mozilla.org/en-US/docs/Web/API/File/webkitRelativePath
