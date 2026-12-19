---
title: API reference
status: current
last-verified: af22db0+ (2026-12-19); rarely-used heavy libraries (pdf-parse, imapflow, mailparser, @simplewebauthn/server) load on first use — "Startup footprint" convention (2026-12-19); previously 5ff8c8e+ (2026-12-17); `/sima-admin` mounted outside `/api` — the SI Master App admin contract, owned by platform/sima-admin.md (2026-12-17); previously 3044b4d+ (2026-12-11); `calendarPrefs` carries `archived` (calendars filed in the Calendars view's ARCHIVED section) (2026-12-11); previously a5fe180+ (2026-12-09); `/api/records/ws` pokes (and the silent push) now also reach every party to a resource-scoped record's shared calendar/trip — owner household + collaborators' households; behavior owned by features/calendar.md (2026-12-09); previously 6368cbb+ (2026-12-03); `GET /records/sync`'s resource lane now covers the caller's household-owned resources (household CalendarKey/TripKey envelopes + owned calendars with `calKeyVersion > 0`) as well as their member wraps, so an owning household reads collaborator-written shared-calendar events; behavior owned by features/calendar.md (2026-12-03); previously (working tree, 2026-11-27); **every `/api` response is uncacheable** — `Cache-Control: no-store` and no ETag (`app.set('etag', false)`), so no conditional GET is ever answered 304; iOS's URL cache had been replaying a week-old response's `X-Refreshed-Token` on a 304 and signing TestFlight builds 47–49 out seconds after every login (behavior owned by features/auth-identity.md "Session persistence & restore"; pinned in authFlows.integration.test.js) (2026-11-27); previously (working tree, 2026-10-27); `/api/calls/*` is 404 unless `AI_CALLS_ENABLED` is set, and `/billing/status` carries `features.aiCalls`. Previously 8f4f188+ (2026-09-23); pinned the **401-vs-403 convention** — 401 is reserved for a dead session (missing/expired token, revoked session row; the mobile client signs out on it), 403 for a failed credential input on a valid session; the wrong-current-password lanes on `PUT /auth/email`, `PUT /auth/password` and `DELETE /auth/account` moved 401→403 accordingly (behavior owned by features/auth-identity.md "Session persistence & restore"; pinned in authFlows.integration.test.js) (2026-09-23); 1b68f83+ (2026-09-06); documented `POST /form-assist`'s conversational contract (`messages` transcript alongside the legacy one-shot `prompt`; contract owned by features/ai-assistant.md) (2026-09-06); d3dea32+ (2026-08-22); `PUT/GET /settings`'s `calendarPrefs` gained `groupOrder` (the audience-section sequence), normalized and bounded on the same lane as its other id lists; contract owned by features/calendar.md (2026-08-22); 3cfa750+ (2026-08-15); documented `GET/PUT /recipe-schedule/session`'s version contract (sealed envelope + 409-with-current-version on stale `baseVersion`; legacy plaintext lane during the sealing transition) and `POST /recipes/from-url`'s SSRF-guard 400 — contracts owned by features/kitchen.md (2026-08-15); 3cfa750+ (2026-08-14); `/api/records/ws`'s change-stream lane made self-healing — 'close'/'end' now reconnect like 'error' (one restart per death), the 5s→60s backoff resets once the stream proves healthy (first change event or 30s alive), and death/recovery log loudly; a silent close previously killed cross-instance poke fanout until process restart (2026-08-14); 3cfa750+ (2026-08-13); `GET /records/sync` — fixed the cursor race that permanently skipped records: `serverTime` was stamped AFTER the query returned, so a write committing mid-pull (updatedAt < serverTime, absent from the response) fell forever behind the client's `$gt` cursor; `serverTime` is now captured before the query minus a ~5s overlap (`RECORDS_SYNC_OVERLAP_MS`), so such rows re-deliver on the next pull — clients reconcile idempotently by `_id` (2026-08-13); 1d42ed2+ (2026-08-12); `/api/invitations` gained the `reconcile` / `:id/merge` pair — retiring an event invitation once its two parties join one household (2026-08-12); ddaa21b+ (2026-08-09); documented the `/places/autocomplete` `type` contract and fixed the untyped lane — it filtered to `includedPrimaryTypes: ['establishment']`, so the "business or address" fields (event Location, trip-item location) could never match a street address; body-building extracted to the pure `autocompleteBody()` helper with unit coverage (2026-08-09); ddaa21b+ (2026-08-08); added the `/api/records/ws` record-change poke WebSocket (poke-and-pull: content-blind `{"type":"changed"}` frames on household record writes, session-auth'd upgrade, writer-session excluded; fed by `services/recordChanges.js` — write-route announcements + a Mongo change stream where a replica set exists) (2026-08-08); ddaa21b+ (2026-08-06); `/api/notifications` gained the stateless household event notify relay (`POST event-request`/`event-response` — client-chosen push strings, membership-validated, rate-limited, nothing stored; behavior owned by features/notifications.md) (2026-08-06); c2d18c0+ (2026-08-04); `PUT/GET /settings` accepts/echoes `calendarPrefs` — the user's calendar arrangement (colors / order / hidden / deleted built-ins / muted alerts), merged field-by-field so a partial payload can't blank the rest, validated (hex colors, string ids, 500-entry cap) with 400 on malformed input, `null` = never configured (2026-08-04); `GET /billing/status` gained the free-viewer-mode `viewer` counts, and `/records` now authorizes calendar-lane writes from the plaintext `scope` (403 for `view` collaborators / foreign-scope claims; trips exempt) (2026-07-31); added `/api/ecards` (plaintext occasion e-cards) (2026-07-28); added e-card photo endpoints (upload/serve/delete) (2026-07-28); `PUT/GET /settings` accepts/echoes personal `dayAlertTime` (HH:mm, empty=reset to 9am default; validated) (2026-07-29); `PUT/GET /settings` accepts/echoes `homeCity` — a coarse plaintext household home-area label (city + region/country) derived client-side from the home address (or hand-set) that grounds the calendar assistant's local suggestions without ever exposing the street address (2026-07-30); **the two calendar-level alert configs (Occasions + holidays) are now ACCOUNT settings** — `User.occasionAlerts` / `User.holidayAlerts`, carried on `GET`/`PUT /settings`, with the AsyncStorage keys demoted to a cache: that cache is account state wiped at sign-out, so holiday alerts a user set read back fine all session and were silently off again at the next sign-in; edits now write both, load adopts the account's config (rescheduling the window when it differs), an account with no config is seeded from a device holding a non-default one, and `offsets: []` stays a real "off" distinct from an unconfigured `null` (c2d18c0+, 2026-08-04); documented the recipe photo pair (`POST /recipes/photo` upload — no AI, no meter — and `PUT /recipes/:id/photo`, the claim that binds a file to a saved recipe because the sealed `imageUrl` is unreadable server-side) and the record-delete file cascade now reaping recipe photos alongside event attachments (2026-08-11)
code:
  - server/src/app.js        # the mount table — source of truth for what exists
  - server/src/routes/
  - server/src/routes/records.js
tests:
  - server/src/test/         # every integration suite boots the real app over in-memory MongoDB
  - server/src/test/startupFootprint.test.js   # heavy rare-path libraries stay out of server start
  - server/src/routes/places.test.js   # Places autocomplete: which field `type`s may narrow includedPrimaryTypes
---

# API reference

All routes are prefixed with `/api`, except the SI Master App admin contract
at `/sima-admin` (token-gated, 404 while unset; see
[sima-admin.md](sima-admin.md)). The route mount table in
[`server/src/app.js`](../../server/src/app.js) is the authoritative index; this
spec explains the shape and the parts that aren't obvious from the mounts.

## Conventions

- **Auth:** `Authorization: Bearer <JWT>` on everything except the public
  endpoints listed below. The token is issued by `/api/auth/login` (and the
  passkey/OTP flows) and stored on-device in `expo-secure-store`.
- **401 vs 403:** 401 means THIS SESSION IS DEAD (missing / expired token,
  revoked session row) — the mobile client signs the device out on it (scoped;
  see [auth-identity](../features/auth-identity.md) "Session persistence &
  restore"). A failed credential INPUT on a valid session — wrong
  `currentPassword` on `PUT /auth/email` / `PUT /auth/password`, wrong
  `password` on `DELETE /auth/account` — answers **403**. New session-authed
  routes MUST follow this split; a 401 for anything but session death signs
  real devices out.
- **Sliding session:** responses may carry an `X-Refreshed-Token` header; the
  admin (browser) client can only read it because it's in CORS `exposedHeaders`.
  The mobile client swaps its stored token for it only when the new token
  outlives the one it holds (auth-identity.md "Session persistence & restore").
- **Nothing is cacheable:** every `/api` response carries
  `Cache-Control: no-store` and no `ETag`, and the API never answers `304`
  (`app.set('etag', false)`). The API is a per-session surface whose response
  headers carry session material; a client-side HTTP cache replaying an old
  response (iOS's NSURLCache did, on a 304, handing the app a week-old
  `X-Refreshed-Token`) is a sign-out bug. A route that deliberately wants a
  cache (the static-map image proxy's `private, max-age=86400`) sets its own
  header after this default and must never carry session headers the client
  reads.
- **CORS:** the native app sends no `Origin` and is allowed through; the admin
  app's origin must be in `CORS_ORIGINS` (or `CLIENT_URL`). In non-production
  any `http://localhost:<port>` / `http://127.0.0.1:<port>` origin is allowed,
  so the admin dev server works on whatever port Vite picks.
- **Rate limits:** auth, key, and join endpoints carry per-IP limiters
  (`trust proxy` is set so limits key off the real client IP behind Render).
- **Large bodies:** the AI chat paths get a 15 MB JSON limit (inline base64
  image/PDF attachments); every other route keeps the default small limit.
- **Startup footprint:** the API shares a 512 MB Render server with other
  apps, so libraries that only rare paths use load on first use, never at
  server start: `pdf-parse` (pdfjs + the `@napi-rs/canvas` native binary;
  manual PDF import), `imapflow` / `mailparser` (admin support inbox,
  booking-email import) and `@simplewebauthn/server` (passkey ceremonies).
  Pinned by `startupFootprint.test.js`.

## The content path: one opaque record store

This is the most important and least obvious part of the API. **Household content
is not stored through per-entity CRUD routes.** Every content record (calendar
events, contacts, tasks, chores, recipes, trips, items, trip items, …) is a
client-**sealed** blob in a single server collection, reached through
[`server/src/routes/records.js`](../../server/src/routes/records.js):

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/records/sync` | Incremental **last-writer-wins** pull: every record in the caller's scope (household lane, own/legacy `userId` lane, and the `scope.resource` lane for every resource key the caller holds — member wraps and the household's own shared calendars/trips) changed after `?since=<cursor>`, including tombstones for deletes. The response's `serverTime` (which the client commits as its next `since`) is captured **before** the query runs, backdated by an overlap epsilon (~5s, `RECORDS_SYNC_OVERLAP_MS`) covering write-stamp→commit latency and cross-instance clock skew — the cursor must always predate the query snapshot, or a write committing mid-pull (stamped before the snapshot but invisible to it) falls permanently behind the `$gt` cursor and is skipped until its next edit. Consequence: rows updated within the overlap window (tombstones included — they ride the same cursor) may be **re-delivered** on consecutive pulls; clients MUST reconcile idempotently by `_id` (the replica's LWW upsert does). |
| POST | `/api/records` | Create a sealed record. |
| PUT | `/api/records/:id` | Replace a sealed record (LWW). |
| DELETE | `/api/records/:id` | Delete → tombstone. |
| WS | `/api/records/ws` | The **record-change poke socket** (poke-and-pull). Not an Express route — an HTTP upgrade handled on the same server (`services/recordSocket.js`). Auth mirrors `requireAuth`'s session semantics: Bearer token in the `Authorization` header (React Native WebSocket supports headers) or `?token=`; a sid-carrying token is rejected once its session row is revoked. The server pushes `{"type":"changed"}` when a record in the caller's channel (household, else solo user) changes — or a record on a calendar/trip shared across households that the caller's household owns or collaborates on — **never content or record ids**; the client responds by re-running `GET /records/sync`. Writes are announced by the write routes via `services/recordChanges.js` (coalesced ~250ms, the writer's own session excluded) plus a MongoDB **change stream** for writes from other instances/scripts (requires a replica set — Atlas yes; standalone dev/test mongod degrades to local-only announcements). The change stream is **self-healing**: it treats a silent `'close'`/`'end'` exactly like `'error'` (teardown + scheduled reconnect, one restart per death), backs off 5s→60s across consecutive failures, resets the backoff once a reconnected stream proves healthy (first change event, or 30s alive), and logs every death/recovery loudly — previously only `'error'` was handled, so a clean close left the dead handle in place and cross-instance poke fanout stayed silently dead until process restart. Behavior owned by [features/calendar.md](../features/calendar.md) (Live household sync). |

- The server stores ciphertext plus a small set of **plaintext scope fields** it
  must act on (household/owner, collection tag, sharing/scheduling metadata). It
  cannot read record content. See
  [platform/crypto-e2ee.md](crypto-e2ee.md) and [data-model.md](data-model.md).
- Records may be scoped to a shared **calendar** or **trip** resource (with a key
  version), which is how sharing and key rotation ride along.
- **Calendar-lane writes are authorized** from that plaintext scope: creating,
  replacing, or tombstoning a record whose stored or incoming
  `scope.kind === 'calendar'` requires `full` effective access on the calendar
  (`403` for `view` collaborators and for foreign-scope claims). Trips are
  exempt (trip collaborators are full-access by design). See
  [features/calendar.md](../features/calendar.md).
- The mobile client mirrors this into a local replica and drives the UI
  offline-first (`mobile/src/lib/recordStore.ts`, `records.ts`).
- Tombstoning a record also reaps the files that referenced it — event
  attachments and recipe photos. The server stays content-blind: it doesn't
  learn the record's type, it asks both reapers, each a no-op for a record of
  the other kind.

Legacy per-entity routers (`/api/items`, `/api/tasks`, `/api/chores`,
`/api/recipes`, …) remain mounted but the live content path folds into the record
store; treat them as compatibility/aux surfaces, not the primary CRUD API.

## Route groups (by mount)

See `app.js` for exact paths. Grouped for orientation:

- **Auth & identity:** `/api/auth` (register, login, forgot/reset + reset-cancel,
  sessions, me, email/password change, delete account), `/api/keys` (E2EE factor
  enrollment, recovery, factor add/remove, device-link, public keys, and
  `rekey` — the guarded lost-every-factor identity replacement, see
  [crypto-e2ee.md](crypto-e2ee.md) "Re-key"). Passkeys
  are under `/api/auth` too (`register-options`, `register`, `challenge`,
  `login`). See [features/auth-identity.md](../features/auth-identity.md).
- **Household, membership & E2EE:** `/api/household` (get/update, invitations,
  join-requests + approve-on-device, member remove, leave, key get/rotate/retire,
  `e2ee/activate`, `e2ee/readiness`, `e2ee/stragglers`+`seal`, reseal,
  `client-version`). See [features/households-sharing.md](../features/households-sharing.md).
- **Calendar:** `/api/calendars` (custom calendars + per-calendar key envelopes +
  calendar invitations + the re-key `access-request` / `keys/approve` pair —
  see [features/households-sharing.md](../features/households-sharing.md)),
  `/api/calendar` (event attachments), `/api/invitations`
  (event invitations incl. public `ics` + `lookup`, plus the `reconcile` /
  `:id/merge` pair that retires an invitation once its two parties join one
  household). See [features/calendar.md](../features/calendar.md).
- **Maintenance & home:** `/api/items`, `/api/tasks`, `/api/task-templates`,
  `/api/chores`, `/api/chore-templates`, `/api/manuals`, `/api/receipts`,
  `/api/categories`, `/api/properties`, `/api/vehicles/:itemId/odometer`,
  `/api/history`.
- **Kitchen:** `/api/recipes` (incl. `suggest-recipes`), `/api/recipe-schedule`,
  plus the recipe photo pair: `POST /api/recipes/photo` (multipart `photo`; a
  picture OF the dish, so no AI, no meter, no AI-consent gate — stored
  downscaled and returned as `{ imageUrl }`) and `PUT /api/recipes/:id/photo`
  (`{ imageUrl }`, `null` to remove) — the claim that binds a file to a saved
  recipe and drops that recipe's other photos. The claim exists because a
  recipe's `imageUrl` is sealed: nothing server-side can read which file is in
  use. Photo **bytes are plaintext**, as recipe images have always been.
  `GET/PUT /api/recipe-schedule/session` carries the sealed shopping-session
  envelope (`enc`/`keyVersion`) plus an optimistic-concurrency `version`: a PUT
  with a stale `baseVersion` writes nothing and answers **409 + the current
  `version`** (the client re-fetches, merges on-device, retries); a PUT with no
  `baseVersion` is the legacy plaintext lane, accepted LWW during the sealing
  transition. `POST /api/recipes/from-url` (and the og:image fetch behind it)
  runs every outbound fetch through the SSRF guard — non-http(s), private,
  loopback, link-local, and metadata addresses answer **400**, re-checked on
  every redirect hop. Contracts owned by
  [features/kitchen.md](../features/kitchen.md).
- **Trips:** `/api/trips`.
- **Contacts:** `/api/contacts`.
- **Occasion e-cards:** `/api/ecards` (CRUD) + card photos:
  `POST /api/ecards/:id/photos` (multipart `photo`; JPEG/PNG/GIF/WebP, ≤10MB,
  max 3, author-only), `GET /api/ecards/:id/photos/:photoId` (bytes,
  household-scoped), `DELETE /api/ecards/:id/photos/:photoId` (author-only;
  photo files also unlink when their card is deleted). **Plaintext** by design
  (recipient emails, message/framing lines, and photo files stored readable so
  the scheduler can send on the occasion date — a deliberate E2EE exception, so
  these are NOT routed through the sealed record store or the plaintext-create
  guard). See [features/calendar.md](../features/calendar.md).
- **AI:** `/api/calendar/chat`, `/api/maintenance/chat`,
  `/api/maintenance/plan-chat`, `/api/chores/chat`, `/api/trips/chat`,
  `/api/form-assist`, `/api/calls` (Vapi phone calls), `/api/places` (biasing).
  See [features/ai-assistant.md](../features/ai-assistant.md).
  - `/api/calls/*` exists only when `AI_CALLS_ENABLED` is truthy (unset in
    production): otherwise every path, the Vapi webhook included, answers
    **404** `{ error: 'Assistant phone calls are not available.' }`. The
    switch is surfaced to clients as `GET /billing/status` →
    `features: { aiCalls: boolean }`, and that response then omits
    `actionCosts.callPerMinute`.
  - `POST /form-assist` takes the form's field schema + current values plus
    EITHER a `messages` transcript (the Ask Calen sheet — the server answers
    conversationally and may return a clarifying question with no patch) or the
    legacy one-shot `prompt` (older app builds — the fill stays mandatory).
    Answers `{ patch, reply, note, creditsUsed }`; `note` aliases `reply` for
    those older builds. Token-priced under the `chat` action. All AI routes
  sit behind `middleware/aiConsent.js` (`requireAiEnabled` → 403 when
  `User.aiEnabled` is false; the flag syncs from the device via `PUT /settings`
  and is returned by `GET /settings`).
  - `GET /places/autocomplete` takes `query` plus an optional **`type`** naming
    the *kind of field* asking, and an optional `lat`/`lon`/`country` locality
    bias. `type` selects the Places `includedPrimaryTypes` list, which **filters**
    predictions rather than ranking them — anything outside the list is dropped,
    so a field accepting more than one kind of place must widen the list or omit
    it. The lanes: `address` (street types, region-restricted), `addressCity`
    (street types **+ `locality`**, unrestricted — a contact's home may only be
    known to the city), `city` (`(cities)`), `airport`, `transit` (≤5 station
    types), `business` (**no** type filter — a business name *or* an address —
    region-restricted), and **untyped** (**no** type filter, for the
    "business or address" fields: an event's Location, a trip item's location;
    the region code is added only when no coords were resolved, so a generic
    query like "beach" still stays local). Coords bias a 50 km circle (the API
    max) and come from the client post-drop, since the server can't read an
    encrypted home address. Body-building is the pure `autocompleteBody()`
    helper, unit-tested in `server/src/routes/places.test.js`.
- **Billing:** `/api/billing` (`webhook` — public, secret-verified, RC
  `app_user_id` = USER id; `status` — the per-user app unlock (`unlocked`),
  the free-viewer-mode signal (`viewer: { calendarCollaborations,
  pendingCalendarInvitations }` — a locked user with either > 0 gets the
  read-only viewer shell instead of the paywall, see
  [features/billing-plans.md](../features/billing-plans.md)),
  prepaid credit balance (`creditBalance`/`creditBalanceMc`, `lowBalance`,
  `unlimited`, `packs`), per-user usage analytics, and the household's owned
  feature-calendar `addons` + `addonCatalog`; `credits/ledger` — the caller's
  credit grant history; `addons/claim` — any member claims a FREE add-on
  (catalog price 0: Birthdays/Chores) for the household; `addons` — admin
  override of the household's owned add-on set). AI routes return
  `402 CREDITS_EXHAUSTED` when the balance is spent. See
  [features/billing-plans.md](../features/billing-plans.md).
- **Misc:** `/api/weather`, `/api/notifications`, `/api/settings`,
  `/api/moderation`, `/api/health` (public).
  - `/api/notifications` additionally carries the **stateless household event
    notify relay**: `POST /notifications/event-request` (`{ toUserIds[], title,
    body?, eventId }`) and `POST /notifications/event-response` (`{ toUserId,
    title, body?, eventId }`) push client-chosen strings to housemates for the
    calendar's in-household invite/RSVP flow — validated (length caps, ≤19
    recipients, the `eventId` must name a live Record in the caller's household
    → 404, every recipient must be a housemate → 400, sender skipped),
    rate-limited, nothing stored. See
    [features/notifications.md](../features/notifications.md).
  - `/api/weather` geocodes the home address via the Google Geocoding API when
    `GOOGLE_PLACES_API_KEY` is set, falling back to Nominatim (and remains
    Nominatim-only without a key). E2EE households bypass this route entirely
    (client-direct open-meteo).
  - `PUT /settings` additionally accepts `householdTimezone` — the household's
    default IANA zone (the reminder scheduler's fallback for members with no
    personal zone). Validated as a real IANA id (400 otherwise) and stored as
    `Household.timezone`; echoed by `GET /settings`. The client derives it from
    the home location keyless + client-side, so an E2EE household's address is
    never sent to resolve it. Distinct from the personal `timezone` key.
  - `PUT /settings` also accepts `homeCity` — a coarse household home-area label
    (city + region/country, e.g. "Ottawa, Ontario, Canada") stored **plaintext**
    on `Household.homeCity` and echoed by `GET /settings`. Derived client-side
    from the home address (same keyless geocoders as `householdTimezone`, so an
    E2EE household's address is never sent to resolve it) or set by hand; it
    grounds the calendar assistant's local suggestions — the street address
    itself is never put in an AI prompt. See
    [features/ai-assistant.md](../features/ai-assistant.md).
  - `PUT /settings` also accepts `dayAlertTime` — the personal wall-clock time
    (`"HH:mm"`) that DAY-BASED alerts fire at, stored on `User.dayAlertTime` and
    echoed by `GET /settings`. An empty string clears it back to the 9am default
    (`null`); a non-empty value must be a valid 24h `HH:mm` (400 otherwise). See
    [features/notifications.md](../features/notifications.md).
  - `PUT/GET /settings` also carry `occasionAlerts` and `holidayAlerts` — the
    calendar-level alert configs for the two calendars whose items are computed
    on-device (Occasions; all holiday calendars share one config), stored on
    `User.occasionAlerts` / `User.holidayAlerts`. Shape:
    `{ offsets: number[], time: "HH:mm" }`, where `offsets` are whole days
    before the date (`0` = the day of). The server dedupes and sorts `offsets`
    and rejects a malformed config with 400 rather than storing it. `null`
    means **never configured** (the client applies its own defaults) and may be
    written to clear one; an **empty `offsets` list is a stored value** meaning
    that calendar's alerts are off. These are account settings precisely so they
    survive a sign-out, which wipes the client's device cache of them — see
    [features/notifications.md](../features/notifications.md).
  - `PUT/GET /settings` also carry `calendarPrefs` — how the user arranged their
    calendars, stored on `User.calendarPrefs`. Shape:
    `{ colors: { [calendarId]: "#RRGGBB" }, order: string[],
    groupOrder: ("household"|"justMe"|"shared")[], hidden: string[],
    deletedDefaults: string[], alertsOff: string[], archived: string[] }` —
    `groupOrder` is the sequence the audience sections list in, `archived` the
    calendars filed under the collapsed ARCHIVED section — every field optional and
    sparse (only deviations from the app defaults). A PUT **merges field by
    field** over what's stored, so a payload carrying one field can't blank the
    rest. The server rejects a malformed arrangement with 400 rather than
    storing it (non-hex colors, non-string ids, over 500 entries). `null` means
    **never configured** — the client's own arrangement stands and seeds the
    account — and may be written to clear one; a field that is **present but
    empty is a stored value** meaning the user cleared it, which the client must
    adopt rather than re-seed. Account state precisely so it survives a
    sign-out — see [features/calendar.md](../features/calendar.md).
- **Admin app surfaces:** `/api/monetization-config` (config CRUD;
  `households` — usage analytics; `users` — per-user unlock + credit balance;
  `unlock` — grant/revoke a user's app unlock; `credits` — ledgered balance
  adjustment), `/api/admin/analytics`, `/api/admin/email`, `/api/admin` — all
  `requireAdmin`-gated.

## Public (unauthenticated) endpoints

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/forgot`,
  `POST /api/auth/reset`
- `POST /api/auth/passkey/challenge`, `POST /api/auth/passkey/login`
- `GET /api/invitations/public/:id/ics`, `GET /api/invitations/lookup`
- `POST /api/billing/webhook` (verified via `REVENUECAT_WEBHOOK_SECRET`)
- `GET /api/keys/link/:linkId`, `GET /api/keys/public/:userId`
- `GET /api/health`

## Verification

- The API surface is exercised end-to-end by the integration suites in
  `server/src/test/` — each boots the real Express app (real routes, middleware,
  models) over in-memory MongoDB via `server/src/test/harness.js`. Per-area
  coverage is mapped in each feature spec's own Verification section; this spec
  claims only the cross-cutting conventions (auth requirement, public endpoint
  list, rate limiting), which every suite hits implicitly.

## Open questions

- Enumerate the exact plaintext scope fields the record store persists and index
  them against `server/src/models/encFields.js` (tracked in
  [data-model.md](data-model.md)).
- Confirm whether the legacy per-entity routers still serve any live client path
  or are fully superseded by `/records`.
