# Server-side spoken audio — `/issues/:id/audio` has no caller, and Gemini cannot fill it

**Status: Open** — deliberately not built on `fix/reader-listen-crash-gemini` (2026-10-09).
That branch fixed the reader's Listen crash and made AI-summary failures legible; this is
the separate, larger piece it uncovered.

## What's true today

- `GET /issues/:id/audio` (`apps/api/src/routes/issues.ts`) is **built and live**. It
  summarises the edition and synthesizes speech, gated on
  `isSummaryConfigured && isTtsConfigured`.
- **Nothing calls it.** There is no `getIssueAudio` on `ApiClient`
  (`packages/api-client/src/client.ts`), no hook in `packages/hooks`, and no reference in
  `apps/web/src`. It is live-but-dead server code. A comment in `ListenButton.tsx` used to
  advertise it as an available premium path; that comment has been corrected.
- Its `requirePlan(config, 'PAID')` preHandler is **a permanent no-op** —
  `PLAN_ENFORCEMENT` is zod-transformed to literal `false` regardless of input (Stripe was
  removed), and `requirePlan` short-circuits on it. So the route is open to free users; the
  only real gate is `TTS_API_KEY`.
- `TTS_API_KEY` is unset in every local env file, and there is no OpenAI-compatible
  credential anywhere in the project.

## Why Gemini does not simply drop in

`synthesizeSpeech` (`apps/api/src/services/ai-voice.ts`) is hardcoded to an OpenAI-shaped
`POST {TTS_BASE_URL}/audio/speech` with a bearer token, returning `audio/mpeg`. Gemini's
OpenAI-compatibility layer covers chat and embeddings, **not** `/audio/speech`. This is
already recorded as a decision in `followups/ai-provider-abstraction.md` and
`docs/DEPLOY-NOW.md`.

Gemini _does_ have native TTS, but on its own shape: `generateContent` with
`responseModalities: ['AUDIO']` and
`speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`. Those interfaces are confirmed
present in the installed `@google/genai` (`^2.17.1` — `SpeechConfig`, `VoiceConfig`,
`PrebuiltVoiceConfig`, `Part.inlineData`, `Modality.AUDIO`).

**The unverified part, and the reason this is a build rather than a config change:** the
returned audio encoding. Gemini native TTS is widely documented as returning raw 24 kHz
16-bit PCM, which a browser `<audio>` element **cannot play** without a WAV container. The
current docs do not pin it down, so step one is to call it and read
`inlineData.mimeType` — not to assume. Shipping a PCM buffer as `audio/mpeg` would produce
a silent player and no error.

## Safe resume sequence

1. Get a working `GEMINI_API_KEY` first (see below) and confirm
   `pnpm --filter @nevarro/api gemini:smoke` passes. Without that, nothing here is testable.
2. Call Gemini TTS once and **print `inlineData.mimeType`**. Decide the container from what
   it actually says.
3. Add `TTS_PROVIDER` (`openai` | `gemini`, default `openai`) beside the existing `TTS_*`
   block in `config.ts`, and a `gemini` branch for synthesis reusing `GEMINI_API_KEY` so one
   credential lights up both summaries and audio.
4. **The vendor SDK call must live in `apps/api/src/services/ai/providers/`.**
   `eslint.config.js` and `apps/api/tests/vendor-sdk-boundary.test.ts` fence every vendor SDK
   import to that directory, and the latter also catches an SDK declared in a
   browser-bundled workspace's `package.json`.
5. If the bytes are PCM, prepend a 44-byte WAV header server-side and return `audio/wav`.
   `SynthesisResult` already carries `contentType`, so the route itself needs no change.
6. **Audit the gate, don't just add the branch.** `isTtsConfigured` is
   `Boolean(config.TTS_API_KEY)`, so a fully working Gemini TTS setup would still 503.
   `followups/ai-provider-abstraction.md` records the same mistake once already:
   `scripts/sample-insights.ts` refused to run on a credentialled Gemini deploy because it
   checked `config.ANTHROPIC_API_KEY` directly instead of `hasProviderCredential`. Sweep for
   the vendor-specific variable name, not just for compile errors.
7. Only then wire a client caller (`getIssueAudio` + a hook), as an **upgrade** over browser
   speech when configured. Browser speech must stay the fallback so the button never
   dead-ends — it is the zero-config path and it works with no credential at all.
8. Decide explicitly whether `apps/mobile` gets it. It has no AI surfaces today.

## Also open: the local Gemini credential is for the wrong vendor

`apps/api/.env` carries `AI_PROVIDER=gemini` and `AI_MODEL=gemini-3.1-flash-lite` (both
correct) and a non-empty `GEMINI_API_KEY` that **is not a Google key** — 53 characters,
contains a `.`, no `AIza` prefix, where an AI Studio key is `AIza` + 35 url-safe-base64
characters. It is a real secret for some other service.

`loadConfig` now rejects that shape at boot with a message naming the fix, rather than
letting `hasProviderCredential`'s presence check call Gemini and turn every AI surface into
a 500. Get a real key at <https://aistudio.google.com/apikey>. Until then,
`AI_PROVIDER=fake` runs every AI surface with no network and no credential.

## Not in scope here

Per-feature Gemini model vars (under Gemini every surface shares `AI_MODEL`, so the
per-edition insights pipeline loses the cheaper dedicated model `ANTHROPIC_MODEL` gave it —
recorded in `followups/ai-provider-abstraction.md`), the daily podcast digest
(`buildDigestScript` is built but unrouted), and reviving `PLAN_ENFORCEMENT`.
