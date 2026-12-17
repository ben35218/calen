// SI Master App admin contract v1 (mounted at /sima-admin). The portal — and
// Iris, the owner's communications hub, as a linked device — drive Calen through
// the generic list/get/create/update/delete/action routes the manifest
// (./simaAdminManifest.js) declares.
//
// Content-blind like the rest of the API: records are opaque ciphertext; the
// writes reuse the same validation (pickRecordEnc), household attribution, C4
// author rule, D1 view-only check, attachment/photo reapers and poke-and-pull
// fan-out (recordTouched) as routes/records.js, so a record written here is
// indistinguishable from one the app wrote. The device-link actions reuse the
// F4 relay (models/DeviceLink): the owner's unlocked phone still has to scan the
// code and confirm the fingerprint, and that step still raises the "New device
// linked" security alert (routes/keys.js /link/complete, unchanged).
//
// Every route 404s while SIMA_ADMIN_TOKEN is unset, and 401s on a wrong or
// missing x-sima-admin-token (constant-time compare). See
// specs/platform/sima-admin.md.
const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');

const Household = require('../models/Household');
const User = require('../models/User');
const Record = require('../models/Record');
const CustomCalendar = require('../models/CustomCalendar');
const DeviceLink = require('../models/DeviceLink');
const HouseholdKeyEnvelope = require('../models/HouseholdKeyEnvelope');
const ResourceKeyEnvelope = require('../models/ResourceKeyEnvelope');
const { manifest, resourceById } = require('./simaAdminManifest');
const { pickRecordEnc } = require('../services/householdKey');
const { stampHousehold } = require('../services/e2eePolicy');
const { canWriteCalendarType } = require('../services/calendarSharing');
const { reapEventAttachments } = require('../services/eventAttachmentReaper');
const { reapRecipePhotos } = require('../services/recipePhotoReaper');
const { recordTouched } = require('../services/recordChanges');

const router = express.Router();

// Same TTL and key-shape rule as the F4 relay in routes/keys.js.
const LINK_TTL_MS = 5 * 60 * 1000;
const isB64ish = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9_-]+$/.test(s);
const isObjectId = (s) => typeof s === 'string' && /^[a-f0-9]{24}$/i.test(s);
const oid = (s) => new mongoose.Types.ObjectId(s);
const str = (v) => (v == null ? null : String(v));
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => new HttpError(400, msg);
const notFound = (msg = 'Not found') => new HttpError(404, msg);

// ── Token gate ──────────────────────────────────────────────────────────────
function digest(s) {
  return crypto.createHash('sha256').update(String(s)).digest();
}
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  const expected = process.env.SIMA_ADMIN_TOKEN;
  if (!expected) return res.status(404).json({ error: 'Not found' });
  const got = req.get('x-sima-admin-token') || '';
  // Hash both sides so timingSafeEqual sees equal lengths and the compare time
  // reveals nothing about the token's length or prefix.
  if (!got || !crypto.timingSafeEqual(digest(got), digest(expected))) {
    return res.status(401).json({ error: 'Invalid admin token' });
  }
  next();
});

// ── Query helpers ───────────────────────────────────────────────────────────
function paging(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(query.pageSize, 10) || 25));
  return { page, pageSize, skip: (page - 1) * pageSize };
}

function parseBool(v, field) {
  if (v === 'true' || v === true) return true;
  if (v === 'false' || v === false) return false;
  throw bad(`f.${field} must be true or false`);
}

// `from..to`, either side may be empty. A bare YYYY-MM-DD `to` covers that whole
// day (UTC); a full timestamp is taken as given. Both ends inclusive.
function parseDateRange(v, field) {
  const s = String(v);
  if (!s.includes('..')) throw bad(`f.${field} must be from..to`);
  const [fromS, toS] = s.split('..');
  const range = {};
  if (fromS) {
    const d = new Date(fromS);
    if (Number.isNaN(d.getTime())) throw bad(`f.${field}: invalid from date`);
    range.$gte = d;
  }
  if (toS) {
    let d = new Date(toS);
    if (Number.isNaN(d.getTime())) throw bad(`f.${field}: invalid to date`);
    if (/^\d{4}-\d{2}-\d{2}$/.test(toS)) d = new Date(d.getTime() + 24 * 60 * 60 * 1000 - 1);
    range.$lte = d;
  }
  return range;
}

function idFilter(v, field) {
  if (!isObjectId(String(v))) throw bad(`f.${field} must be an id`);
  return oid(String(v));
}

function filtersOf(query) {
  const out = {};
  for (const [k, v] of Object.entries(query)) {
    if (k.startsWith('f.') && v !== '' && v != null) out[k.slice(2)] = Array.isArray(v) ? v[0] : v;
  }
  return out;
}

function sortOf(resource, query, sortable) {
  const field = query.sort || resource.sort.field;
  const dir = (query.dir || resource.sort.dir) === 'desc' ? -1 : 1;
  const path = sortable[field];
  if (!path) throw bad(`cannot sort by ${field}`);
  return { [path]: dir, _id: dir };
}

// Reject any body key that isn't a manifest field, and any readonly one.
function checkBody(resource, body, { allowReadonly = [] } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('body must be an object');
  const fields = new Map(resource.fields.map((f) => [f.id, f]));
  for (const key of Object.keys(body)) {
    const f = fields.get(key);
    if (!f) throw bad(`unknown field: ${key}`);
    if (f.readonly && !allowReadonly.includes(key)) throw bad(`${key} is read-only`);
  }
}

// ── Adapters ────────────────────────────────────────────────────────────────
const fullName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || null;
const MEMBER_FIELDS = 'firstName lastName email householdId identityPublicKey createdAt';

async function householdItems(rows) {
  const ids = rows.map((h) => h._id);
  const ownerIds = rows.map((h) => h.ownerId).filter(Boolean);
  const [owners, counts] = await Promise.all([
    User.find({ _id: { $in: ownerIds } }, 'firstName lastName').lean(),
    User.aggregate([{ $match: { householdId: { $in: ids } } }, { $group: { _id: '$householdId', n: { $sum: 1 } } }]),
  ]);
  const ownerById = new Map(owners.map((u) => [String(u._id), u]));
  const countById = new Map(counts.map((c) => [String(c._id), c.n]));
  return rows.map((h) => ({
    id: String(h._id),
    ownerName: fullName(ownerById.get(String(h.ownerId))),
    ownerId: str(h.ownerId),
    timezone: h.timezone || null,
    memberCount: countById.get(String(h._id)) || 0,
    e2eeActive: !!h.e2eeActive,
    currentKeyVersion: h.currentKeyVersion || 0,
    createdAt: h.createdAt || null,
  }));
}

async function memberItems(rows) {
  const hhIds = [...new Set(rows.map((u) => str(u.householdId)).filter(Boolean))];
  const households = await Household.find({ _id: { $in: hhIds } }, 'ownerId').lean();
  const ownerOf = new Map(households.map((h) => [String(h._id), str(h.ownerId)]));
  return rows.map((u) => ({
    id: String(u._id),
    name: fullName(u),
    email: u.email || null,
    householdId: str(u.householdId),
    isOwner: !!u.householdId && ownerOf.get(String(u.householdId)) === String(u._id),
    keysEnrolled: !!u.identityPublicKey,
    identityPublicKey: u.identityPublicKey || null,
    createdAt: u.createdAt || null,
  }));
}

async function calendarItems(rows) {
  const owners = await User.find({ _id: { $in: rows.map((c) => c.userId) } }, 'householdId').lean();
  const hhOf = new Map(owners.map((u) => [String(u._id), str(u.householdId)]));
  return rows.map((c) => ({
    id: String(c._id),
    key: c.key,
    name: c.name,
    color: c.color || null,
    ownerId: str(c.userId),
    householdId: hhOf.get(String(c.userId)) || null,
    sharedWithHousehold: !!c.sharedWithHousehold,
    calKeyVersion: c.calKeyVersion || 0,
  }));
}

function recordItem(r) {
  return {
    id: String(r._id),
    householdId: str(r.householdId),
    userId: str(r.userId),
    keyVersion: r.keyVersion ?? null,
    enc: r.enc && r.enc.ct ? { alg: r.enc.alg, nonce: r.enc.nonce, ct: r.enc.ct, ...(r.enc.ks ? { ks: r.enc.ks } : {}) } : null,
    scope: r.scope && r.scope.resource ? { kind: r.scope.kind, resource: r.scope.resource, version: r.scope.version } : null,
    scopeResource: r.scope?.resource || null,
    deleted: !!r.deleted,
    createdAt: r.createdAt || null,
    updatedAt: r.updatedAt || null,
  };
}

const adapters = {
  households: {
    model: Household,
    sortable: { createdAt: 'createdAt', timezone: 'timezone', currentKeyVersion: 'currentKeyVersion' },
    async filter(f, q) {
      const m = {};
      if (f.id) m._id = idFilter(f.id, 'id');
      if (f.ownerId) m.ownerId = idFilter(f.ownerId, 'ownerId');
      if (q) {
        // The household name is sealed on an encrypted household, so search the
        // owner's name/email instead.
        const re = new RegExp(escapeRegex(q), 'i');
        const owners = await User.find({ $or: [{ firstName: re }, { lastName: re }, { email: re }] }).distinct('_id');
        m.ownerId = m.ownerId ? { $in: owners.filter((o) => String(o) === String(m.ownerId)) } : { $in: owners };
      }
      return m;
    },
    select: 'ownerId timezone e2eeActive currentKeyVersion createdAt',
    items: householdItems,
  },
  members: {
    model: User,
    sortable: { createdAt: 'createdAt', name: 'firstName', email: 'email' },
    async filter(f, q) {
      const m = {};
      if (f.householdId) m.householdId = idFilter(f.householdId, 'householdId');
      if (f.email) m.email = new RegExp(escapeRegex(f.email), 'i');
      if (f.isOwner != null) {
        const owners = await Household.find({}).distinct('ownerId');
        m._id = parseBool(f.isOwner, 'isOwner') ? { $in: owners } : { $nin: owners };
      }
      if (q) {
        const re = new RegExp(escapeRegex(q), 'i');
        m.$or = [{ firstName: re }, { lastName: re }, { email: re }];
      }
      return m;
    },
    select: MEMBER_FIELDS,
    items: memberItems,
  },
  calendars: {
    model: CustomCalendar,
    sortable: { name: 'name', key: 'key' },
    async filter(f, q) {
      const m = {};
      if (f.householdId) {
        m.userId = { $in: await User.find({ householdId: idFilter(f.householdId, 'householdId') }).distinct('_id') };
      }
      if (f.ownerId) {
        const owner = idFilter(f.ownerId, 'ownerId');
        m.userId = m.userId ? { $in: m.userId.$in.filter((u) => String(u) === String(owner)) } : owner;
      }
      if (q) m.name = new RegExp(escapeRegex(q), 'i');
      return m;
    },
    select: 'key name color userId sharedWithHousehold calKeyVersion',
    items: async (rows) => calendarItems(rows),
  },
  records: {
    model: Record,
    sortable: { updatedAt: 'updatedAt', createdAt: 'createdAt' },
    async filter(f) {
      const m = {};
      if (f.householdId) m.householdId = idFilter(f.householdId, 'householdId');
      if (f.scopeResource) m['scope.resource'] = String(f.scopeResource);
      if (f.updatedAt) m.updatedAt = parseDateRange(f.updatedAt, 'updatedAt');
      if (f.deleted != null) m.deleted = parseBool(f.deleted, 'deleted');
      return m;
    },
    select: null,
    items: async (rows) => rows.map(recordItem),
  },
};

function resourceOr404(id) {
  const resource = resourceById(id);
  if (!resource || !adapters[id]) throw notFound('No such resource');
  return { resource, adapter: adapters[id] };
}

// ── Record writes (the routes/records.js rules, acting as a named member) ────

// The member a write acts as: must exist and belong to the household.
async function actingMember(userId, household) {
  if (!isObjectId(str(userId) || '')) throw bad('userId must be a member id');
  const member = await User.findById(userId, '_id householdId').lean();
  if (!member || String(member.householdId) !== String(household._id)) {
    throw bad('userId is not a member of that household');
  }
  return member;
}

function pickScope(scope) {
  if (scope == null) return {};
  if (scope && (scope.kind === 'calendar' || scope.kind === 'trip')
    && typeof scope.resource === 'string' && Number.isInteger(scope.version)) {
    return { scope: { kind: scope.kind, resource: scope.resource, version: scope.version } };
  }
  throw bad('scope must be { kind: "calendar"|"trip", resource, version }');
}

function pickEnc(body) {
  if (!Number.isInteger(body.keyVersion)) throw bad('keyVersion must be an integer');
  let enc;
  try { enc = pickRecordEnc(body); } catch (msg) { throw bad(String(msg)); }
  if (!enc.enc) throw bad('enc is required');
  return enc;
}

// D1 view-only access, as routes/records.js calendarWriteBlocked: a member short
// of 'full' access on a shared calendar may not write its records.
async function assertCalendarWritable(member, household, scope) {
  if (!scope || scope.kind !== 'calendar') return;
  const scopeIds = await User.find({ householdId: household._id }).distinct('_id');
  const can = await canWriteCalendarType(CustomCalendar, { userId: member._id, scopeIds }, scope.resource);
  if (can === false) throw new HttpError(409, 'That member has view-only access to this calendar');
}

async function createRecord(body) {
  const resource = resourceById('records');
  checkBody(resource, body, { allowReadonly: ['id'] });
  if (!isObjectId(str(body.householdId) || '')) throw bad('householdId is required');
  const household = await Household.findById(body.householdId);
  if (!household) throw bad('No such household');
  const member = await actingMember(body.userId, household);
  const enc = pickEnc(body);
  const data = { ...enc, ...pickScope(body.scope) };
  if (body.id != null) {
    if (!isObjectId(String(body.id))) throw bad('id must be a 24-hex id');
    if (await Record.exists({ _id: body.id })) throw new HttpError(409, 'A record with that id already exists');
    data._id = body.id;
  }
  await assertCalendarWritable(member, household, data.scope);
  stampHousehold(household, data);
  // C4: on an encrypted household an HDK record attributes only to the
  // household (author sealed inside enc); keep the plaintext author for a
  // resource-scoped record or a not-yet-active household.
  if (data.enc?.ks || !household.e2eeActive) data.userId = member._id;
  const record = await Record.create(data);
  recordTouched({ householdId: record.householdId, userId: member._id, sessionId: null, scope: record.scope });
  return recordItem(record.toObject());
}

async function loadRecord(id) {
  if (!isObjectId(id)) throw notFound();
  const record = await Record.findById(id).lean();
  if (!record) throw notFound();
  const household = record.householdId ? await Household.findById(record.householdId) : null;
  if (!household) throw new HttpError(409, 'That record has no household; manage it from the app');
  return { record, household };
}

// The member a PATCH/DELETE acts as: the one named, else the record's plaintext
// author while still in the household, else the household owner.
async function memberFor(record, household, userId) {
  if (userId != null) return actingMember(userId, household);
  if (record.userId) {
    const author = await User.findById(record.userId, '_id householdId').lean();
    if (author && String(author.householdId) === String(household._id)) return author;
  }
  return actingMember(str(household.ownerId), household);
}

async function updateRecord(id, body) {
  const resource = resourceById('records');
  checkBody(resource, body);
  if (body.householdId !== undefined) throw bad('householdId is set on create only');
  const { record, household } = await loadRecord(id);
  if (record.deleted) throw new HttpError(409, 'That record is deleted');
  const member = await memberFor(record, household, body.userId);
  const updates = { ...pickEnc(body), ...pickScope(body.scope) };
  await assertCalendarWritable(member, household, record.scope);
  await assertCalendarWritable(member, household, updates.scope);
  stampHousehold(household, updates);
  const saved = await Record.findOneAndUpdate({ _id: id }, updates, { returnDocument: 'after', runValidators: true });
  recordTouched({ householdId: saved.householdId, userId: member._id, sessionId: null, scope: saved.scope });
  return recordItem(saved.toObject());
}

async function deleteRecord(id, userId) {
  const { record, household } = await loadRecord(id);
  const member = await memberFor(record, household, userId);
  await assertCalendarWritable(member, household, record.scope);
  const saved = await Record.findOneAndUpdate({ _id: id }, { deleted: true }, { returnDocument: 'after', timestamps: true });
  // Same cascade as DELETE /records/:id: reap any files the record owned.
  await reapEventAttachments(id).catch(() => {});
  await reapRecipePhotos(id).catch(() => {});
  recordTouched({ householdId: saved.householdId, userId: member._id, sessionId: null, scope: saved.scope });
}

// ── Member actions (linked-device provisioning) ─────────────────────────────

async function loadMember(id) {
  if (!isObjectId(id)) throw notFound();
  const user = await User.findById(id, MEMBER_FIELDS).lean();
  if (!user) throw notFound();
  return user;
}

const memberActions = {
  // Open an F4 relay slot for this member, exactly as POST /keys/link/start does
  // for a signed-in new device. The member's phone (Privacy & Security → Link another
  // device) scans it and seals the identity keypair to the ephemeral key.
  async link_device(user, input) {
    if (!user.identityPublicKey) throw new HttpError(409, 'That member has not set up encryption yet');
    const { ephemeralPublicKey, deviceName } = input;
    if (!isB64ish(ephemeralPublicKey, 128)) throw bad('A valid ephemeral public key is required');
    await DeviceLink.deleteMany({ userId: user._id, status: { $ne: 'sealed' } });
    const link = await DeviceLink.create({
      userId: user._id,
      ephemeralPublicKey,
      deviceName: typeof deviceName === 'string' ? deviceName.slice(0, 100) : undefined,
      expiresAt: new Date(Date.now() + LINK_TTL_MS),
    });
    return {
      message: 'Show the qr as a QR code; on the phone open Calen → Profile → Privacy & Security → Link another device, scan it, compare the fingerprint, and approve.',
      item: {
        linkId: link.linkId,
        qr: JSON.stringify({ v: 1, id: link.linkId, epk: ephemeralPublicKey }),
        expiresAt: link.expiresAt,
      },
    };
  },
  // Poll the slot; once sealed, hand over the opaque payload and burn the slot.
  async link_poll(user, input) {
    if (typeof input.linkId !== 'string' || !input.linkId) throw bad('linkId is required');
    const link = await DeviceLink.findOne({ linkId: input.linkId, userId: user._id });
    if (!link || link.expiresAt.getTime() < Date.now()) throw notFound('That link has expired');
    if (link.status !== 'sealed') return { item: { status: link.status } };
    const sealedPayload = link.sealedPayload;
    await DeviceLink.deleteOne({ _id: link._id });
    return { item: { status: 'sealed', sealedPayload } };
  },
  // Everything a linked device needs to open this member's records: the HDK
  // envelopes sealed to their identity key and the calendar/trip key envelopes
  // they or their household hold. All ciphertext.
  async key_material(user) {
    const household = user.householdId ? await Household.findById(user.householdId, 'currentKeyVersion').lean() : null;
    const [hdk, resourceKeys] = await Promise.all([
      household
        ? HouseholdKeyEnvelope.find({ householdId: household._id, userId: user._id }, 'keyVersion wrappedHDK').sort('keyVersion').lean()
        : [],
      ResourceKeyEnvelope.find({
        $or: [
          { recipient: 'member', userId: user._id },
          ...(household ? [{ recipient: 'household', householdId: household._id }] : []),
        ],
      }, 'resourceType resourceKey keyVersion recipient hdkVersion wrappedKey').lean(),
    ]);
    return {
      item: {
        id: String(user._id),
        householdId: str(user.householdId),
        identityPublicKey: user.identityPublicKey || null,
        currentKeyVersion: household?.currentKeyVersion || 0,
        hdkEnvelopes: hdk.map((e) => ({ keyVersion: e.keyVersion, wrappedHDK: e.wrappedHDK })),
        resourceEnvelopes: resourceKeys.map((e) => ({
          resourceType: e.resourceType,
          resourceKey: e.resourceKey,
          keyVersion: e.keyVersion,
          recipient: e.recipient,
          hdkVersion: e.hdkVersion ?? null,
          wrappedKey: e.wrappedKey,
        })),
      },
    };
  },
};

// ── Routes ──────────────────────────────────────────────────────────────────
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err?.name === 'ValidationError' || err?.name === 'CastError') return res.status(400).json({ error: err.message });
    console.error('[sima-admin]', err?.message || err);
    res.status(500).json({ error: 'Internal error' });
  }
};

router.get('/manifest', (req, res) => res.json(manifest));

router.get('/kpis', handle(async (req, res) => {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [households, members, recordsWeek] = await Promise.all([
    Household.countDocuments({}),
    User.countDocuments({}),
    Record.countDocuments({ updatedAt: { $gte: weekAgo } }),
  ]);
  const values = { households, members, records_week: recordsWeek };
  res.json({ kpis: manifest.kpis.map((k) => ({ id: k.id, value: values[k.id] })) });
}));

router.get('/r/:resource', handle(async (req, res) => {
  const { resource, adapter } = resourceOr404(req.params.resource);
  const { page, pageSize, skip } = paging(req.query);
  const q = resource.search && typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const match = await adapter.filter(filtersOf(req.query), q);
  const sort = sortOf(resource, req.query, adapter.sortable);
  const [rows, total] = await Promise.all([
    adapter.model.find(match, adapter.select).sort(sort).skip(skip).limit(pageSize).lean(),
    adapter.model.countDocuments(match),
  ]);
  res.json({ items: await adapter.items(rows), total, page, pageSize });
}));

router.get('/r/:resource/:id', handle(async (req, res) => {
  const { adapter } = resourceOr404(req.params.resource);
  if (!isObjectId(req.params.id)) throw notFound();
  const row = await adapter.model.findById(req.params.id, adapter.select).lean();
  if (!row) throw notFound();
  const [item] = await adapter.items([row]);
  res.json({ item });
}));

router.post('/r/:resource', handle(async (req, res) => {
  const { resource } = resourceOr404(req.params.resource);
  if (!resource.can?.create) throw notFound('That resource cannot be created here');
  res.status(201).json({ item: await createRecord(req.body) });
}));

router.patch('/r/:resource/:id', handle(async (req, res) => {
  const { resource } = resourceOr404(req.params.resource);
  if (!resource.can?.update) throw notFound('That resource cannot be changed here');
  res.json({ item: await updateRecord(req.params.id, req.body) });
}));

router.delete('/r/:resource/:id', handle(async (req, res) => {
  const { resource } = resourceOr404(req.params.resource);
  if (!resource.can?.delete) throw notFound('That resource cannot be deleted here');
  await deleteRecord(req.params.id, typeof req.query.userId === 'string' ? req.query.userId : undefined);
  res.json({ ok: true });
}));

router.post('/r/:resource/:id/actions/:action', handle(async (req, res) => {
  const { resource } = resourceOr404(req.params.resource);
  const action = (resource.actions || []).find((a) => a.id === req.params.action && a.scope === 'row');
  if (resource.id !== 'members' || !action || !memberActions[action.id]) throw notFound('No such action');
  const user = await loadMember(req.params.id);
  const input = req.body?.input && typeof req.body.input === 'object' ? req.body.input : {};
  const out = await memberActions[action.id](user, input);
  res.json({ ok: true, ...out });
}));

router.post('/r/:resource/actions/:action', handle(async (req) => {
  resourceOr404(req.params.resource);
  throw notFound('No such action');
}));

router.post('/actions/:action', handle(async () => {
  throw notFound('No such action');
}));

router.use((req, res) => res.status(404).json({ error: 'Not found' }));

module.exports = router;
