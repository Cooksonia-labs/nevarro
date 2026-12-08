# Flimsi identity direction

> **Nevarro visual identity (2026-07).** The visual identity moved to the
> **Nevarro folded-paper "N" monogram** and a lowercase "nevarro" wordmark
> (double-r in brand blue). Product copy still says Flimsi — the name change,
> if any, is a separate pass. Vivid brand colors (`--brand-blue #0061ff`,
> `--brand-blue-deep #0052d9`, `--brand-navy #0a2540`, `--brand-ice #bfd9ff`)
> are reserved for the **logo mark only**; interactive UI uses the AA-safe
> `accent` (now the deep fold blue `#0052d9` light / `#6ea8ff` dark) and
> `success` (emerald) tokens. Cool slate neutrals are unchanged.
>
> _Previous (Phase 4.15):_ two-tone indigo-blue + emerald petal mark with an
> indigo accent. The editorial-meets-financial _tone_ below still holds — only
> the color identity changed.

Original direction (Phase 4.1): **Financial leaning Editorial**.
Flimsi should feel authoritative when showing numbers and inviting when presenting prose.

## Why this direction

Flimsi is a cost-intelligence inbox for paid newsletters, so users need trust and calm clarity.
Pure Editorial risks feeling soft around money decisions; pure Financial risks feeling cold and transactional.
The blend keeps spend data precise while preserving a reading-first tone.

## Visual language

- **Neutral ramp**: 12-step warm neutrals (`n-50` → `n-950`) for paper-and-ink contrast in light and dark.
- **Brand accent**: one accent (`accent`) for primary emphasis and interaction.
- **Spend semantic**: one dedicated money color (`spend`) reserved for cost UI.
- **States**: `success` and `danger` only.
- **Constraint**: no multicolor rainbow palette for core charts or UI semantics.

## Typography intent

- Body copy defaults to clean sans serif.
- Brand wordmark and editorial moments use serif.
- Money and tabular figures are presented in monospaced/tabular contexts where precision matters.

## Logo system

- Single-color mark + wordmark lockup implemented with CSS-variable-aware fills.
- Mark and lockup are reviewed at 16, 32, 96, and 256px fixtures.
- If legibility degrades at 16px, geometry must be simplified before expansion.

## Asset updates in this phase

- Web: `apps/web/public/favicon.svg`, `apps/web/public/apple-touch-icon.png`, `apps/web/public/og-image.png`
- Mobile: `apps/mobile/assets/icon.png`, `apps/mobile/assets/splash.png`, `apps/mobile/assets/adaptive-icon.png`
- Voice guide: `packages/ui/src/brand/voice.md`
