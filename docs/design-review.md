# Athayasai interface refresh

Approved direction: A for staff, B for customers. Retains the original black and orange palette and the five staff views; the QR route remains `?qr=TBL-XX`.

- Staff: persistent navigation on desktop, compact navigation on phones, selected-table drawer with confirmed items and total, keyboard dismissal/focus restoration, consistent type and primary actions.
- Customer: larger food photographs, readable horizontal menu cards, sticky categories and cart total. Category navigation respects reduced motion. Images under `/menus/` resolve under the GitHub Pages base path.
- Shared: labelled login fields, sign-in progress/error feedback, data-loading placeholders and retry, empty states, focus rings and deeper orange behind white action text for contrast.
- Artwork: the original user-supplied JPG is included in `src/assets/athayasai-logo.jpg` and shared across login, staff and customer screens without altering it.

## Verify

```sh
npm ci
npm run build
npm run test:design
```

The design suite intercepts Supabase requests with fixtures. It covers desktop/mobile navigation, both themes, table totals and drawer keyboard behavior, required login inputs, quantity/modifier pricing, cart removal and overflow. It never writes to the restaurant database. Set `CHROMIUM_PATH` to a local Chromium executable, or install the Playwright Chromium browser when one is not already installed.

A read-only review of the live customer menu loaded 39 menu items. The supplied staff login was rejected with HTTP 400, so staff views were verified with isolated fixtures. No table, order, kitchen, billing, payment or refund command was run against live data. No password or auth token is stored in this repository.

Work remains on `design/athayasai-staff-a-customer-b`; it has not been pushed or deployed. The existing Pages workflow still deploys only `main`.
