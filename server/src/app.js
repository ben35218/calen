// Express app construction, separated from the process concerns in index.js
// (dotenv, DB connect, listen, scheduler, crash supervisor) so the integration
// tests can mount the real app over an in-memory MongoDB without opening a port.
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');

const authRoutes = require('./routes/auth');
const categoryRoutes = require('./routes/categories');
const propertyRoutes = require('./routes/properties');
const itemRoutes = require('./routes/items');
const manualRoutes = require('./routes/manuals');
const receiptRoutes = require('./routes/receipts');
const taskRoutes = require('./routes/tasks');
const recordRoutes = require('./routes/records');
const taskTemplateRoutes = require('./routes/taskTemplates');
const choreRoutes = require('./routes/chores');
const choreTemplateRoutes = require('./routes/choreTemplates');
const eventAttachmentRoutes = require('./routes/eventAttachments');
const customCalendarRoutes = require('./routes/calendars');
const invitationRoutes = require('./routes/invitations');
const calendarChatRoutes = require('./routes/calendarChat');
const callsRoutes = require('./routes/calls');
const { requireAiCalls } = require('./config/features');
const maintenanceChatRoutes = require('./routes/maintenanceChat');
const maintenancePlanChatRoutes = require('./routes/maintenancePlanChat');
const choresChatRoutes = require('./routes/choresChat');
const tripsChatRoutes = require('./routes/tripsChat');
const formAssistRoutes = require('./routes/formAssist');
const placesRoutes = require('./routes/places');
const historyRoutes = require('./routes/history');
const settingsRoutes = require('./routes/settings');
const odometerRoutes = require('./routes/odometer');
const weatherRoutes = require('./routes/weather');
const contactsRoutes = require('./routes/contacts');
const ecardRoutes = require('./routes/ecards');
const recipeRoutes = require('./routes/recipes');
const recipeScheduleRoutes = require('./routes/recipeSchedule');
const tripRoutes = require('./routes/trips');
const householdRoutes = require('./routes/household');
const keyRoutes = require('./routes/keys');
const notificationRoutes = require('./routes/notifications');
const billingRoutes = require('./routes/billing');
const moderationRoutes = require('./routes/moderation');
const feedbackRoutes = require('./routes/feedback');
const monetizationConfigRoutes = require('./routes/monetizationConfig');
const adminRoutes = require('./routes/admin');
const adminAnalyticsRoutes = require('./routes/adminAnalytics');
const adminEmailRoutes = require('./routes/adminEmail');
const adminQaRoutes = require('./routes/adminQa');
const simaAdminRoutes = require('./routes/simaAdmin');

// Patch the Anthropic SDK once so one-shot AI calls auto-record token usage
// against the weekly budget (see services/aiUsage.js). Streaming chat records
// separately in chatStream.js.
require('./services/aiUsage').patchAnthropic();

const app = express();

// Behind Render's proxy the client address arrives in X-Forwarded-For; without
// this every request shares the LB's IP and per-IP rate limits punish everyone.
app.set('trust proxy', 1);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

// Nothing the API answers may be stored by an HTTP cache, and it never answers
// 304. Express's default weak ETag let iOS's URL cache (NSURLCache, which React
// Native's networking rides) keep a GET's response for weeks and revalidate it
// with If-None-Match; on the 304 the app was handed the CACHED response's
// headers — including an `X-Refreshed-Token` minted in a previous session. The
// client dutifully swapped its just-issued token for that expired one, the
// next calls 401'd, and every sign-in on TestFlight build 47–49 bounced back to
// the login screen within seconds. `no-store` stops new entries being written
// and evicts the stale one on the first 200 that replaces it; disabling ETags
// means a device still holding a stale entry can never get a 304 for it.
app.set('etag', false);
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// CORS allowlist. The admin web app sends an Origin and must be allowed
// explicitly; the native mobile app sends no Origin and is allowed through
// (the `!origin` case). Set CORS_ORIGINS (comma-separated) for production;
// CLIENT_URL is honored as a fallback. In non-production any localhost /
// 127.0.0.1 origin is allowed so the admin dev server works even when Vite
// bumps its port (5174 busy → 5175, 5176, ...).
const isProd = process.env.NODE_ENV === 'production';
const DEV_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const configuredOrigins = (process.env.CORS_ORIGINS || process.env.CLIENT_URL || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(cors({
  origin(origin, cb) {
    // No Origin header → native app / curl / same-origin → allow.
    if (!origin || configuredOrigins.includes(origin)) return cb(null, true);
    if (!isProd && DEV_ORIGIN_RE.test(origin)) return cb(null, true);
    return cb(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
  // Sliding session refresh: browser clients (admin app) can only read this
  // response header if it's exposed explicitly.
  exposedHeaders: ['X-Refreshed-Token'],
}));
// Chat requests may carry base64-encoded image/PDF attachments inline, so they
// need a much larger body limit than the 100kb default. Register a roomy parser
// on just the chat paths (before the global tight one, which skips a body that's
// already been parsed) so every other route keeps the small limit.
const chatJson = express.json({ limit: '15mb' });
app.use('/api/calendar/chat', chatJson);
app.use('/api/maintenance/chat', chatJson);
app.use('/api/maintenance/plan-chat', chatJson);
app.use('/api/chores/chat', chatJson);
app.use('/api/trips/chat', chatJson);
// A test-plan import posts a whole document as text (specs/features/release-qa.md).
// The repo's plan is ~150 KB today, well over the default 100 KB limit — and like
// the chat routes, this has to be mounted BEFORE the global parser below, or the
// global one 413s the request first.
app.use('/api/admin/qa/cases/import', express.json({ limit: '4mb' }));
app.use(express.json());
app.use('/uploads', express.static(path.resolve(process.env.UPLOAD_DIR || './uploads')));

app.use('/api/auth', authRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/properties', propertyRoutes);
app.use('/api/items', itemRoutes);
app.use('/api/manuals', manualRoutes);
app.use('/api/receipts', receiptRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/records', recordRoutes);
app.use('/api/task-templates', taskTemplateRoutes);
app.use('/api/chores', choreRoutes);
app.use('/api/chore-templates', choreTemplateRoutes);
app.use('/api/calendar/chat', calendarChatRoutes);
// Assistant phone calls ship behind AI_CALLS_ENABLED (unset in production →
// every /api/calls path, the Vapi webhook included, answers 404).
app.use('/api/calls', requireAiCalls, callsRoutes);
app.use('/api/maintenance/chat', maintenanceChatRoutes);
app.use('/api/maintenance/plan-chat', maintenancePlanChatRoutes);
app.use('/api/chores/chat', choresChatRoutes);
app.use('/api/trips/chat', tripsChatRoutes);
app.use('/api/form-assist', formAssistRoutes);
app.use('/api/calendar', eventAttachmentRoutes);
app.use('/api/calendars', customCalendarRoutes);
app.use('/api/invitations', invitationRoutes);
app.use('/api/places', placesRoutes);
app.use('/api/history', historyRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/vehicles/:itemId/odometer', odometerRoutes);
app.use('/api/weather', weatherRoutes);
app.use('/api/contacts', contactsRoutes);
// Deprecated alias: app builds from before the Person→Contact rename call
// /api/people/{import,classify}. Keep it mounted so an installed build keeps
// importing contacts; remove once those builds are out of circulation.
app.use('/api/people', contactsRoutes);
app.use('/api/ecards', ecardRoutes);
app.use('/api/recipes', recipeRoutes);
app.use('/api/recipe-schedule', recipeScheduleRoutes);
app.use('/api/trips', tripRoutes);
app.use('/api/household', householdRoutes);
app.use('/api/keys', keyRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/moderation', moderationRoutes);
app.use('/api/feedback', feedbackRoutes);
// Admin-only monetization config (consumed by the separate admin web app).
// Gated by requireAuth + requireAdmin inside the router.
app.use('/api/monetization-config', monetizationConfigRoutes);
// Admin analytics (content-blind product-usage insights). requireAdmin-gated.
// Mounted before the broader /api/admin so its paths match without falling
// through that router's auth stack first.
app.use('/api/admin/analytics', adminAnalyticsRoutes);
// Admin email surfaces (outbound send log + support@ inbox). requireAdmin-gated.
app.use('/api/admin/email', adminEmailRoutes);
// Release QA (test cases, runs, sign-off). requireAdmin-gated. Mounted before
// the broader /api/admin for the same reason as the two above.
app.use('/api/admin/qa', adminQaRoutes);
// Admin-only ops surfaces (users, E2EE readiness, audit log). requireAdmin-gated.
app.use('/api/admin', adminRoutes);

// SI Master App admin contract (portal + Iris as a linked device). Token-gated
// inside the router; every route 404s while SIMA_ADMIN_TOKEN is unset.
app.use('/sima-admin', simaAdminRoutes);

app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
});

module.exports = app;
