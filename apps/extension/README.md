# @nevarro/extension

Manifest V3 browser extension (Chrome + Firefox) that clips web articles into
your Nevarro inbox.

## Dev

```sh
pnpm install
pnpm --filter @nevarro/extension dev      # vite + crxjs HMR
pnpm --filter @nevarro/extension build    # outputs dist/
pnpm --filter @nevarro/extension package  # zips dist/ -> nevarro-clipper.zip
```

Load `dist/` as an unpacked extension at `chrome://extensions` (Developer mode → Load unpacked).

Set the API base URL on the options page if you are not pointed at `http://localhost:3000`.

## What it does

- **Popup** — sign in with your Nevarro email/password; the extension exchanges
  the resulting session token for a 90-day bearer via `POST /auth/extension`
  and stores it in `chrome.storage.local`. Click "Clip this page" to run
  Mozilla Readability on the current tab and `POST /clips` to your inbox.
- **Right-click on a link** — "Save link to Nevarro" calls `POST /clips/by-url`,
  which fetches the URL server-side and stores it as a web clip.
- **Toast** — saved clips show an in-page "Saved to Nevarro — open" toast with
  a deep link to the new inbox item.

Clipped articles share the existing reading view; the inbox marks them with a
"Web clip" badge.

## Notes

- Icons (`icons/icon-16.png` etc.) are not yet checked in — Chrome will load
  the extension without them but log a warning. Drop PNGs in `icons/` before
  publishing.
