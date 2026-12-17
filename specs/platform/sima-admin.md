---
title: SI Master App admin contract (/sima-admin) and Iris as a linked device
status: current
last-verified: 5ff8c8e+ (2026-12-17); first version — the contract's routes, the content-blind `records` resource, and the linked-device provisioning actions Iris uses
code:
  - server/src/routes/simaAdmin.js
  - server/src/routes/simaAdminManifest.js
tests:
  - server/src/test/simaAdmin.integration.test.js
---

# SI Master App admin contract (/sima-admin)

## Purpose

Lets the SI Master App portal administer Calen, and lets the owner's
communications hub **Iris** create, read, change and delete the owner's Calen
events and answer "is the owner busy?" — without weakening Calen's end-to-end
encryption. The server stays content-blind: Iris reads and writes events the
way a second phone does, as a **linked device** holding the owner's keys.

## Behavior (normative)

### Gate

- Everything lives under `/sima-admin` on the API service (not under `/api`).
- While `SIMA_ADMIN_TOKEN` is unset, every route MUST answer 404.
- A missing or wrong `x-sima-admin-token` MUST answer 401 `{ error }`. The
  compare is constant-time (both sides SHA-256'd, then `timingSafeEqual`).
- Every answer carries `Cache-Control: no-store` and `X-Robots-Tag: noindex`.
- On the shared Render server "development" the portal sets
  `CALEN_SIMA_ADMIN_TOKEN`; the router (`start.js`) hands it to Calen as
  `SIMA_ADMIN_TOKEN` and dispatches by Host, so paths pass through unchanged.

### Routes

The contract's generic routes, v1: `GET /manifest`, `GET /kpis`,
`GET /r/:resource` (`page`, `pageSize` ≤ 100, `q`, `sort`, `dir`,
`f.<field>`), `GET /r/:resource/:id`, `POST /r/:resource`,
`PATCH /r/:resource/:id`, `DELETE /r/:resource/:id`,
`POST /r/:resource/:id/actions/:action`. Errors are `{ error }` with
400 / 401 / 404 / 409 / 500. Bodies are checked against the manifest: an
unknown field or a read-only one is 400; a `can` flag that is off is 404.

### Resources

- **households** (read-only): `id`, `ownerId`, `ownerName`, `timezone`,
  `memberCount`, `e2eeActive`, `currentKeyVersion`, `createdAt`. Filters
  `f.id`, `f.ownerId`. Search matches the owner's name or email (the household
  name is sealed on an encrypted household).
- **members** (read-only; Calen's users): `id`, `name`, `email`,
  `householdId`, `isOwner`, `keysEnrolled`, `identityPublicKey` (public),
  `createdAt`. Filters `f.householdId`, `f.email`, `f.isOwner`. Search by
  name/email. Never a password hash, session, wrapped private key or push
  subscription.
- **calendars** (read-only; custom calendars): `key` (the `calendarType` an
  event carries), `name`, `color`, `ownerId`, `householdId`,
  `sharedWithHousehold`, `calKeyVersion`. Built-ins `activities` and
  `appointments` are not rows.
- **records** (kind `event`; create/update/delete): the opaque store every
  device syncs through. `id`, `householdId`, `userId` (the member the write acts
  as), `keyVersion`, `enc`, `scope`, `scopeResource`, `deleted`, `createdAt`,
  `updatedAt`. Filters `f.householdId`, `f.scopeResource`, `f.updatedAt`
  (`from..to`, inclusive; a bare `YYYY-MM-DD` end covers the day), `f.deleted`.
  Default sort `updatedAt` ascending (the sync cursor).
  - Create MUST apply the same rules as `POST /api/records`: ciphertext
    required (`pickRecordEnc`), `householdId` stamped from the named household,
    the C4 author rule (plaintext `userId` kept only for a resource-scoped
    record or a not-yet-encrypted household), the D1 view-only check for a
    calendar-scoped write (409 here), and the poke-and-pull fan-out
    (`recordTouched`). `userId` MUST name a member of that household. `id` may
    be supplied (it must be: the ciphertext's AAD binds it); a taken id is 409.
  - Update re-seals (`enc` + `keyVersion` required); `householdId` and the
    read-only fields are refused; a deleted record is 409.
  - Delete tombstones (`deleted: true`, `updatedAt` bumped), reaps the record's
    event attachments / recipe photo, and pokes, as `DELETE /api/records/:id`.
    `?userId=` names the acting member (default: the record's author, else the
    household owner).

### Linked-device provisioning (members row actions)

- `link_device` `{ ephemeralPublicKey, deviceName? }` opens an F4 relay slot
  (`DeviceLink`, 5-minute TTL) for that member, as `POST /api/keys/link/start`
  does, and answers `item: { linkId, qr, expiresAt }` where `qr` is the app's
  QR payload `{"v":1,"id":linkId,"epk":ephemeralPublicKey}`. 409 when the member
  has not enrolled keys.
- The member's own unlocked phone MUST still scan that QR (Profile → Privacy &
  Security → **Link another device**), compare the fingerprint and approve; that
  posts to the unchanged `POST /api/keys/link/complete`, which raises the
  "New device linked" security alert. The admin token alone can never obtain a
  key.
- `link_poll` `{ linkId }` answers `{ status: 'pending' }` until sealed, then
  `{ status: 'sealed', sealedPayload }` once and burns the slot (then 404).
- `key_material` answers the member's HDK envelopes
  (`hdkEnvelopes: [{ keyVersion, wrappedHDK }]`), the calendar/trip key
  envelopes they or their household hold, `identityPublicKey` and the
  household's `currentKeyVersion`. Ciphertext only.

### How Iris uses it (the recipe)

1. Find the owner: `GET /r/members?q=<owner email>` → `id`, `householdId`
   (and `isOwner: true`).
2. Link once: generate an X25519 keypair (libsodium `crypto_box_keypair`);
   `link_device` with its public key (base64url, no padding); show `qr` as a QR
   code; the owner scans it in Calen; poll `link_poll` every 2–3 s; open
   `sealedPayload` with `crypto_box_seal_open` → JSON `{ pub, priv }` (padded
   with trailing spaces; `JSON.parse` ignores them): the owner's identity
   keypair. Keep it in Iris's secret store; it is equivalent to a phone.
3. Unwrap the HDK: `key_material` → for each `hdkEnvelopes[i]`,
   `crypto_box_seal_open(wrappedHDK, pub, priv)` → the 32-byte HDK of that
   `keyVersion`. New writes use `currentKeyVersion`.
4. Read: page `GET /r/records?f.householdId=<hh>&f.updatedAt=<cursor>..&pageSize=100`
   (ascending); keep the newest `updatedAt` minus 5 s as the next cursor
   (re-delivery is harmless; upsert by `id`); drop rows with `deleted: true`.
   Decrypt `enc` (alg `xchacha20poly1305-ietf-v2`) with
   XChaCha20-Poly1305-IETF under the HDK of the row's `keyVersion`, AAD the
   UTF-8 string `record <id> <householdId> <keyVersion>`; the plaintext is JSON
   `{ c, r }` (space-padded). Events are `c === 'CalendarEvent'`; every other
   `c` (tasks, contacts, …) is ignored. A row with `enc.ks === 'cal'` is sealed
   under a shared calendar's key (AAD `record <id> cal:<scope.resource>
   <scope.version>`); the same envelopes come from `key_material`.
5. Write an event: mint a 24-hex ObjectId; seal
   `{ c: 'CalendarEvent', r: event }` padded with spaces to 256 bytes, then the
   next power of two up to 4096, then the next multiple of 4096; `POST
   /r/records` `{ id, householdId, userId: <owner id>, keyVersion, enc: { alg:
   'xchacha20poly1305-ietf-v2', nonce, ct } }` (nonce/ct base64url, no
   padding). Edit = re-seal the whole decrypted event with changes, `PATCH`
   with the same id. Delete = `DELETE /r/records/<id>`.
6. The sealed event `r` is the app's `EVENT_ENC` set
   (mobile/src/lib/encSubsets.ts): `calendarType` (`activities`,
   `appointments` or a calendar `key`), `title`, `startDate`, `endDate`,
   `allDay`, `location`, `description` (notes), `url`, `phone`, `placeId`,
   `recurrence` `{ freq, interval?, until?, daysOfWeek?, daysOfMonth?, months?,
   weekOfMonth?, weekdayKind? }`, `exceptionDates`, `reminderMinutes`,
   `alert2Minutes`, `alertAnchor`/`alert2Anchor` (`event`|`leave`),
   `alertAudience` (`everyone`|`owner`), `travelMinutes`, `travelMode`,
   `householdInvitees`, plus `author` = the owner's member id. Timed:
   `startDate`/`endDate` are UTC ISO instants. All-day: both are
   `YYYY-MM-DDT12:00:00.000Z`, and alert minutes are whole days counted from
   the owner's day-alert time.
7. Busy: Calen cannot answer it server-side (times are sealed). Iris answers
   from its decrypted replica: a non-cancelled event (excluding
   `exceptionDates`, recurrences expanded — `@household/calendar` in
   shared/calendar is the app's own engine) whose `[startDate, endDate)`
   overlaps the asked time means busy; an all-day event marks the whole day.

Reminders, the widget and live refresh on the owner's devices follow from the
sync: the phone pulls the record on the poke and schedules its alerts locally,
exactly as for an event made on another of the owner's devices.

## Data & API surface

- No new collection. Reads `Household`, `User`, `CustomCalendar`, `Record`,
  `HouseholdKeyEnvelope`, `ResourceKeyEnvelope`; writes `Record` and
  `DeviceLink` through the same rules as `routes/records.js` / `routes/keys.js`.
- KPIs: `households`, `members`, `records_week` (records written in 7 days).

## Encryption boundary

Unchanged. The server never receives a key, a plaintext title, time or place.
The admin token reads and writes ciphertext only; turning a record into an
event needs the owner's identity keypair, which only the owner's unlocked phone
can hand over (scan + fingerprint + security alert). Revoking Iris = remove its
token (Iris can no longer reach records) and, for key hygiene, rotate keys from
the app. See [crypto-e2ee.md](crypto-e2ee.md).

## Verification

- Gate (404 unset, 401, no-store), manifest shape, KPIs → simaAdmin.integration.test.js
- households / members filters, search, no secrets → same suite
- records create = app write (C4 author, householdId, owner sync sees it),
  refusals, date filter + sort, update refuses read-only, delete tombstones → same suite
- link_device → /keys/link/complete → link_poll once; key_material → same suite

## Out of scope

- A server-side free/busy query (impossible without reading sealed times).
- Iris showing up in the app's Devices list: linking does not mint a session.
- Managing households, members or calendars from the portal (read-only here).

## Open questions

- Whether a dedicated, revocable per-client credential should replace the
  shared admin token for Iris.
