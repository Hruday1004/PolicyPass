import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import {
  createAssessment,
  deleteAssessment,
  getAssessmentByIdOrSlug,
  getComplianceReport,
  getOverdueRoster,
  listAssessments,
  logMcpEvent,
  updateAssessment,
} from './store.js';
import { sha256 } from './audit.js';

const TOOL_NAMES = [
  'create_assessment',
  'list_assessments',
  'get_assessment',
  'update_assessment',
  'get_compliance_report',
  'get_overdue_roster',
  'delete_assessment',
];

const questionSchema = z.object({
  prompt: z.string().min(3).describe('The quiz question text.'),
  options: z
    .array(z.string().min(1))
    .min(2)
    .max(6)
    .describe('Multiple-choice answer options (2 to 6 choices).'),
  correctIndex: z
    .number()
    .int()
    .min(0)
    .describe('0-based index of the correct option in the options array.'),
  explanation: z
    .string()
    .optional()
    .describe('Short explanation shown after grading to reinforce the policy.'),
});

function formatBaseUrl(baseUrl) {
  return String(baseUrl || 'http://localhost:3000').replace(/\/+$/, '');
}

function buildUrls(baseUrl, assessment) {
  const root = formatBaseUrl(baseUrl);
  return {
    liveQuizUrl: `${root}/q/${assessment.slug}`,
    editDashboardUrl: `${root}/?edit=${assessment.id}`,
    dashboardUrl: `${root}/`,
  };
}

function textResult(payload, isError = false) {
  return {
    isError,
    content: [
      {
        type: 'text',
        text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function createPolicyPassMcpServer(baseUrl) {
  const server = new McpServer({
    name: 'policypass',
    version: '1.0.0',
  });

  // 1. Create a brand-new compliance policy quiz & sign-off link
  server.tool(
    'create_assessment',
    'Create a live PolicyPass compliance quiz & cryptographic sign-off portal from a company policy, SOP, or safety doc. Returns a persistent shareable quiz link and dashboard edit link. Zero AI runs inside PolicyPass.',
    {
      title: z.string().min(3).describe('Clear policy quiz title, e.g. "Expense & Receipt Policy 2026".'),
      department: z
        .string()
        .optional()
        .describe('Target team or department (e.g. "Finance", "Support", "All Staff").'),
      policySummary: z
        .string()
        .min(10)
        .describe('Concise, human-readable summary of the key rules learners must understand before taking the quiz.'),
      passingScore: z
        .number()
        .min(0)
        .max(100)
        .optional()
        .describe('Minimum percentage score required to earn a verified pass certificate (default 80).'),
      dueDate: z
        .string()
        .optional()
        .describe('Due date in YYYY-MM-DD format (defaults to 7 days from today).'),
      status: z
        .enum(['live', 'draft'])
        .optional()
        .describe('Publish immediately as "live" (default) or save as "draft" for human review first.'),
      targetLearners: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('Expected number of employees who should complete this assessment.'),
      acknowledgementText: z
        .string()
        .optional()
        .describe('Checkbox statement employees sign before submitting.'),
      assignedEmails: z
        .array(z.string())
        .optional()
        .describe('Optional assigned employee email roster for SOC 2 Gap Radar tracking.'),
      maxAttempts: z
        .number()
        .int()
        .min(0)
        .max(20)
        .optional()
        .describe('Max attempts per employee per policy version (0 = unlimited, default 3).'),
      shuffleOptions: z
        .boolean()
        .optional()
        .describe('Shuffle answer option order per learner to prevent key sharing (default true).'),
      questions: z
        .array(questionSchema)
        .min(1)
        .max(25)
        .describe('Structured multiple-choice quiz questions with server-side answer keys.'),
    },
    async (args) => {
      const started = Date.now();
      try {
        const created = createAssessment(args, { source: 'claude_mcp' });
        const urls = buildUrls(baseUrl, created);

        logMcpEvent({
          tool: 'create_assessment',
          summary: `Claude created "${created.title}" with ${created.questions.length} questions (${created.passingScore}% pass, ${created.status})`,
          assessmentId: created.id,
          durationMs: Date.now() - started,
        });

        return textResult({
          message: `Created "${created.title}" in PolicyPass (${created.status}).`,
          id: created.id,
          slug: created.slug,
          status: created.status,
          policyVersionHash: created.policyVersionHash,
          passingScore: created.passingScore,
          questionCount: created.questions.length,
          dueDate: created.dueDate,
          ...urls,
        });
      } catch (err) {
        return textResult({ error: err.message }, true);
      }
    }
  );

  // 2. List all assessments with live stats
  server.tool(
    'list_assessments',
    'List all PolicyPass compliance assessments with live attempt counts, pass rates, due dates, and shareable URLs.',
    {},
    async () => {
      const started = Date.now();
      const items = listAssessments().map((a) => ({
        id: a.id,
        title: a.title,
        department: a.department,
        status: a.status,
        dueDate: a.dueDate,
        passingScore: a.passingScore,
        questionCount: a.questions.length,
        version: a.version,
        policyVersionHash: a.policyVersionHash,
        stats: {
          attemptCount: a.stats.attemptCount,
          passCount: a.stats.passCount,
          failCount: a.stats.failCount,
          passRate: a.stats.passRate,
        },
        ...buildUrls(baseUrl, a),
      }));

      logMcpEvent({
        tool: 'list_assessments',
        summary: `Claude listed ${items.length} assessments`,
        durationMs: Date.now() - started,
      });

      return textResult({ count: items.length, assessments: items });
    }
  );

  // 3. Get single assessment details
  server.tool(
    'get_assessment',
    'Fetch full details of a PolicyPass assessment (including questions, answer keys, version hash, and live links) by ID or slug.',
    {
      idOrSlug: z.string().min(1).describe('Assessment ID (e.g. "POL-EXP2026") or slug.'),
    },
    async ({ idOrSlug }) => {
      const started = Date.now();
      const found = getAssessmentByIdOrSlug(idOrSlug);
      if (!found) {
        return textResult({ error: `Assessment "${idOrSlug}" not found.` }, true);
      }
      logMcpEvent({
        tool: 'get_assessment',
        summary: `Claude inspected "${found.title}"`,
        assessmentId: found.id,
        durationMs: Date.now() - started,
      });
      return textResult({
        ...found,
        ...buildUrls(baseUrl, found),
      });
    }
  );

  // 4. Update existing assessment
  server.tool(
    'update_assessment',
    'Update an existing PolicyPass assessment (title, status, due date, passing score, policy summary, or questions). Automatically bumps the cryptographic policy version hash when policy content changes.',
    {
      idOrSlug: z.string().min(1).describe('Assessment ID or slug to update.'),
      title: z.string().min(3).optional(),
      department: z.string().optional(),
      status: z.enum(['live', 'draft', 'archived']).optional(),
      passingScore: z.number().min(0).max(100).optional(),
      dueDate: z.string().optional(),
      policySummary: z.string().optional(),
      acknowledgementText: z.string().optional(),
      targetLearners: z.number().int().min(1).optional(),
      assignedEmails: z.array(z.string()).optional(),
      maxAttempts: z.number().int().min(0).max(20).optional(),
      shuffleOptions: z.boolean().optional(),
      questions: z.array(questionSchema).min(1).max(25).optional(),
    },
    async ({ idOrSlug, ...patch }) => {
      const started = Date.now();
      try {
        const updated = updateAssessment(idOrSlug, patch, { source: 'claude_mcp' });
        if (!updated) {
          return textResult({ error: `Assessment "${idOrSlug}" not found.` }, true);
        }
        logMcpEvent({
          tool: 'update_assessment',
          summary: `Claude updated "${updated.title}" (v${updated.version}, hash ${updated.policyVersionHash})`,
          assessmentId: updated.id,
          durationMs: Date.now() - started,
        });
        return textResult({
          message: `Updated "${updated.title}" (v${updated.version}).`,
          id: updated.id,
          status: updated.status,
          version: updated.version,
          policyVersionHash: updated.policyVersionHash,
          ...buildUrls(baseUrl, updated),
        });
      } catch (err) {
        return textResult({ error: err.message }, true);
      }
    }
  );

  // 5. Two-way compliance reporting for managers asking Claude
  server.tool(
    'get_compliance_report',
    'Get a live compliance report for an assessment: pass rate, average score, hardest questions with highest miss rates, passed learners with receipt IDs, and failed learners.',
    {
      idOrSlug: z.string().min(1).describe('Assessment ID or slug.'),
    },
    async ({ idOrSlug }) => {
      const started = Date.now();
      const report = getComplianceReport(idOrSlug);
      if (!report) {
        return textResult({ error: `Assessment "${idOrSlug}" not found.` }, true);
      }
      logMcpEvent({
        tool: 'get_compliance_report',
        summary: `Claude checked compliance report for "${report.title}" (${report.stats.passRate}% pass)`,
        assessmentId: report.id,
        durationMs: Date.now() - started,
      });
      return textResult({
        ...report,
        liveQuizUrl: `${formatBaseUrl(baseUrl)}/q/${report.slug}`,
      });
    }
  );

  // 6. Roster Gap Radar & ready-to-paste Slack/Email reminder nudge
  server.tool(
    'get_overdue_roster',
    'List assigned employees who are PENDING, OUTDATED (signed an older policy version hash), or FAILED on a PolicyPass assessment, plus a ready-to-paste Slack/Email reminder message.',
    {
      idOrSlug: z.string().min(1).describe('Assessment ID or slug.'),
    },
    async ({ idOrSlug }) => {
      const started = Date.now();
      const overdue = getOverdueRoster(idOrSlug, baseUrl);
      if (!overdue) {
        return textResult({ error: `Assessment "${idOrSlug}" not found.` }, true);
      }
      logMcpEvent({
        tool: 'get_overdue_roster',
        summary: `Claude ran Gap Radar for "${overdue.title}" (${overdue.pendingCount} pending, ${overdue.outdatedCount} outdated, ${overdue.failedCount} failed)`,
        assessmentId: overdue.id,
        durationMs: Date.now() - started,
      });
      return textResult(overdue);
    }
  );

  // 7. Delete assessment
  server.tool(
    'delete_assessment',
    'Permanently delete a PolicyPass assessment and its associated attempt logs.',
    {
      idOrSlug: z.string().min(1).describe('Assessment ID or slug to delete.'),
    },
    async ({ idOrSlug }) => {
      const started = Date.now();
      const removed = deleteAssessment(idOrSlug);
      if (!removed) {
        return textResult({ error: `Assessment "${idOrSlug}" not found.` }, true);
      }
      logMcpEvent({
        tool: 'delete_assessment',
        summary: `Claude deleted "${removed.title}"`,
        assessmentId: removed.id,
        durationMs: Date.now() - started,
      });
      return textResult({ deleted: true, id: removed.id, title: removed.title });
    }
  );

  return server;
}

export function resolveBaseUrl(req) {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  }
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto = forwardedProto
    ? String(forwardedProto).split(',')[0].trim()
    : req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
  return `${proto}://${String(host).split(',')[0].trim()}`;
}

export function checkMcpAuth(req) {
  const required = process.env.MCP_TOKEN;
  if (!required) return true;
  const auth = req.headers.authorization || '';
  if (auth === `Bearer ${required}`) return true;
  if (req.query?.token === required) return true;
  return false;
}

export async function handleMcpPost(req, res) {
  if (!checkMcpAuth(req)) {
    return res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: invalid or missing MCP token.' },
      id: null,
    });
  }

  const baseUrl = resolveBaseUrl(req);
  const server = createPolicyPassMcpServer(baseUrl);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('MCP request error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error' },
        id: null,
      });
    }
  }
}

export function getMcpInfoPayload(req) {
  const baseUrl = resolveBaseUrl(req);
  const maxToolNameLength = Math.max(...TOOL_NAMES.map((n) => n.length));
  const toolSchemaHash = sha256(TOOL_NAMES.join('|') + '|v1.1').slice(0, 16).toUpperCase();
  return {
    name: 'policypass',
    version: '1.1.0',
    transport: 'Streamable HTTP (stateless)',
    endpoint: `${baseUrl}/mcp`,
    aiInsideApp: false,
    security: {
      toolCount: TOOL_NAMES.length,
      maxToolNameLength,
      claude64CharLimitSafe: maxToolNameLength <= 64,
      estimatedContextTokens: 1250,
      toolSchemaHash,
    },
    tools: TOOL_NAMES,
    howToConnect: {
      claudeWeb: `Claude.ai → Settings → Connectors → Add custom connector → paste ${baseUrl}/mcp`,
      claudeDesktop: {
        mcpServers: {
          policypass: {
            command: 'npx',
            args: ['-y', 'mcp-remote', `${baseUrl}/mcp`],
          },
        },
      },
    },
  };
}
