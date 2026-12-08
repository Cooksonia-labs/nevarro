# One Gemini credential, referenced — not three copies

**Status: Blocked on a dashboard step, 2026-09-06.** The consolidation itself is
two commands per service and reversible. It cannot start until a project-level
shared variable exists, and **the Railway CLI cannot create one** — there is no
project/shared scope in `railway variable`, only `--service`. That is the whole
blocker.

## Where it stands

`GEMINI_API_KEY` is set as a **literal, independently-pasted 53-character value
on three services**: `api`, `worker`, `search`. Verified by length only; the
value has never been printed.

| service  | `GEMINI_API_KEY`  | what breaks if it is wrong                               |
| -------- | ----------------- | -------------------------------------------------------- |
| `api`    | literal, 53 chars | Ask, per-edition insights, issue summaries, stack review |
| `worker` | literal, 53 chars | queued summary + insight jobs                            |
| `search` | literal, 53 chars | query interpretation (the learning loop)                 |

Three copies means a rotation is three edits, and a rotation that misses one
leaves a service authenticating with a revoked key — which surfaces as a feature
that silently stops working, not as a deploy failure.

## Why this is not done yet

An earlier attempt set `GEMINI_API_KEY=${{shared.GEMINI_API_KEY}}` on `search`.
It resolved to the **empty string**, because no such shared variable existed.

That was worth being careful about, because "the reference resolved empty" and
"the CLI does not resolve `${{...}}` templates when listing" look identical from
outside. They were told apart with a throwaway probe —
`TMP_REF_PROBE=${{RAILWAY_PROJECT_NAME}}`, which came back as
`"Nevarro Production"`. So the CLI _does_ resolve templates, and an empty result
meant the shared variable genuinely was not there.

**This is the reason `api` and `worker` were left alone.** Had the same reference
been applied to them on the assumption that the shared variable existed, all
three services would have been left holding an empty credential, and Ask,
insights, summaries and stack review would have gone dark together with nothing
in a deploy log to say why.

## The step only a human can take

In the Railway dashboard: **Project → Settings → Shared Variables** (project
scope, not service scope) → add `GEMINI_API_KEY` with the current value.

Take the value from `.deploy-secrets.env`, or read it off any one of the three
services. **Rotate it first** — see the note at the bottom.

## Then, per service

Run against one service and stop, rather than all three at once:

```bash
# 1. Confirm the shared variable actually resolves BEFORE touching a real key.
railway variable set 'TMP_REF_PROBE=${{shared.GEMINI_API_KEY}}' --service search --skip-deploys
railway variable list --service search --kv | awk -F= '/^TMP_REF_PROBE=/{print "resolved length=" length(substr($0,15))}'
# 53 = the shared variable exists and resolves. 0 = it does not; STOP.
railway variable delete TMP_REF_PROBE --service search --skip-deploys

# 2. Only then, replace the literal with the reference.
railway variable set 'GEMINI_API_KEY=${{shared.GEMINI_API_KEY}}' --service search

# 3. Verify the service still has a working credential, not an empty one.
curl -s https://search.nevarroapp.com/health   # "query_ai": true
```

Order matters: **`search` first.** It is the only one of the three whose
credential state is visible in one HTTP call (`query_ai` on `/health`), and the
only one where an empty key degrades to a documented inert path rather than to a
user-visible failure. Do `api` and `worker` after it is proven, and check an
actual AI surface after each — a summary or an Ask turn — because neither
service reports its credential state on a health endpoint.

## Oracle

`railway variable list` on all three showing `${{shared.GEMINI_API_KEY}}` rather
than a literal, `search`'s `/health` still reporting `"query_ai": true`, and one
real AI response from `api`. Anything less is a description.

## Rollback

Re-set the literal on the affected service. The old value is in
`.deploy-secrets.env`; keep that file until all three are proven, because the
reference form does not carry the value and there is nothing to read it back
from if the shared variable is deleted.

## Rotate the key first

**The current key was pasted into a chat transcript on 2026-09-06 and must be
treated as compromised.** Rotate it in Google AI Studio, then use the new value
when creating the shared variable — that way the consolidation and the rotation
are one operation instead of two, and the three literals are replaced by a
reference to a key that was never exposed.

## Related

- [`discovery-query-understanding.md`](discovery-query-understanding.md) — what
  the `search` copy of this key is for.
- [`branch-hygiene-after-squash-merge.md`](branch-hygiene-after-squash-merge.md)
