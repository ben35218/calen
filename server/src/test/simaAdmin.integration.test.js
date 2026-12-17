// SI Master App admin contract (/sima-admin) — the surface the portal and Iris
// (as a linked device) drive. Pins:
//   (1) the token gate: 404 while SIMA_ADMIN_TOKEN is unset, 401 without / with
//       a wrong x-sima-admin-token;
//   (2) the manifest validates against the contract's shape;
//   (3) households / members list with filters + search, no secrets in items;
//   (4) records: an admin-written record is the same row the app writes (C4
//       author rule, householdId stamped) and reaches the owner's /records/sync;
//       update refuses read-only fields; delete tombstones;
//   (5) linked-device provisioning: link_device → phone completes over the
//       unchanged /keys/link/complete → link_poll hands over once; key_material.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  startDb, stopDb, request, b64u, registerUser, enrollKeys,
} = require('./harness');
const Household = require('../models/Household');
const Record = require('../models/Record');

const TOKEN = 'sima-test-token-0123456789';

before(startDb);
after(stopDb);
beforeEach(() => { process.env.SIMA_ADMIN_TOKEN = TOKEN; });

const admin = (method, path) => request()[method](`/sima-admin${path}`).set('x-sima-admin-token', TOKEN);

function opaqueEnc() {
  return { alg: 'xchacha20poly1305-ietf-v2', nonce: b64u(32), ct: b64u(120) };
}
function objectId() {
  return Math.floor(Date.now() / 1000).toString(16).padStart(8, '0')
    + Array.from({ length: 16 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
}

async function activeHousehold(firstName) {
  const owner = await registerUser({ firstName });
  await enrollKeys(owner.auth);
  await request().post('/api/household/key')
    .set('Authorization', owner.auth).send({ keyVersion: 1, wrappedHDK: b64u(96) });
  const hh = await request().get('/api/household').set('Authorization', owner.auth);
  await Household.updateOne({ _id: hh.body._id }, { $set: { e2eeActive: true } });
  return { owner, householdId: String(hh.body._id), ownerId: String(owner.user._id) };
}

// ── (1) token gate ───────────────────────────────────────────────────────────

test('every route 404s while SIMA_ADMIN_TOKEN is unset', async () => {
  delete process.env.SIMA_ADMIN_TOKEN;
  for (const path of ['/manifest', '/kpis', '/r/records', '/r/members/abc']) {
    const res = await request().get(`/sima-admin${path}`).set('x-sima-admin-token', TOKEN);
    assert.equal(res.status, 404, path);
  }
});

test('401 without the header or with a wrong token; no-store on every answer', async () => {
  const none = await request().get('/sima-admin/manifest');
  assert.equal(none.status, 401);
  assert.ok(none.body.error);
  const wrong = await request().get('/sima-admin/manifest').set('x-sima-admin-token', `${TOKEN}x`);
  assert.equal(wrong.status, 401);
  const ok = await admin('get', '/manifest');
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['cache-control'], 'no-store');
});

// ── (2) manifest ─────────────────────────────────────────────────────────────

test('the manifest validates against the contract', async () => {
  const { body: m } = await admin('get', '/manifest');
  assert.equal(m.version, 1);
  assert.equal(m.app, 'calen');
  const TYPES = new Set(['text', 'longtext', 'number', 'money', 'boolean', 'date', 'datetime', 'email', 'phone', 'url', 'select', 'reference', 'image', 'json']);
  const ids = new Set(m.resources.map((r) => r.id));
  assert.equal(ids.size, m.resources.length, 'resource ids unique');
  for (const r of m.resources) {
    assert.match(r.id, /^[A-Za-z0-9_]+$/);
    for (const k of ['label', 'labelPlural', 'icon', 'area', 'kind']) assert.ok(r[k], `${r.id}.${k}`);
    assert.match(r.icon, /^mdi-/);
    const fields = new Map(r.fields.map((f) => [f.id, f]));
    assert.equal(fields.size, r.fields.length, `${r.id} field ids unique`);
    assert.ok(fields.has(r.idField || 'id'), `${r.id} idField`);
    for (const k of ['titleField', 'subtitleField', 'statusField']) if (r[k]) assert.ok(fields.has(r[k]), `${r.id}.${k}`);
    for (const f of r.fields) {
      assert.ok(TYPES.has(f.type), `${r.id}.${f.id} type`);
      if (f.type === 'reference') assert.ok(ids.has(f.reference), `${r.id}.${f.id} reference`);
      if (f.type === 'select') assert.ok(Array.isArray(f.options) && f.options.length);
    }
    for (const flt of r.filters || []) assert.ok(fields.has(flt.field), `${r.id} filter ${flt.field}`);
    const filterFields = new Set((r.filters || []).map((f) => f.field));
    for (const v of r.views || []) for (const k of Object.keys(v.filters || {})) assert.ok(filterFields.has(k), `${r.id} view ${v.id}`);
    for (const a of r.actions || []) assert.ok(['row', 'resource', 'app'].includes(a.scope));
    assert.ok(fields.has(r.sort.field), `${r.id} sort`);
    // Nothing secret is ever a field.
    for (const secret of ['passwordHash', 'sessions', 'wrappedPrivateKey', 'pushSubscriptions', 'resetCodeHash']) {
      assert.ok(!fields.has(secret), `${r.id} exposes ${secret}`);
    }
  }
  const records = m.resources.find((r) => r.id === 'records');
  assert.equal(records.kind, 'event');
  assert.deepEqual(records.can, { create: true, update: true, delete: true });

  const kpis = await admin('get', '/kpis');
  assert.equal(kpis.status, 200);
  assert.deepEqual(kpis.body.kpis.map((k) => k.id), m.kpis.map((k) => k.id));
});

// ── (3) households / members ─────────────────────────────────────────────────

test('find the owner: households by owner, members by household, search; no secrets', async () => {
  const { householdId, ownerId, owner } = await activeHousehold('Iridia');

  const members = await admin('get', `/r/members?f.householdId=${householdId}`);
  assert.equal(members.status, 200);
  assert.equal(members.body.total, 1);
  const me = members.body.items[0];
  assert.equal(me.id, ownerId);
  assert.equal(me.isOwner, true);
  assert.equal(me.householdId, householdId);
  assert.equal(me.email, owner.user.email);
  for (const k of ['passwordHash', 'sessions', 'wrappedPrivateKey']) assert.equal(me[k], undefined);

  const search = await admin('get', `/r/members?q=${encodeURIComponent(owner.user.email)}`);
  assert.equal(search.body.items[0].id, ownerId);

  const hh = await admin('get', `/r/households?f.ownerId=${ownerId}`);
  assert.equal(hh.body.total, 1);
  assert.equal(hh.body.items[0].id, householdId);
  assert.equal(hh.body.items[0].memberCount, 1);
  assert.equal(hh.body.items[0].e2eeActive, true);

  const byName = await admin('get', '/r/households?q=Iridia');
  assert.ok(byName.body.items.some((h) => h.id === householdId));

  const one = await admin('get', `/r/households/${householdId}`);
  assert.equal(one.body.item.ownerId, ownerId);

  const bad = await admin('get', '/r/members?f.householdId=nope');
  assert.equal(bad.status, 400);
  const missing = await admin('get', `/r/members/${objectId()}`);
  assert.equal(missing.status, 404);
  const noResource = await admin('get', '/r/widgets');
  assert.equal(noResource.status, 404);
});

// ── (4) records ──────────────────────────────────────────────────────────────

test('a record written here is the record the app writes, and syncs to the owner', async () => {
  const { householdId, ownerId, owner } = await activeHousehold('Rec');
  const id = objectId();
  const enc = opaqueEnc();
  const created = await admin('post', '/r/records')
    .send({ id, householdId, userId: ownerId, keyVersion: 1, enc });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.item.id, id);
  assert.equal(created.body.item.householdId, householdId);
  // C4: on an encrypted household the author is not stored in plaintext.
  assert.equal(created.body.item.userId, null);

  const row = await Record.findById(id).lean();
  assert.equal(String(row.householdId), householdId);
  assert.equal(row.userId, undefined);
  assert.equal(row.enc.ct, enc.ct);

  const sync = await request().get('/api/records/sync').set('Authorization', owner.auth);
  assert.ok(sync.body.records.some((r) => String(r._id) === id), 'owner sync sees it');

  const dup = await admin('post', '/r/records').send({ id, householdId, userId: ownerId, keyVersion: 1, enc: opaqueEnc() });
  assert.equal(dup.status, 409);
});

test('create refuses unknown or read-only fields, a foreign member, and missing ciphertext', async () => {
  const a = await activeHousehold('Ann');
  const b = await activeHousehold('Bob');
  const base = { householdId: a.householdId, userId: a.ownerId, keyVersion: 1, enc: opaqueEnc() };
  assert.equal((await admin('post', '/r/records').send({ ...base, title: 'plaintext' })).status, 400);
  assert.equal((await admin('post', '/r/records').send({ ...base, deleted: true })).status, 400);
  assert.equal((await admin('post', '/r/records').send({ ...base, userId: b.ownerId })).status, 400);
  assert.equal((await admin('post', '/r/records').send({ ...base, enc: undefined })).status, 400);
  assert.equal((await admin('post', '/r/records').send({ ...base, enc: { alg: 'x', nonce: '!', ct: '' } })).status, 400);
  // Read-only resources refuse writes.
  assert.equal((await admin('post', '/r/members').send({ name: 'x' })).status, 404);
});

test('list records with the updatedAt date filter, sorted ascending', async () => {
  const { householdId, ownerId } = await activeHousehold('List');
  const first = await admin('post', '/r/records').send({ householdId, userId: ownerId, keyVersion: 1, enc: opaqueEnc() });
  await new Promise((r) => setTimeout(r, 20));
  const second = await admin('post', '/r/records').send({ householdId, userId: ownerId, keyVersion: 1, enc: opaqueEnc() });

  const all = await admin('get', `/r/records?f.householdId=${householdId}`);
  assert.equal(all.body.total, 2);
  assert.deepEqual(all.body.items.map((i) => i.id), [first.body.item.id, second.body.item.id]);

  const since = encodeURIComponent(`${second.body.item.updatedAt}..`);
  const after = await admin('get', `/r/records?f.householdId=${householdId}&f.updatedAt=${since}`);
  assert.deepEqual(after.body.items.map((i) => i.id), [second.body.item.id]);

  const desc = await admin('get', `/r/records?f.householdId=${householdId}&dir=desc&pageSize=1`);
  assert.equal(desc.body.items[0].id, second.body.item.id);
  assert.equal(desc.body.pageSize, 1);

  assert.equal((await admin('get', `/r/records?f.updatedAt=yesterday`)).status, 400);
  assert.equal((await admin('get', `/r/records?f.deleted=maybe`)).status, 400);
});

test('update re-seals and refuses read-only fields; delete tombstones and syncs', async () => {
  const { householdId, ownerId, owner } = await activeHousehold('Upd');
  const created = await admin('post', '/r/records').send({ householdId, userId: ownerId, keyVersion: 1, enc: opaqueEnc() });
  const id = created.body.item.id;

  assert.equal((await admin('patch', `/r/records/${id}`).send({ deleted: true })).status, 400);
  assert.equal((await admin('patch', `/r/records/${id}`).send({ updatedAt: new Date().toISOString() })).status, 400);
  assert.equal((await admin('patch', `/r/records/${id}`).send({ householdId })).status, 400);

  const enc = opaqueEnc();
  const upd = await admin('patch', `/r/records/${id}`).send({ keyVersion: 1, enc });
  assert.equal(upd.status, 200, JSON.stringify(upd.body));
  assert.equal(upd.body.item.enc.ct, enc.ct);

  const del = await admin('delete', `/r/records/${id}`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.body, { ok: true });
  const sync = await request().get('/api/records/sync').set('Authorization', owner.auth);
  const row = sync.body.records.find((r) => String(r._id) === id);
  assert.equal(row.deleted, true);

  const deleted = await admin('get', `/r/records?f.householdId=${householdId}&f.deleted=true`);
  assert.deepEqual(deleted.body.items.map((i) => i.id), [id]);
  assert.equal((await admin('patch', `/r/records/${id}`).send({ keyVersion: 1, enc: opaqueEnc() })).status, 409);
  assert.equal((await admin('delete', `/r/records/${objectId()}`)).status, 404);
});

// ── (5) linked-device provisioning ───────────────────────────────────────────

test('link_device → the phone seals over /keys/link/complete → link_poll hands over once', async () => {
  const { ownerId, owner } = await activeHousehold('Link');
  const epk = b64u(43);
  const start = await admin('post', `/r/members/${ownerId}/actions/link_device`)
    .send({ input: { ephemeralPublicKey: epk, deviceName: 'Iris' } });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const { linkId, qr } = start.body.item;
  assert.deepEqual(JSON.parse(qr), { v: 1, id: linkId, epk });

  const pending = await admin('post', `/r/members/${ownerId}/actions/link_poll`).send({ input: { linkId } });
  assert.equal(pending.body.item.status, 'pending');

  // The owner's phone, signed in as the owner, completes the unchanged relay.
  const sealedPayload = b64u(200);
  const complete = await request().post('/api/keys/link/complete')
    .set('Authorization', owner.auth).send({ linkId, sealedPayload });
  assert.equal(complete.status, 200);

  const got = await admin('post', `/r/members/${ownerId}/actions/link_poll`).send({ input: { linkId } });
  assert.equal(got.body.item.status, 'sealed');
  assert.equal(got.body.item.sealedPayload, sealedPayload);
  const replay = await admin('post', `/r/members/${ownerId}/actions/link_poll`).send({ input: { linkId } });
  assert.equal(replay.status, 404);

  const badKey = await admin('post', `/r/members/${ownerId}/actions/link_device`).send({ input: { ephemeralPublicKey: 'not a key!' } });
  assert.equal(badKey.status, 400);
  const noAction = await admin('post', `/r/members/${ownerId}/actions/nope`).send({});
  assert.equal(noAction.status, 404);
});

test('key_material returns the member’s HDK envelopes (ciphertext only)', async () => {
  const { ownerId, householdId } = await activeHousehold('Keys');
  const res = await admin('post', `/r/members/${ownerId}/actions/key_material`).send({});
  assert.equal(res.status, 200);
  assert.equal(res.body.item.householdId, householdId);
  assert.equal(res.body.item.currentKeyVersion, 1);
  assert.equal(res.body.item.hdkEnvelopes.length, 1);
  assert.equal(res.body.item.hdkEnvelopes[0].keyVersion, 1);
  assert.ok(res.body.item.identityPublicKey);
});
