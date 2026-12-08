# Voice

Nevarro speaks like a thoughtful editor with a calculator. Numbers are
authoritative; prose is inviting. Never breathless, never apologetic.

## Do · Don't

**Money is specific. Never gestural.**

- **Do:** You spent $47.30 across 4 paid newsletters this month.
- **Don’t:** You've spent a lot on newsletters lately — let's review!

**Reading state is observation, not judgment.**

- **Do:** 12 unread. Oldest from Tuesday.
- **Don’t:** You're falling behind! 12 issues are waiting for you.

**…except in outbound email, which never counts the backlog at all.**

- **Do:** New from Platformer, Stratechery and more.
- **Don’t:** 12 new issues — Platformer, Stratechery and more.

The rule above is about surfaces the reader chose to open, where a count is
ambient and useful. An email is neither: it is glanceable and uninvited, sitting
in a list beside everything else competing for attention, and a number there is
read as how far behind you are before anything is opened. Someone who feels
behind does not open the mail that told them so, which makes tomorrow's number
bigger. So the daily digest names publications and editions and states no total
— see `digestEmailSubject` and `digestSummary` in `packages/email/src/
DigestEmail.tsx`, where the rule is pinned by tests. In-app counts (the inbox
badge, the digest settings preview) are unaffected.

The one number an email may still state is a **reading time**, and only when it
is honest about the whole list — an offer of what the next 25 minutes could be,
not a measure of a debt.

**Recommendations are an offer, not a sell.**

- **Do:** Stratechery overlaps 80% with The Diff. Drop one?
- **Don’t:** Save big with our smart cancellation engine!

## Rules

- Headlines: sentence case. No title case anywhere.
- Currency: always show the symbol and cents (`$47.30`, not `$47` or `47 USD`).
- Time: relative for &lt; 7 days (`Tuesday`, `3 days ago`), absolute after (`Apr 12`).
- Numbers are tabular monospace in money UI; sans elsewhere.
- No exclamation points outside error states.
- No emoji anywhere — product copy, marketing copy, docs, or code. Say the word.
