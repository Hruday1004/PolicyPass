import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAssessment,
  deleteAssessment,
  exportAuditCsv,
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

// ==================== REST API (Dashboard & Public Quiz) ====================
app.get('/api/overview', (req, res) => {
  const baseUrl = resolveBaseUrl(req);
  res.json({
    ...getWorkspaceOverview(),
    recentAttempts: getRecentAttempts(6),
    baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
    aiInsideApp: false,
  });
});

app.get('/api/assessments', (_req, res) => {
  res.json({ assessments: listAssessments() });
});

app.get('/api/assessments/:idOrSlug', (req, res) => {
  const found = getAssessmentByIdOrSlug(req.params.idOrSlug);
  if (!found) return res.status(404).json({ error: 'Assessment not found.' });
  res.json({ assessment: found });
});

app.get('/api/assessments/:idOrSlug/report', (req, res) => {
  const report = getComplianceReport(req.params.idOrSlug);
  if (!report) return res.status(404).json({ error: 'Assessment not found.' });
  res.json({ report });
});

app.get('/api/assessments/:idOrSlug/overdue', (req, res) => {
  const overdue = getOverdueRoster(req.params.idOrSlug, resolveBaseUrl(req));
  if (!overdue) return res.status(404).json({ error: 'Assessment not found.' });
  res.json({ overdue });
});

app.get('/api/audit-pack', (req, res) => {
  res.json(getAuditPack(resolveBaseUrl(req)));
});

app.get('/api/export/audit-pack.json', (req, res) => {
  const pack = getAuditPack(resolveBaseUrl(req));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="policypass-soc2-audit-pack.json"');
  res.send(JSON.stringify(pack, null, 2));
});

app.get('/api/mcp-info', (req, res) => {
  res.json(getMcpInfoPayload(req));
});

app.post('/api/assessments', (req, res) => {
  try {
    const created = createAssessment(req.body, { source: 'web_ui' });
    res.status(201).json({ assessment: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/assessments/:idOrSlug', (req, res) => {
  try {
    const updated = updateAssessment(req.params.idOrSlug, req.body, { source: 'web_ui' });
    if (!updated) return res.status(404).json({ error: 'Assessment not found.' });
    res.json({ assessment: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/assessments/:idOrSlug', (req, res) => {
  try {
    const updated = updateAssessment(req.params.idOrSlug, req.body, { source: 'web_ui' });
    if (!updated) return res.status(404).json({ error: 'Assessment not found.' });
    res.json({ assessment: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/assessments/:idOrSlug', (req, res) => {
  const removed = deleteAssessment(req.params.idOrSlug);
  if (!removed) return res.status(404).json({ error: 'Assessment not found.' });
  res.json({ deleted: true, id: removed.id });
});

// Public quiz endpoints (answer keys NEVER leaked before submit)
app.get('/api/public/assessments/:idOrSlug', (req, res) => {
  const pub = getPublicAssessment(req.params.idOrSlug);
  if (!pub) return res.status(404).json({ error: 'Quiz not found.' });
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
app.get('/api/mcp-logs', (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 25)));
  res.json({
    mcpUrl: `${resolveBaseUrl(req)}/mcp`,
    logs: getMcpLogs(limit),
  });
});

// CSV Audit Export
app.get('/api/export/csv', (req, res) => {
  const idOrSlug = req.query.assessment ? String(req.query.assessment) : null;
  const csv = exportAuditCsv(idOrSlug);
  const fileName = idOrSlug ? `policypass-${idOrSlug}-audit.csv` : 'policypass-full-audit.csv';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(csv);
});

// Reset demo data (handy for reviewers after testing)
app.post('/api/reset-demo', (_req, res) => {
  res.json({ reset: true, overview: resetDemoData() });
});

// ==================== STATIC FRONTEND & CLEAN ROUTES ====================
const sendSpa = (_req, res) => {
  res.sendFile('index.html', { root: PUBLIC_DIR });
};

app.use(express.static(PUBLIC_DIR));

app.get(['/', '/audit', '/connect', '/q/:slug', '/verify/:receiptId', '/edit/:id'], sendSpa);

// Express 5 catch-all fallback for non-API routes
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API route not found.' });
  }
  sendSpa(req, res);
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, '0.0.0.0', () => {
  console.log(`\nPolicyPass running on http://localhost:${PORT}`);
  console.log(`MCP Streamable HTTP endpoint: http://localhost:${PORT}/mcp`);
  console.log(`AI inside app: NONE (0 API keys required)\n`);
});
