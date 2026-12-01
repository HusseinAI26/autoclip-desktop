# M11 — Implementation and acceptance

M11 is complete for the local AutoClip catalogue. Studio now supports independent text with output timing, position, size, color and fade/slide motion. Original variants include Quote, List, Lower third, Comparison, Checklist, Headline and Number counter. A local PNG/JPEG can be inserted as a sticker with static or bounce motion and proportional sizing. Timed blur and saturation use the existing scene renderer.

Cut transitions include black/white fades and flash, plus left/up wipes made from adjacent picture handles. The editor displays both source pictures during wipe scrubbing. The rendered preview shows the complete composited result. Transitions preserve the existing output timeline and source audio. The catalogue includes 60 additional editable presets. Sticker and shape presets use bundled text glyphs. These are original local treatments tied to the catalogue IDs. Scrub coverage checks the CSS mask and two picture elements. MP4 tests independently check wipe direction and original audio duration.

Renderer tests use generated media and decoded frames to verify the timing, color, motion and output duration independently. The mounted Studio test verifies adding and previewing text on the timeline. The original media catalog and M10 relink/export regressions remain covered.

| M01 ID | Area | Control | Acceptance |
|---|---|---|---|
| UI-224 | Catalogue:CARDS | Quote card | Original quote style verified in MP4 |
| UI-225 | Catalogue:CARDS | Number counter | Animated number counter verified in MP4 |
| UI-226 | Catalogue:CARDS | This vs that | Original comparison style verified in MP4 |
| UI-227 | Catalogue:CARDS | List card | Original list style verified in MP4 |
| UI-228 | Catalogue:CARDS | Social post | Original preset verified in MP4 |
| UI-229 | Catalogue:CARDS | Rising bars | Local preset rendered and visible in decoded MP4 |
| UI-230 | Catalogue:CARDS | Word pop | Local preset rendered and visible in decoded MP4 |
| UI-231 | Catalogue:CARDS | Bar comparison | Local preset rendered and visible in decoded MP4 |
| UI-232 | Catalogue:CARDS | Checklist | Original checklist style verified in MP4 |
| UI-233 | Catalogue:CARDS | Lower third | Original lower-third style verified in MP4 |
| UI-234 | Catalogue:CARDS | Growth | Local preset rendered and visible in decoded MP4 |
| UI-235 | Catalogue:CARDS | Revenue | Local preset rendered and visible in decoded MP4 |
| UI-236 | Catalogue:CARDS | Money | Local preset rendered and visible in decoded MP4 |
| UI-237 | Catalogue:CARDS | Goal hit | Local preset rendered and visible in decoded MP4 |
| UI-238 | Catalogue:CARDS | Launch | Local preset rendered and visible in decoded MP4 |
| UI-239 | Catalogue:CARDS | Audience | Local preset rendered and visible in decoded MP4 |
| UI-240 | Catalogue:CARDS | AI | Local preset rendered and visible in decoded MP4 |
| UI-241 | Catalogue:CARDS | Metric | Local preset rendered and visible in decoded MP4 |
| UI-242 | Catalogue:CARDS | Floating grid list | Local preset rendered and visible in decoded MP4 |
| UI-243 | Catalogue:CARDS | Soft blur in | Local preset rendered and visible in decoded MP4 |
| UI-244 | Catalogue:CARDS | Headline slam | Local preset rendered and visible in decoded MP4 |
| UI-245 | Catalogue:CARDS | Headline (Explainer) | Local preset rendered and visible in decoded MP4 |
| UI-246 | Catalogue:CARDS | Tag | Original preset verified in MP4 |
| UI-247 | Catalogue:CARDS | Comment | Original preset verified in MP4 |
| UI-248 | Catalogue:CARDS | Ballot | Local preset rendered and visible in decoded MP4 |
| UI-249 | Catalogue:CARDS | Editorial page | Original preset verified in MP4 |
| UI-250 | Catalogue:CARDS | Stamp | Original preset verified in MP4 |
| UI-251 | Catalogue:STICKERS | Subscribe pill | Local preset rendered and visible in decoded MP4 |
| UI-252 | Catalogue:STICKERS | Emphasis underline | Local preset rendered and visible in decoded MP4 |
| UI-253 | Catalogue:STICKERS | Pointing arrow | Local preset rendered and visible in decoded MP4 |
| UI-254 | Catalogue:STICKERS | Confetti | Local preset rendered and visible in decoded MP4 |
| UI-255 | Catalogue:STICKERS | Flame | Local preset rendered and visible in decoded MP4 |
| UI-256 | Catalogue:STICKERS | Cross | Local preset rendered and visible in decoded MP4 |
| UI-257 | Catalogue:STICKERS | Rocket | Local preset rendered and visible in decoded MP4 |
| UI-258 | Catalogue:STICKERS | Alert | Local preset rendered and visible in decoded MP4 |
| UI-259 | Catalogue:STICKERS | Heart | Local preset rendered and visible in decoded MP4 |
| UI-260 | Catalogue:STICKERS | Chart up | Local preset rendered and visible in decoded MP4 |
| UI-261 | Catalogue:STICKERS | Clock | Local preset rendered and visible in decoded MP4 |
| UI-262 | Catalogue:STICKERS | Analytics | Local preset rendered and visible in decoded MP4 |
| UI-263 | Catalogue:STICKERS | Rocket launch | Local preset rendered and visible in decoded MP4 |
| UI-264 | Catalogue:STICKERS | Data analysis | Local preset rendered and visible in decoded MP4 |
| UI-265 | Catalogue:STICKERS | Money | Local preset rendered and visible in decoded MP4 |
| UI-266 | Catalogue:STICKERS | AI | Local preset rendered and visible in decoded MP4 |
| UI-267 | Catalogue:STICKERS | Contact | Local preset rendered and visible in decoded MP4 |
| UI-268 | Catalogue:STICKERS | Target hit | Local preset rendered and visible in decoded MP4 |
| UI-269 | Catalogue:STICKERS | Travel | Local preset rendered and visible in decoded MP4 |
| UI-270 | Catalogue:STICKERS | Social marketing | Local preset rendered and visible in decoded MP4 |
| UI-271 | Catalogue:STICKERS | Subscribe button | Local preset rendered and visible in decoded MP4 |
| UI-272 | Catalogue:STICKERS | Saving | Local preset rendered and visible in decoded MP4 |
| UI-273 | Catalogue:STICKERS | Growth | Local preset rendered and visible in decoded MP4 |
| UI-274 | Catalogue:STICKERS | Traffic | Local preset rendered and visible in decoded MP4 |
| UI-275 | Catalogue:STICKERS | Social media | Local preset rendered and visible in decoded MP4 |
| UI-276 | Catalogue:STICKERS | Charts up | Local preset rendered and visible in decoded MP4 |
| UI-277 | Catalogue:STICKERS | Study | Local preset rendered and visible in decoded MP4 |
| UI-278 | Catalogue:STICKERS | Medical | Local preset rendered and visible in decoded MP4 |
| UI-279 | Catalogue:STICKERS | Road trip | Local preset rendered and visible in decoded MP4 |
| UI-280 | Catalogue:STICKERS | Revenue | Local preset rendered and visible in decoded MP4 |
| UI-281 | Catalogue:STICKERS | Gaming | Local preset rendered and visible in decoded MP4 |
| UI-282 | Catalogue:STICKERS | Gaming community | Local preset rendered and visible in decoded MP4 |
| UI-283 | Catalogue:SHAPES | Circle | Local preset rendered and visible in decoded MP4 |
| UI-284 | Catalogue:SHAPES | Square | Local preset rendered and visible in decoded MP4 |
| UI-285 | Catalogue:SHAPES | Triangle | Local preset rendered and visible in decoded MP4 |
| UI-286 | Catalogue:SHAPES | Diamond | Local preset rendered and visible in decoded MP4 |
| UI-287 | Catalogue:SHAPES | Star | Local preset rendered and visible in decoded MP4 |
| UI-288 | Catalogue:SHAPES | Cross | Local preset rendered and visible in decoded MP4 |
| UI-289 | Catalogue:SHAPES | Left arrow | Local preset rendered and visible in decoded MP4 |
| UI-290 | Catalogue:SHAPES | Right arrow | Local preset rendered and visible in decoded MP4 |
| UI-291 | Catalogue:SHAPES | Up arrow | Local preset rendered and visible in decoded MP4 |
| UI-292 | Catalogue:SHAPES | Down arrow | Local preset rendered and visible in decoded MP4 |
| UI-293 | Catalogue:SHAPES | Ring | Local preset rendered and visible in decoded MP4 |
| UI-294 | Catalogue:SHAPES | Hexagon | Local preset rendered and visible in decoded MP4 |
| UI-295 | Catalogue:EFFECTS | Background blur | Editor backdrop and decoded MP4 letterbox verified |
| UI-296 | Catalogue:EFFECTS | Blur | Timed blur verified in MP4 |
| UI-297 | Catalogue:TRANSITIONS | Dip to black | Verified in MP4 with source audio |
| UI-298 | Catalogue:TRANSITIONS | Dip to white | Verified in MP4 with source audio |
| UI-299 | Catalogue:TRANSITIONS | Flash | Verified in MP4 with source audio |
| UI-300 | Catalogue:TRANSITIONS | Wipe across | Verified in rendered preview and MP4 |
| UI-301 | Catalogue:TRANSITIONS | Wipe up | Verified in rendered preview and MP4 |

## Final checks

- TypeScript, production frontend build, 13 focused frontend tests and 20 backend tests passed.
- The seeded catalogue test saves and reloads all 60 presets, exports them in groups and inspects the intended MP4 windows. It checks presence, while the mounted editor test checks selection and editability.
- Preset labels are English in the picker. Controls and category labels follow the application locale.

## References

- [FFmpeg filters](https://ffmpeg.org/ffmpeg-filters.html)
- [FFmpeg transition input contract](https://ffmpeg.org/pipermail/ffmpeg-cvslog/2021-April/127243.html)
- [Lottie Web license](https://github.com/airbnb/lottie-web/blob/master/LICENSE.md)
