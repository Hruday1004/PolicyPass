import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  authenticateUser,
  createAssessment,
  createUser,
  deleteAssessment,
  exportAuditCsv,
  flushStoreNow,
  getAssessmentByIdOrSlug,
  getAuditPack,
  getComplianceReport,
  getMcpLogs,
  getOverdueRoster,
  getPublicAssessment,
  getReceipt,
  getRecentAttempts,
  getWorkspaceOverview,
  initStore,
  listAssessments,
  resetDemoData,
  submitAttempt,
  updateAssessment,
} from './store.js';
import { getMcpInfoPayload, handleMcpPost, resolveBaseUrl } from './mcp.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '../public');

initStore();

// ==================== ZERO-AI SESSION AUTH (Persistent Sign-Up & Sign-In) ====================
const sessions = new Map();

// Periodic session cleanup (never leaks memory under heavy traffic)
setInterval(() => {
  const now = Date.now();
  for (const [tok, sess] of sessions.entries()) {
    if (now > sess.expiresAt) sessions.delete(tok);
  }
}, 1000 * 60 * 30).unref();

function issueSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, {
    user,
    createdAt: Date.now(),
    expiresAt: Date.now() + 1000 * 60 * 60 * 24 * 7,
  });
  return token;
}

function getSessionFromReq(req) {
  const auth = String(req.headers.authorization || '');
  let token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token && req.query?.token) token = String(req.query.token).trim();
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return { token, ...session };
}

function requireAuth(req, res, next) {
  const session = getSessionFromReq(req);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.' });
  }
  req.user = session.user;
  next();
}

const app = express();
app.set('trust proxy', true);

app.use(
  cors({
    origin: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Mcp-Session-Id', 'MCP-Protocol-Version'],
    exposedHeaders: ['Mcp-Session-Id'],
  })
);
app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'PolicyPass',
    aiInsideApp: false,
    aiKeysConfigured: 0,
    timestamp: new Date().toISOString(),
  });
});

// ==================== REAL MCP ENDPOINT (Streamable HTTP) ====================
app.post('/mcp', handleMcpPost);

app.get('/mcp', (req, res) => {
  const accept = String(req.headers.accept || '');
  if (accept.includes('text/event-stream')) {
    return res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed: stateless Streamable HTTP uses POST /mcp.' },
      id: null,
    });
  }
  res.json(getMcpInfoPayload(req));
});

app.delete('/mcp', (_req, res) => {
  res.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed: stateless mode has no sessions to close.' },
    id: null,
  });
});

// ==================== AUTH ROUTES (Zero-AI Local Sessions + Sign-Up) ====================
app.post('/api/auth/signup', (req, res) => {
  try {
    const user = createUser({
      name: req.body?.name,
      email: req.body?.email,
      password: req.body?.password,
      org: req.body?.org,
    });
    const token = issueSession(user);
    res.status(201).json({ token, user });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  const user = authenticateUser(email, password);
  if (!user) {
    return res.status(401).json({
      error: 'Invalid email or password. Use demo credentials (founder@policypass.app / demo1234) or create a new account.',
    });
  }

  const token = issueSession(user);
  res.json({ token, user });
});

app.get('/api/auth/me', (req, res) => {
  const session = getSessionFromReq(req);
  if (!session) return res.json({ authenticated: false, user: null });
  res.json({ authenticated: true, user: session.user });
});

app.post('/api/auth/logout', (req, res) => {
  const session = getSessionFromReq(req);
  if (session) sessions.delete(session.token);
  res.json({ ok: true });
});

// ==================== REST API (Dashboard & Public Quiz) ====================
app.get('/api/overview', requireAuth, (req, res) => {
  const baseUrl = resolveBaseUrl(req);
  res.json({
    ...getWorkspaceOverview(),
    recentAttempts: getRecentAttempts(6),
    baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
    aiInsideApp: false,
  });
});

app.get('/api/assessments', requireAuth, (_req, res) => {
  res.json({ assessments: listAssessments() });
});

app.get('/api/assessments/:idOrSlug', requireAuth, (req, res) => {
  const found = getAssessmentByIdOrSlug(req.params.idOrSlug);
  if (!found) return res.status(404).json({ error: 'Assessment not found.' });
  res.json({ assessment: found });
});

app.get('/api/assessments/:idOrSlug/report', requireAuth, (req, res) => {
  const report = getComplianceReport(req.params.idOrSlug);
  if (!report) return res.status(404).json({ error: 'Assessment not found.' });
  res.json({ report });
});

app.get('/api/assessments/:idOrSlug/overdue', requireAuth, (req, res) => {
  const overdue = getOverdueRoster(req.params.idOrSlug, resolveBaseUrl(req));
  if (!overdue) return res.status(404).json({ error: 'Assessment not found.' });
  res.json({ overdue });
});

app.get('/api/audit-pack', requireAuth, (req, res) => {
  res.json(getAuditPack(resolveBaseUrl(req)));
});

app.get('/api/export/audit-pack.json', requireAuth, (req, res) => {
  const pack = getAuditPack(resolveBaseUrl(req));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="policypass-soc2-audit-pack.json"');
  res.send(JSON.stringify(pack, null, 2));
});

app.get('/api/mcp-info', (req, res) => {
  res.json(getMcpInfoPayload(req));
});

app.post('/api/assessments', requireAuth, (req, res) => {
  try {
    const created = createAssessment(req.body, { source: 'web_ui' });
    res.status(201).json({ assessment: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/assessments/:idOrSlug', requireAuth, (req, res) => {
  try {
    const updated = updateAssessment(req.params.idOrSlug, req.body, { source: 'web_ui' });
    if (!updated) return res.status(404).json({ error: 'Assessment not found.' });
    res.json({ assessment: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/assessments/:idOrSlug', requireAuth, (req, res) => {
  try {
    const updated = updateAssessment(req.params.idOrSlug, req.body, { source: 'web_ui' });
    if (!updated) return res.status(404).json({ error: 'Assessment not found.' });
    res.json({ assessment: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/assessments/:idOrSlug', requireAuth, (req, res) => {
  const removed = deleteAssessment(req.params.idOrSlug);
  if (!removed) return res.status(404).json({ error: 'Assessment not found.' });
  res.json({ deleted: true, id: removed.id });
});

// Public quiz endpoints (answer keys NEVER leaked before submit, micro-cached for 100+ concurrent learners)
app.get('/api/public/assessments/:idOrSlug', (req, res) => {
  const pub = getPublicAssessment(req.params.idOrSlug);
  if (!pub) return res.status(404).json({ error: 'Quiz not found.' });
  res.setHeader('Cache-Control', 'public, max-age=5');
  res.json({ assessment: pub });
});

app.post('/api/public/assessments/:idOrSlug/submit', (req, res) => {
  try {
    const attempt = submitAttempt(req.params.idOrSlug, req.body || {});
    if (!attempt) return res.status(404).json({ error: 'Quiz not found.' });
    res.status(201).json({ attempt });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Public cryptographic receipt verification
app.get('/api/verify/:receiptId', (req, res) => {
  const receipt = getReceipt(req.params.receiptId);
  if (!receipt) return res.status(404).json({ error: 'Receipt ID not found.' });
  res.json({ receipt });
});

// Live MCP activity log
app.get('/api/mcp-logs', requireAuth, (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 25)));
  res.json({
    mcpUrl: `${resolveBaseUrl(req)}/mcp`,
    logs: getMcpLogs(limit),
  });
});

// CSV Audit Export
app.get('/api/export/csv', requireAuth, (req, res) => {
  const idOrSlug = req.query.assessment ? String(req.query.assessment) : null;
  const csv = exportAuditCsv(idOrSlug);
  const fileName = idOrSlug ? `policypass-${idOrSlug}-audit.csv` : 'policypass-full-audit.csv';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(csv);
});

// Reset demo data (handy for reviewers after testing)
app.post('/api/reset-demo', requireAuth, (_req, res) => {
  res.json({ reset: true, overview: resetDemoData() });
});

// ==================== STATIC FRONTEND & CLEAN ROUTES ====================
const sendSpa = (_req, res) => {
  res.sendFile('index.html', { root: PUBLIC_DIR });
};

app.use(express.static(PUBLIC_DIR));

app.get(['/', '/login', '/audit', '/connect', '/q/:slug', '/verify/:receiptId', '/edit/:id'], sendSpa);

// Express 5 catch-all fallback for non-API routes
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API route not found.' });
  }
  sendSpa(req, res);
});

// Express global error guard (never crash under malformed requests or traffic spikes)
app.use((err, _req, res, _next) => {
  console.error('Unhandled HTTP error:', err?.message || err);
  if (res.headersSent) return;
  res.status(err?.status || 500).json({ error: 'Unexpected server error. Please try again.' });
});

const PORT = Number(process.env.PORT || 3000);
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`\nPolicyPass running on http://localhost:${PORT}`);
  console.log(`MCP Streamable HTTP endpoint: http://localhost:${PORT}/mcp`);
  console.log(`AI inside app: NONE (0 API keys required)\n`);
});

// High-concurrency HTTP tuning (handles 100+ simultaneous quiz opens & submits cleanly)
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.maxConnections = 2000;

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception (kept alive):', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection (kept alive):', reason);
});

const shutdown = () => {
  try { flushStoreNow(); } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
