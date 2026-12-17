// SI Master App admin contract v1 — Calen's manifest (the one place a resource,
// field, filter or action is declared; routes/simaAdmin.js enforces it).
//
// Calen is end-to-end encrypted: the server never sees an event's title, time
// or place, only routing metadata and the sealed `enc` blob. So the content
// resource here is `records` — the opaque store every device syncs through
// (routes/records.js) — and a client that wants to read or write events (Iris)
// does it as a LINKED DEVICE: it holds the account's identity keypair (handed
// over by the owner's phone through the members `link_device` / `link_poll`
// actions), opens the HDK envelopes (`key_material`), and seals/opens records
// itself. See specs/platform/sima-admin.md.

const BUILTIN_CALENDARS = ['activities', 'appointments'];

const manifest = {
  version: 1,
  app: 'calen',
  resources: [
    {
      id: 'households',
      label: 'Household',
      labelPlural: 'Households',
      icon: 'mdi-home-group',
      idField: 'id',
      titleField: 'ownerName',
      subtitleField: 'timezone',
      area: 'customers',
      kind: 'company',
      fields: [
        { id: 'id', label: 'Id', type: 'text', readonly: true },
        { id: 'ownerName', label: 'Owner', type: 'text', readonly: true, list: true },
        { id: 'ownerId', label: 'Owner member', type: 'reference', reference: 'members', readonly: true },
        { id: 'timezone', label: 'Time zone', type: 'text', readonly: true, list: true,
          help: 'IANA zone the household lives in; all-day events are dated in it.' },
        { id: 'memberCount', label: 'Members', type: 'number', readonly: true, list: true },
        { id: 'e2eeActive', label: 'Encrypted', type: 'boolean', readonly: true, list: true },
        { id: 'currentKeyVersion', label: 'Key version', type: 'number', readonly: true,
          help: 'The household data key (HDK) version new records are sealed with.' },
        { id: 'createdAt', label: 'Created', type: 'datetime', readonly: true, list: true },
      ],
      filters: [
        { field: 'id', label: 'Household id', type: 'text' },
        { field: 'ownerId', label: 'Owner member id', type: 'text' },
      ],
      search: true,
      sort: { field: 'createdAt', dir: 'desc' },
      can: { create: false, update: false, delete: false },
    },
    {
      id: 'members',
      label: 'Member',
      labelPlural: 'Members',
      icon: 'mdi-account',
      idField: 'id',
      titleField: 'name',
      subtitleField: 'email',
      area: 'system',
      kind: 'user',
      fields: [
        { id: 'id', label: 'Id', type: 'text', readonly: true },
        { id: 'name', label: 'Name', type: 'text', readonly: true, list: true },
        { id: 'email', label: 'Email', type: 'email', readonly: true, list: true },
        { id: 'householdId', label: 'Household', type: 'reference', reference: 'households', readonly: true, list: true },
        { id: 'isOwner', label: 'Household owner', type: 'boolean', readonly: true, list: true },
        { id: 'keysEnrolled', label: 'Keys enrolled', type: 'boolean', readonly: true },
        { id: 'identityPublicKey', label: 'Identity public key', type: 'text', readonly: true,
          help: 'X25519 public key (base64url). Public by design.' },
        { id: 'createdAt', label: 'Joined', type: 'datetime', readonly: true, list: true },
      ],
      filters: [
        { field: 'householdId', label: 'Household id', type: 'text' },
        { field: 'email', label: 'Email', type: 'text' },
        { field: 'isOwner', label: 'Household owner', type: 'boolean' },
      ],
      actions: [
        {
          id: 'link_device',
          label: 'Link a device',
          scope: 'row',
          icon: 'mdi-qrcode',
          confirm: 'Open a 5-minute device-link slot for this member? Their phone must scan the code to hand over their encryption keys.',
          inputs: [
            { id: 'ephemeralPublicKey', label: 'Ephemeral public key', type: 'text', required: true,
              help: 'base64url X25519 public key the new device generated for this one handoff.' },
            { id: 'deviceName', label: 'Device name', type: 'text',
              help: 'Shown on the phone and in the "New device linked" alert.' },
          ],
        },
        {
          id: 'link_poll',
          label: 'Check device link',
          scope: 'row',
          icon: 'mdi-qrcode-scan',
          inputs: [
            { id: 'linkId', label: 'Link id', type: 'text', required: true },
          ],
        },
        {
          id: 'key_material',
          label: 'Key envelopes',
          scope: 'row',
          icon: 'mdi-key-chain',
        },
      ],
      search: true,
      sort: { field: 'createdAt', dir: 'desc' },
      can: { create: false, update: false, delete: false },
    },
    {
      id: 'calendars',
      label: 'Calendar',
      labelPlural: 'Calendars',
      icon: 'mdi-calendar-multiple',
      idField: 'id',
      titleField: 'name',
      subtitleField: 'key',
      area: 'operations',
      kind: 'other',
      fields: [
        { id: 'id', label: 'Id', type: 'text', readonly: true },
        { id: 'key', label: 'Calendar key', type: 'text', readonly: true, list: true,
          help: `The value an event's sealed calendarType carries. Built-ins: ${BUILTIN_CALENDARS.join(', ')}.` },
        { id: 'name', label: 'Name', type: 'text', readonly: true, list: true },
        { id: 'color', label: 'Color', type: 'text', readonly: true },
        { id: 'ownerId', label: 'Owner member', type: 'reference', reference: 'members', readonly: true },
        { id: 'householdId', label: 'Household', type: 'reference', reference: 'households', readonly: true, list: true },
        { id: 'sharedWithHousehold', label: 'Shared with household', type: 'boolean', readonly: true, list: true },
        { id: 'calKeyVersion', label: 'Calendar key version', type: 'number', readonly: true,
          help: 'Above 0: shared outside the household, so its events are sealed under a calendar key (enc.ks "cal"), not the HDK.' },
      ],
      filters: [
        { field: 'householdId', label: 'Household id', type: 'text' },
        { field: 'ownerId', label: 'Owner member id', type: 'text' },
      ],
      search: true,
      sort: { field: 'name', dir: 'asc' },
      can: { create: false, update: false, delete: false },
    },
    {
      id: 'records',
      label: 'Encrypted record',
      labelPlural: 'Encrypted records',
      icon: 'mdi-lock',
      idField: 'id',
      titleField: 'id',
      subtitleField: 'updatedAt',
      area: 'operations',
      kind: 'event',
      views: [
        { id: 'live', label: 'Live', filters: { deleted: 'false' } },
        { id: 'deleted', label: 'Deleted', filters: { deleted: 'true' } },
      ],
      fields: [
        { id: 'id', label: 'Id', type: 'text', readonly: true,
          help: 'On create, send the 24-hex id you sealed against: the ciphertext binds it.' },
        { id: 'householdId', label: 'Household', type: 'reference', reference: 'households', required: true, list: true,
          help: 'Set on create only.' },
        { id: 'userId', label: 'Written as member', type: 'reference', reference: 'members', required: true,
          help: 'The member this write acts as (must belong to the household). Hidden from reads on an encrypted household (the author rides inside enc).' },
        { id: 'keyVersion', label: 'Key version', type: 'number', required: true, list: true },
        { id: 'enc', label: 'Ciphertext', type: 'json', required: true,
          help: '{ alg: "xchacha20poly1305-ietf-v2", nonce, ct, ks? } sealed on the client. The server never reads it.' },
        { id: 'scope', label: 'Resource scope', type: 'json',
          help: '{ kind: "calendar"|"trip", resource, version } for a record sealed under a calendar/trip key; omit for the HDK.' },
        { id: 'scopeResource', label: 'Shared calendar/trip key', type: 'text', readonly: true,
          help: 'scope.resource, for filtering a shared calendar or trip lane.' },
        { id: 'deleted', label: 'Deleted', type: 'boolean', readonly: true, list: true },
        { id: 'createdAt', label: 'Created', type: 'datetime', readonly: true },
        { id: 'updatedAt', label: 'Updated', type: 'datetime', readonly: true, list: true,
          help: 'The sync cursor: list with f.updatedAt=<last>.. sorted ascending.' },
      ],
      filters: [
        { field: 'householdId', label: 'Household id', type: 'text' },
        { field: 'scopeResource', label: 'Shared calendar/trip key', type: 'text' },
        { field: 'updatedAt', label: 'Updated', type: 'date' },
        { field: 'deleted', label: 'Deleted', type: 'boolean' },
      ],
      search: false,
      sort: { field: 'updatedAt', dir: 'asc' },
      can: { create: true, update: true, delete: true },
    },
  ],
  kpis: [
    { id: 'households', label: 'Households', format: 'count', area: 'customers' },
    { id: 'members', label: 'Members', format: 'count', area: 'system' },
    { id: 'records_week', label: 'Records written this week', format: 'count', area: 'operations' },
  ],
};

function resourceById(id) {
  return manifest.resources.find((r) => r.id === id) || null;
}

module.exports = { manifest, resourceById, BUILTIN_CALENDARS };
