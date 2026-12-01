# Legal review: importing videos by URL (yt-dlp) — plan 8

This is an engineering summary to help the owner decide, not legal advice. Before selling, have a lawyer
in the countries you sell to confirm it.

## What the feature does
"Generate clips" → URL downloads a video from YouTube, Twitch, Kick or Bilibili with the open-source
`yt-dlp` library (Unlicense, public domain), then edits it locally.

## Risks
1. **Platform terms.** YouTube's Terms of Service do not allow downloading content except where YouTube
   offers a download option or has written permission. Twitch/Kick have similar terms. Breaking a site's
   terms is mainly a contract matter between the user and the site, but a tool sold *for* that purpose
   carries reputational and platform risk (store listings, payment processors).
2. **Copyright.** Clipping someone else's video and re-posting it can infringe copyright. YouTube's
   reused-content rule and Meta's unoriginal-content rule (2025) also cut monetization/reach for clips
   without meaningful changes, even with permission.
3. **Anti-circumvention.** yt-dlp handles YouTube's signature/JS challenges (via `yt-dlp-ejs`). In some
   countries (e.g. the US under DMCA §1201, the EU under the InfoSoc directive) tools that circumvent
   technical protection measures are restricted; this is the main legal question for selling.

## What AutoClip does now (1.6.9)
- **Rights confirmation:** a URL import only starts after the user ticks "I own this video or have
  permission to use it (for example my own stream or a video licensed to me)".
- **Originality check before posting** (plan 7): each clip shows whether it has the user's voice, face
  and real edits, with links to YouTube's and Meta's rules.
- **Local files first:** uploading a file needs no download at all.

## Options for the sale build (owner's decision)
1. **Keep it, framed for own content** (current): streamers clip their own VODs, which is the main use.
   Keep the confirmation and say so in the store text and terms of use.
2. **Allow-list own channels:** only allow URLs from channels the user connected (OAuth) — strongest, needs
   account integration.
3. **Remove URL import from the sale build:** files only (streamers export VODs from Twitch/YouTube Studio).

Recommendation: option 1 now, option 2 when publishing accounts are connected anyway (plan 7 posting).
Add a Terms of Use line: the user is responsible for having the rights to every video they import.
