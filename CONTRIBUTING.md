# Contributing to Nevarro

Thanks for helping. This guide covers how to get set up, what a good change looks like here, and
what CI checks before anything merges.

By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go
through [SECURITY.md](SECURITY.md), never a public issue.

## Before you start

- **Bugs:** open an issue with steps to reproduce, what you expected and what happened.
- **Small fixes** (typos, an obvious bug, a missing test): open a pull request directly.
- **Anything larger** — a new feature, a new dependency, a schema change, a change to how mail is
  ingested — open an issue first so the approach can be agreed before you spend time on it.

Several behaviours in this codebase look like bugs but are deliberate decisions, and are recorded
as such: the digest never shows an unread count, the reader is shown only their own alias, the
icon set is capped at ten glyphs, and so on. [CLAUDE.md](CLAUDE.md) lists them under the area they
belong to. If a change reverses one, say so in the issue.

## Setting up

```bash
git clone https://github.com/Cooksonia-labs/nevarro.git
cd nevarro
pnpm start:local          # Docker services, migrations, demo data, API + web
```

See the [README](README.md#quick-start-local-development) for the manual steps and
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the pieces fit together.

## Making a change

1. **Branch** from `main`: `feat/short-slug`, `fix/short-slug`, `docs/short-slug`.
2. **Keep it to one concern.** If your commit subject needs an "and", split it.
3. **Write tests.** Backend tests live in `apps/api/tests/`, web tests in `apps/web/tests/`,
   search-service tests in `services/search/tests/`. A bug fix comes with a test that fails
   without it.
4. **Follow the conventions** below and the area notes in [CLAUDE.md](CLAUDE.md).
5. **Open a pull request** against `main` and fill in the template.

### How an accepted change lands

This repository is published from the maintainers' development repository, which is
also where the hosted service deploys from; every change there is copied here
automatically. So a pull request is reviewed and discussed here as normal, but it is not
merged with the button: once it is approved, a maintainer applies it in the development
repository with you credited as co-author, and it arrives back here in the next sync. Your
pull request is then closed with a link to that change.

### Commit messages

[Conventional commits](https://www.conventionalcommits.org/): `type(scope): subject`, with the
subject in the imperative, lower case, and no trailing full stop.

```
feat(api): add a per-sender mute
fix(web): keep the reader theme after a reload
docs: explain inbound mail for self-hosters
```

Types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `build`, `ci`. Common scopes: `api`,
`web`, `mobile`, `extension`, `search`, `db`, `ui`.

### Code conventions

- TypeScript everywhere outside `services/search` (Python). Components are `PascalCase.tsx`;
  other files `kebab-case.ts`.
- Database models are `PascalCase` singular in `schema.prisma`, mapped to `snake_case` tables and
  columns. Every schema change ships as a Prisma migration in the same pull request.
- UI uses the tokens, typography steps, ten curated icons and state components in `@nevarro/ui`.
  No arbitrary font sizes, no inline hex colours, no new icon imports from `lucide-react`.
- Every animation is gated on `useMotionEnabled()`. Toasts go through `useToast()`; `alert()` is
  not used.
- Text must pass WCAG AA contrast; `apps/web/tests/contrast.test.ts` enforces it.
- Only `apps/api/src/services/ai/providers/` may import an AI vendor's SDK.
- No secrets in code. New configuration goes through `apps/api/src/config.ts` and is documented in
  `.env.example` in the same change.
- Public copy is translated into all 20 supported languages, or falls back to English through
  `useCopy`. Don't machine-translate the Terms or Privacy pages.

## Checks

Run these before you push. The pre-commit hook runs ESLint and Prettier on staged files.

```bash
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test                                  # needs `docker compose up -d` for the API suite
(cd services/search && pytest)             # if you touched the search service
(cd apps/mobile && npx tsc --noEmit)       # if you touched the mobile app
```

CI runs the same checks plus Playwright end-to-end tests, axe and Lighthouse accessibility
checks, and Docker image builds for all four services. A pull request merges when every check is
green and the branch is up to date with `main`. Merges are squashed.

## Licensing of contributions

Nevarro is licensed under the [GNU AGPL v3.0](LICENSE). By submitting a contribution you agree
that it is your own work (or you have the right to submit it) and that it is licensed under the
same terms. Please don't submit code copied from projects under incompatible licences.

## Getting help

Ask in an issue. For anything private, email **hello@nevarroapp.com**.
