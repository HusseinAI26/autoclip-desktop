# Decisions and corrections

- The Library master plan is authoritative; its M09 is **Properties, Keyframes and Scenes**. The earlier workspace report that labelled M09 as installed-app/package acceptance was mis-scoped. It is superseded by this decision and must not be used as a milestone completion claim.
- Keep the established source baseline and integration overlay. Do not modify the reference app or originals.
- Do not expose the existing Celery `revoke(terminate=True)` routine as cancellation for active work: terminating the worker is not cooperative job cancellation and may interrupt unrelated work.
- A local pointer simulation is useful regression evidence but is not equivalent to live pointer interaction in the installed application.
- Real public URL behavior cannot be marked successful from a DNS failure or a mocked extractor result.
- M09 remains gated while any of M03/M04/M06/M07 is not CLOSED.
