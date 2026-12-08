/**
 * The reader's "Listen" switch.
 *
 * Off since 2026-10-09, by request: Listen is out of the reading view until the
 * voice story is finished. Everything behind it stays in the tree — the Web
 * Speech engine (`tts-context.tsx`), the global mini-player
 * (`components/issue/TTSMiniPlayer.tsx`), their tests and the `useTTS` wiring in
 * both reader surfaces. Turning it back on is flipping this one constant.
 *
 * Worth knowing before flipping it: the control this hides **works**, and needs
 * no credential — it is browser speech reading the whole edition, fixed in #642
 * after a react-router `<Link>` rendered outside the router and blanked the app.
 * It was withdrawn as a product decision, not because it is broken.
 *
 * **Scope is every "Listen" the app offers**, which is four controls across two
 * different implementations — worth knowing before flipping this back on:
 *
 * - The **reader** (`ReaderOverlay`, `IssuePage`) speaks the whole edition with
 *   browser speech via `useTTS`. No credential, and it works.
 * - The **Home hero** (`HeroListen`) and the **inbox preview**
 *   (`ListenButton`) fetch a server-side AI summary and read *that* aloud, so
 *   they need `GEMINI_API_KEY`.
 *
 * The second pair is hidden for a second reason on top of the product decision:
 * the configured Gemini credential is currently a token for another service, so
 * those buttons could only ever answer with an error. Restoring them should wait
 * on a working key — see `followups/gemini-tts-audio-route.md`.
 *
 * A module constant rather than a `VITE_*` env var, matching `lib/beta.ts`:
 * there is no client feature-flag system here, `import.meta.env` is untyped in
 * this app, and the value is the same in every environment.
 *
 * Typed `: boolean` deliberately — the same reason `BETA` is. Without it
 * TypeScript narrows to the literal `false`, marks every enabled branch
 * unreachable, and lint starts deleting the code this flag exists to keep.
 */
export const READER_LISTEN_ENABLED: boolean = false;
