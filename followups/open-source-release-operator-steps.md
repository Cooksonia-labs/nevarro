# Open-source release — steps only an operator can take

> **Status: Open.** The release merged and the public repository exists
> (2026-12-08). These steps change account settings or live infrastructure, so
> they were not taken from the repository.

## How the two repositories fit together

- **`Cooksonia-labs/nevarro-archive` (private)** — where all work happens. Railway
  deploys from it, exactly as before the release; nothing in Railway changed.
- **`Cooksonia-labs/nevarro` (public)** — the open-source copy.
  `.github/workflows/sync-public.yml` copies the files of `main` into it after
  every push. It never copies history.

## 1. Connect the sync (needed once)

The sync needs a token that can write to the public repository.

1. Create a fine-grained token at
   [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new):
   - **Name** `nevarro-public-sync`; **Expiration** 1 year (diarise renewal).
   - **Resource owner** `Cooksonia-labs`.
   - **Repository access** → Only select repositories → `Cooksonia-labs/nevarro`.
   - **Permissions** → Repository permissions → **Contents: Read and write**
     and **Workflows: Read and write**. Leave everything else as it is.
   - **Generate token** and copy it.
2. If the organization requires approval for fine-grained tokens, approve it
   under Cooksonia-labs → Settings → Personal access tokens → Pending requests.
3. In `Cooksonia-labs/nevarro-archive` → Settings → Secrets and variables →
   Actions → **New repository secret**: name `PUBLIC_REPO_TOKEN`, paste the
   token, **Add secret**.
4. Actions tab → **Sync to public repository** → **Run workflow** → `main`.
   A green run means the public repository is up to date.

## 2. Public repository settings

In `Cooksonia-labs/nevarro` → Settings:

- **Advanced Security** (named _Code security_ on some accounts): turn on
  Private vulnerability reporting (the security link in `SECURITY.md` needs
  it), Dependabot alerts, Secret scanning and Push protection.
- **General** → Features: leave Issues on. Pull requests stay on; accepted ones
  are applied in the private repository (`CONTRIBUTING.md`).
- **About** (gear on the repo's front page): description, website
  `https://nevarroapp.com`, topics.
- No branch protection on its `main`: the sync is its only writer, and a rule
  requiring checks would block the sync.

## 3. Production

1. **Analytics key.** Analytics load only when the web build is given
   `VITE_POSTHOG_KEY` (and `VITE_POSTHOG_HOST`). Add both to the Railway `web`
   service and redeploy it — `VITE_*` values are baked in at build time.
2. **Demo account.** Confirm production has no account for the local-dev demo
   credentials in the README (`demo@nevarroapp.com`, and the older
   `demo@flimsi.app`). Those credentials are public by design for local use.

## 4. Decisions and reviews

1. **Terms of Service.** Rewritten for the free AGPL release (English and
   French). The liability cap is "what you paid us in the prior 12 months",
   which is nothing for a free service; worth a lawyer's look.
2. **Privacy page.** See [`privacy-policy-accuracy.md`](privacy-policy-accuracy.md).
3. **Contributor licence agreement** before merging outside code, if code may
   be reused in a closed product.

## 5. Session signing keys (SECURITY-REVIEW F-8)

The code ships; it takes effect only when keys are deployed. Follow
[docs/SELF-HOSTING.md](../docs/SELF-HOSTING.md) → "Session signing keys":

1. `pnpm --filter @nevarro/api jwt-keygen`; set `JWT_SIGNING_KEY` on `api` and
   `worker` (leave `JWT_ACCEPT_HS256=true`).
2. Set `JWT_PUBLIC_KEY` on `search` and remove its `JWT_SECRET`.
3. After the longest-lived HS256 token has expired (90 days covers extension
   tokens), set `JWT_ACCEPT_HS256=false` on `api` and `worker`.

## Not in this file

Two remaining security items concern deployed credentials and repository
settings. They are tracked privately and are not listed here.
