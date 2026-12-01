# AutoClip M13 acceptance

- One Click Edit previews captions, opening hook, stock footage and a silence cut. Caption and hook controls start from the draft settings, automatic stock starts disabled for an unconfigured draft, and silence cutting is opt-in on each preview. Enabling an empty hook uses the draft title. Silence cutting uses measured source audio. Drafts with incompatible timed layers, transitions or speed changes reject the cut with an explanation so their timelines do not drift. Automatic packages retain their own hook, caption style and timing rules.
- Ask AI sends the request, title, hook and language to the configured text provider. Pydantic strictly validates a finite set of edit fields and rejects unknown keys, malformed values and empty edits. The proposal never updates persistent workspace state. The editor shows the before/after changes, discards stale proposals and applies only after confirmation through existing undo/save/export. The API waits up to 35 seconds. The client aborts waiting and discards late responses. Cancellation does not promise to stop a request already dispatched upstream. Failed and cancelled requests can be tried again.
- One local style slot stores only captions, opening hook visibility, automatic stock and optional caption animation. It does not contain source identifiers, media, text or times. Automatic stock uses the existing Pexels path, which reports skips when unavailable.
- MP4 export and rollback passed with a controlled proposal. The mounted editor test verifies proposal preview, cancellation, ignored late results and apply. Backend tests cover malformed responses, failure, timeout, actual FFmpeg silence detection and path integration. Final build, 16 frontend tests and 39 distinct backend tests passed.
- Live provider acceptance remains open. The local configuration reported DashScope qwen-plus unavailable without credentials, and Ollama port 11434 was not listening. The long analysis/production workflow was not run.

## References

- [Qwen structured output](https://www.alibabacloud.com/help/en/model-studio/qwen-structured-output)
