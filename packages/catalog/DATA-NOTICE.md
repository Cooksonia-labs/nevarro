# Newsletter catalog — data notice

The catalog in this package (`src/publications.json`, `data/crawled.json`) and the
search service's seed (`services/search/data/seed_newsletters.json`) list publicly
available newsletters so readers can find and subscribe to them.

## What each entry holds

Only facts a publication publishes about itself:

- its name, author or publisher name, and web domain;
- its public signup page;
- a short description, usually the publication's own tagline or meta description;
- a topic category and region, assigned by the project.

No subscriber data, no issue content and no private contact details are included.
Personal email addresses that appeared in scraped descriptions were removed before
the repository was published, and new entries should be held to the same rule.

## Licence

The code in this repository is licensed under AGPL-3.0 (see [`LICENSE`](../../LICENSE)).
The names, descriptions and trademarks in the catalog belong to their publishers.
The catalog is included so the software works out of the box, not as a grant of any
right in that third-party material. If you redistribute it, you are responsible for
doing so in a way that respects those rights.

## Research data

`services/search/data/` also holds measurement files (`submit_sample*.json`,
`signup_fingerprint.json`, `blocked_feed_recheck*.json` and similar) recorded while
building the signup and feed tooling. They contain excerpts of public signup pages,
with third-party tracking keys redacted. They are used by tests and analysis scripts
and are not served to users.

## Removal requests

If you run a newsletter and want it removed or corrected:

- use the request form at **https://nevarroapp.com/publishers/request**,
- open an issue on the repository, or
- email **hello@nevarroapp.com** with the publication's domain.

Removal from this repository also removes it from the hosted directory at
nevarroapp.com on its next deploy. Copies of the catalog in other people's forks are
outside our control.
