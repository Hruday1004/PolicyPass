import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  buildReminderMessage,
  computePolicyVersionHash,
  computeReceiptHash,
  computeRosterCompliance,
  csvCell,
  generateId,
  gradeAttempt,
  MARKET_PAIN_POINTS,
  normalizeRoster,
  slugify,
} from './audit.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

let state = null;
let flushTimer = null;
let isFlushing = false;
let needsFlush = false;
let writeSeq = 0;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyUserPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const candidate = crypto.scryptSync(String(password || ''), salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

function defaultFounderUser() {
  const email = (process.env.DEMO_EMAIL || 'founder@policypass.app').toLowerCase();
  const password = process.env.DEMO_PASSWORD || 'demo1234';
  return {
    id: 'USR-FOUNDER',
    email,
    name: 'Founder Admin',
    org: 'Acme FinTech',
    role: 'Owner · Workspace Admin',
    passwordHash: hashPassword(password),
    createdAt: nowIso(),
  };
}

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function nowIso() {
  return new Date().toISOString();
}

function daysFromNow(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function normalizeQuestions(questions = []) {
  return questions.map((q, idx) => {
    const options = Array.isArray(q.options)
      ? q.options.map((o) => String(o).trim()).filter(Boolean)
      : [];
    const safeOptions = options.length >= 2 ? options : ['Option A', 'Option B'];
    let correctIndex = Number(q.correctIndex ?? 0);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= safeOptions.length) {
      correctIndex = 0;
    }
    return {
      id: q.id ? String(q.id) : `Q-${idx + 1}-${generateId('K', 2).slice(2)}`,
      prompt: String(q.prompt || `Question ${idx + 1}`).trim(),
      options: safeOptions,
      correctIndex,
      explanation: String(q.explanation || '').trim(),
    };
  });
}

function buildSeedState() {
  const createdAt = new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString();

  const a1 = {
    id: 'POL-EXP2026',
    slug: 'corporate-card-expense-policy',
    title: 'Corporate Card & Expense Policy (2026)',
    department: 'Finance & Ops',
    status: 'live',
    passingScore: 80,
    dueDate: daysFromNow(5),
    policySummary:
      'All corporate card expenses over $25 require an itemized receipt uploaded within 48 hours. New SaaS subscriptions above $100/month need Finance pre-approval. Client dinners are capped at $75 per attendee, and accidental personal charges must be reported within 24 hours with self-reimbursement.',
    acknowledgementText:
      'I have read the 2026 Corporate Card & Expense Policy and agree to follow receipt, pre-approval, and reimbursement deadlines.',
    targetLearners: 8,
    assignedEmails: [
      'ananya@acmefin.co',
      'marcus@acmefin.co',
      'priya@acmefin.co',
      'david@acmefin.co',
      'sofia@acmefin.co',
      'liam@acmefin.co',
      'nina@acmefin.co',
      'karan@acmefin.co',
    ],
    maxAttempts: 3,
    shuffleOptions: true,
    createdBy: 'claude_mcp',
    updatedBy: 'web_ui',
    createdAt,
    updatedAt: new Date(Date.now() - 1000 * 60 * 60 * 6).toISOString(),
    version: 2,
    questions: normalizeQuestions([
      {
        id: 'Q-EXP-1',
        prompt: 'Above what amount is an itemized receipt mandatory on corporate card spend?',
        options: ['$10', '$25', '$50', '$100'],
        correctIndex: 1,
        explanation: 'Every charge above $25 must have an itemized receipt uploaded within 48 hours.',
      },
      {
        id: 'Q-EXP-2',
        prompt: 'When does a new SaaS subscription require Finance pre-approval?',
        options: [
          'Only above $1,000/month',
          'Never, if it uses a virtual card',
          'Above $100/month',
          'Only for annual contracts',
        ],
        correctIndex: 2,
        explanation: 'Any new recurring SaaS tool above $100/month requires pre-approval before signup.',
      },
      {
        id: 'Q-EXP-3',
        prompt: 'What is the maximum meal cap for client dinners?',
        options: ['$40 per attendee', '$60 per attendee', '$75 per attendee', 'No cap with manager note'],
        correctIndex: 2,
        explanation: 'Client entertainment dinners are capped at $75 per attendee including tip.',
      },
      {
        id: 'Q-EXP-4',
        prompt: 'What should you do if you accidentally swipe your corporate card for a personal coffee?',
        options: [
          'Ignore it if under $15',
          'Report it within 24 hours and self-reimburse',
          'Wait until quarter close to disclose',
          'Split it into two team expense lines',
        ],
        correctIndex: 1,
        explanation: 'Accidental personal charges must be flagged to Finance within 24 hours for clean audit books.',
      },
      {
        id: 'Q-EXP-5',
        prompt: 'Within how many hours must required receipts be uploaded?',
        options: ['12 hours', '48 hours', '7 days', 'End of month'],
        correctIndex: 1,
        explanation: 'Uploading within 48 hours keeps monthly reconciliation fast and prevents card freezes.',
      },
    ]),
  };
  a1.policyVersionHash = computePolicyVersionHash(a1);
  a1.versionHistory = [
    { version: 1, hash: 'V1A9C4E2B8F01D77', updatedAt: createdAt, updatedBy: 'claude_mcp' },
    { version: 2, hash: a1.policyVersionHash, updatedAt: a1.updatedAt, updatedBy: 'web_ui' },
  ];

  const a2 = {
    id: 'POL-REFUND4',
    slug: 'customer-refund-escalation-sop',
    title: 'Customer Refund & Escalation SOP',
    department: 'Customer Support',
    status: 'live',
    passingScore: 75,
    dueDate: daysFromNow(3),
    policySummary:
      'Support agents can instantly approve self-serve refunds up to $150 within 14 days of billing. Refunds between $150 and $500 require a Support Lead sign-off in Slack. Duplicate charges are always refunded immediately regardless of age, and chargeback threats must be escalated within 2 hours.',
    acknowledgementText:
      'I confirm I understand the refund approval tiers and chargeback escalation SLA.',
    targetLearners: 6,
    assignedEmails: [
      'maya@acmefin.co',
      'noah@acmefin.co',
      'elena@acmefin.co',
      'arjun@acmefin.co',
      'tara@acmefin.co',
      'vikram@acmefin.co',
    ],
    maxAttempts: 3,
    shuffleOptions: true,
    createdBy: 'claude_mcp',
    updatedBy: 'claude_mcp',
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
    version: 1,
    questions: normalizeQuestions([
      {
        id: 'Q-REF-1',
        prompt: 'What is the maximum refund a Tier-1 Support agent can approve solo (within 14 days)?',
        options: ['$50', '$150', '$300', '$500'],
        correctIndex: 1,
        explanation: 'Tier-1 agents can independently approve refunds up to $150 inside the 14-day window.',
      },
      {
        id: 'Q-REF-2',
        prompt: 'Who must sign off on a $320 refund request?',
        options: ['CEO', 'Support Lead', 'Customer directly', 'No sign-off needed'],
        correctIndex: 1,
        explanation: 'Amounts from $150 to $500 require Support Lead sign-off before issuance.',
      },
      {
        id: 'Q-REF-3',
        prompt: 'How should a verified duplicate charge from 45 days ago be handled?',
        options: [
          'Deny it because it passed 14 days',
          'Issue credit only',
          'Refund immediately regardless of age',
          'Ask the customer to wait 30 days',
        ],
        correctIndex: 2,
        explanation: 'Duplicate billing errors are always refunded right away regardless of billing age.',
      },
      {
        id: 'Q-REF-4',
        prompt: 'What is the SLA to escalate a customer threatening a bank chargeback?',
        options: ['2 hours', '24 hours', '3 business days', 'End of week'],
        correctIndex: 0,
        explanation: 'Rapid 2-hour escalation prevents costly card-network dispute fees.',
      },
    ]),
  };
  a2.policyVersionHash = computePolicyVersionHash(a2);
  a2.versionHistory = [
    { version: 1, hash: a2.policyVersionHash, updatedAt: a2.createdAt, updatedBy: 'claude_mcp' },
  ];

  const a3 = {
    id: 'POL-SOC2SEC',
    slug: 'soc2-phishing-access-brief',
    title: 'SOC 2 Phishing & Access Security Brief',
    department: 'All Staff',
    status: 'draft',
    passingScore: 100,
    dueDate: daysFromNow(10),
    policySummary:
      'Hardware or app-based MFA is mandatory on all work accounts. Never approve unexpected push notifications (MFA fatigue attacks). Suspicious invoice or password-reset links must be reported via #security-alerts within 15 minutes.',
    acknowledgementText:
      'I agree to maintain MFA, lock my device when unattended, and report suspected phishing immediately.',
    targetLearners: 5,
    assignedEmails: [
      'rohan@acmefin.co',
      'chloe@acmefin.co',
      'meera@acmefin.co',
      'dev@acmefin.co',
      'alex@acmefin.co',
    ],
    maxAttempts: 2,
    shuffleOptions: true,
    createdBy: 'claude_mcp',
    updatedBy: 'claude_mcp',
    createdAt: new Date(Date.now() - 1000 * 60 * 60 * 10).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 60 * 10).toISOString(),
    version: 1,
    questions: normalizeQuestions([
      {
        id: 'Q-SEC-1',
        prompt: 'You receive 4 unexpected MFA push prompts at 9 PM. What do you do?',
        options: [
          'Approve one so it stops buzzing',
          'Deny all, reset password, and alert #security-alerts',
          'Ignore them until Monday',
          'Forward the screenshot to a coworker on WhatsApp',
        ],
        correctIndex: 1,
        explanation: 'Repeated unsolicited MFA prompts signal an active credential compromise attempt.',
      },
      {
        id: 'Q-SEC-2',
        prompt: 'How quickly must suspicious phishing emails be reported?',
        options: ['15 minutes', 'End of day', '48 hours', 'Only if you clicked the link'],
        correctIndex: 0,
        explanation: 'Fast reporting within 15 minutes lets Security block the sender for everyone else.',
      },
      {
        id: 'Q-SEC-3',
        prompt: 'An email from the "CEO" urgently asks you to buy $500 in gift cards. Correct move?',
        options: [
          'Buy them immediately to help',
          'Reply asking for the card brand',
          'Verify out-of-band on Slack/phone and report the email',
          'Use your personal card and expense it later',
        ],
        correctIndex: 2,
        explanation: 'Gift card urgency emails are classic executive-impersonation phishing.',
      },
    ]),
  };
  a3.policyVersionHash = computePolicyVersionHash(a3);
  a3.versionHistory = [
    { version: 1, hash: a3.policyVersionHash, updatedAt: a3.createdAt, updatedBy: 'claude_mcp' },
  ];

  const seedAttempts = [];
  const makeSeedAttempt = (
    assessment,
    name,
    email,
    department,
    answers,
    hoursAgo,
    receiptSuffix,
    opts = {}
  ) => {
    const issuedAt = new Date(Date.now() - 1000 * 60 * 60 * hoursAgo).toISOString();
    const graded = gradeAttempt(assessment, answers);
    const receiptId = `RCPT-${receiptSuffix}`;
    const signedPolicyHash = opts.overrideHash || assessment.policyVersionHash;
    const durationSec = opts.durationSec ?? 58;
    const speedRunFlag = durationSec > 0 && durationSec < 12;
    const receiptHash = computeReceiptHash({
      receiptId,
      assessmentId: assessment.id,
      policyVersionHash: signedPolicyHash,
      employeeName: name,
      employeeEmail: email,
      scorePercent: graded.scorePercent,
      passed: graded.passed,
      issuedAt,
    });
    seedAttempts.push({
      receiptId,
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      policyVersionHash: signedPolicyHash,
      employeeName: name,
      employeeEmail: email,
      department,
      acknowledged: true,
      durationSec,
      speedRunFlag,
      issuedAt,
      receiptHash,
      ...graded,
    });
  };

  // Expense policy attempts (4 current passed, 1 outdated v1 pass!, 1 failed, 2 pending on roster)
  makeSeedAttempt(a1, 'Ananya Rao', 'ananya@acmefin.co', 'Finance', [1, 2, 2, 1, 1], 22, '9A1B2C', { durationSec: 74 });
  makeSeedAttempt(a1, 'Marcus Chen', 'marcus@acmefin.co', 'Engineering', [1, 2, 2, 1, 1], 18, '4D5E6F', { durationSec: 63 });
  makeSeedAttempt(a1, 'Priya Nair', 'priya@acmefin.co', 'Sales', [1, 2, 0, 1, 1], 14, '7G8H9J', { durationSec: 9, overrideHash: 'V1A9C4E2B8F01D77' });
  makeSeedAttempt(a1, 'David Kim', 'david@acmefin.co', 'Sales', [2, 1, 0, 1, 2], 11, '2K3L4M', { durationSec: 41 });
  makeSeedAttempt(a1, 'Sofia Martinez', 'sofia@acmefin.co', 'Ops', [1, 2, 2, 1, 1], 7, '5N6P7Q', { durationSec: 82 });
  makeSeedAttempt(a1, 'Liam O’Connor', 'liam@acmefin.co', 'Product', [1, 2, 2, 1, 1], 3, '8R9S1T', { durationSec: 55 });

  // Refund policy attempts (3 passed, 1 failed, 2 pending)
  makeSeedAttempt(a2, 'Maya Patel', 'maya@acmefin.co', 'Support', [1, 1, 2, 0], 16, '3U4V5W', { durationSec: 61 });
  makeSeedAttempt(a2, 'Noah Brooks', 'noah@acmefin.co', 'Support', [1, 1, 2, 0], 12, '6X7Y8Z', { durationSec: 49 });
  makeSeedAttempt(a2, 'Elena Novak', 'elena@acmefin.co', 'Support', [0, 2, 2, 1], 9, '1A9B8C', { durationSec: 36 });
  makeSeedAttempt(a2, 'Arjun Mehta', 'arjun@acmefin.co', 'Support', [1, 1, 2, 0], 4, '4D2E7F', { durationSec: 67 });

  // Security brief attempts (2 passed, 3 pending)
  makeSeedAttempt(a3, 'Rohan Verma', 'rohan@acmefin.co', 'Engineering', [1, 0, 2], 5, '9K1L3M', { durationSec: 52 });
  makeSeedAttempt(a3, 'Chloe Tan', 'chloe@acmefin.co', 'Ops', [1, 0, 2], 2, '7P4Q2R', { durationSec: 44 });

  const mcpLogs = [
    {
      id: generateId('MCP', 3),
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
      tool: 'create_assessment',
      summary: 'Claude created "Corporate Card & Expense Policy (2026)" with 5 questions (80% pass)',
      assessmentId: a1.id,
      durationMs: 14,
    },
    {
      id: generateId('MCP', 3),
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
      tool: 'create_assessment',
      summary: 'Claude created "Customer Refund & Escalation SOP" with 4 questions (75% pass)',
      assessmentId: a2.id,
      durationMs: 11,
    },
    {
      id: generateId('MCP', 3),
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 10).toISOString(),
      tool: 'create_assessment',
      summary: 'Claude created "SOC 2 Phishing & Access Security Brief" (draft, 100% pass)',
      assessmentId: a3.id,
      durationMs: 9,
    },
    {
      id: generateId('MCP', 3),
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 3).toISOString(),
      tool: 'get_compliance_report',
      summary: 'Claude checked pass rates for "Corporate Card & Expense Policy (2026)" (83% pass)',
      assessmentId: a1.id,
      durationMs: 6,
    },
  ];

  return {
    org: {
      name: 'Acme FinTech',
      plan: 'Starter ($29/mo)',
      aiKeysConfigured: 0,
    },
    users: [defaultFounderUser()],
    assessments: [a1, a2, a3],
    attempts: seedAttempts,
    mcpLogs,
  };
}

export function initStore() {
  ensureDir();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      state = JSON.parse(raw);
      if (!Array.isArray(state.users) || state.users.length === 0) {
        state.users = [defaultFounderUser()];
        persistSync();
      }
      return state;
    } catch (err) {
      console.error('Failed to read store.json, reseeding:', err.message);
    }
  }
  state = buildSeedState();
  persistSync();
  return state;
}

function getState() {
  if (!state) initStore();
  return state;
}

function persistSync() {
  ensureDir();
  writeSeq += 1;
  const tmp = `${STORE_PATH}.${process.pid}.${writeSeq}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
  fs.renameSync(tmp, STORE_PATH);
}

/**
 * High-concurrency safe serialized atomic persistence queue.
 * 100+ simultaneous writes coalesce cleanly in memory (event loop atomic!)
 * and flush to disk one-at-a-time with Windows EPERM/EBUSY retry.
 */
async function flushToDisk() {
  if (isFlushing) {
    needsFlush = true;
    return;
  }
  isFlushing = true;
  needsFlush = false;
  try {
    ensureDir();
    const snapshot = JSON.stringify(state);
    writeSeq += 1;
    const tmp = `${STORE_PATH}.${process.pid}.${writeSeq}.tmp`;
    await fs.promises.writeFile(tmp, snapshot, 'utf8');
    let renamed = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await fs.promises.rename(tmp, STORE_PATH);
        renamed = true;
        break;
      } catch (err) {
        if ((err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < 4) {
          await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    if (!renamed) {
      await fs.promises.unlink(tmp).catch(() => {});
    }
  } catch (err) {
    console.error('Background store flush error:', err.message);
  } finally {
    isFlushing = false;
    if (needsFlush) {
      setImmediate(flushToDisk);
    }
  }
}

function persist() {
  needsFlush = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushToDisk();
  }, 40);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

export function flushStoreNow() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (state) persistSync();
}

// ==================== USER ACCOUNTS (Persistent Sign-Up & Sign-In) ====================
function sanitizeUser(u) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    org: u.org,
    role: u.role,
    createdAt: u.createdAt,
  };
}

export function findUserByEmail(email) {
  const s = getState();
  const key = String(email || '').trim().toLowerCase();
  return (s.users || []).find((u) => u.email.toLowerCase() === key) || null;
}

export function createUser({ name, email, password, org }) {
  const s = getState();
  if (!Array.isArray(s.users)) s.users = [defaultFounderUser()];

  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanName = String(name || '').trim();
  const cleanOrg = String(org || '').trim() || 'My Workspace';
  const cleanPassword = String(password || '');

  if (cleanName.length < 2) throw new Error('Please enter your full name (at least 2 characters).');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('Please enter a valid work email address.');
  }
  if (cleanPassword.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  if (findUserByEmail(cleanEmail)) {
    throw new Error('An account with this email already exists. Please sign in instead.');
  }

  const user = {
    id: generateId('USR', 4),
    email: cleanEmail,
    name: cleanName,
    org: cleanOrg,
    role: 'Member · Admin',
    passwordHash: hashPassword(cleanPassword),
    createdAt: nowIso(),
  };

  s.users.push(user);
  persist();
  return sanitizeUser(user);
}

export function authenticateUser(email, password) {
  const found = findUserByEmail(email);
  if (!found) return null;
  if (!verifyUserPassword(password, found.passwordHash)) return null;
  return sanitizeUser(found);
}

function computeStats(assessment, attempts) {
  const relevant = attempts.filter((a) => a.assessmentId === assessment.id);
  const passAttempts = relevant.filter((a) => a.passed);
  const failAttempts = relevant.filter((a) => !a.passed);
  const uniquePassedEmails = new Set(
    passAttempts.map((a) => String(a.employeeEmail || a.employeeName).toLowerCase())
  );

  // Per-question accuracy breakdown
  const questionStats = (assessment.questions || []).map((q, idx) => {
    let seen = 0;
    let missed = 0;
    for (const att of relevant) {
      const item = (att.breakdown || []).find((b) => b.questionId === q.id) || (att.breakdown || [])[idx];
      if (!item) continue;
      seen += 1;
      if (!item.isCorrect) missed += 1;
    }
    return {
      questionId: q.id,
      prompt: q.prompt,
      seen,
      missed,
      missRate: seen === 0 ? 0 : Math.round((missed / seen) * 100),
    };
  });

  const avgScore =
    relevant.length === 0
      ? 0
      : Math.round(relevant.reduce((acc, item) => acc + Number(item.scorePercent || 0), 0) / relevant.length);

  const sortedRecent = [...relevant].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  const roster = computeRosterCompliance(assessment, relevant);
  const speedRunCount = relevant.filter((a) => a.speedRunFlag).length;

  return {
    attemptCount: relevant.length,
    passCount: passAttempts.length,
    failCount: failAttempts.length,
    uniquePassedCount: uniquePassedEmails.size,
    passRate: relevant.length === 0 ? 0 : Math.round((passAttempts.length / relevant.length) * 100),
    avgScore,
    speedRunCount,
    roster,
    latestAttemptAt: sortedRecent[0]?.issuedAt || null,
    questionStats,
  };
}

export function getWorkspaceOverview() {
  const s = getState();
  const totalAttempts = s.attempts.length;
  const totalPassed = s.attempts.filter((a) => a.passed).length;
  let totalRoster = 0;
  let totalCertifiedCurrent = 0;
  let totalOutdated = 0;
  let totalPending = 0;

  for (const a of s.assessments) {
    const r = computeRosterCompliance(a, s.attempts);
    totalRoster += r.rosterCount;
    totalCertifiedCurrent += r.certifiedCount;
    totalOutdated += r.outdatedCount;
    totalPending += r.pendingCount;
  }

  return {
    org: s.org,
    assessmentCount: s.assessments.length,
    liveCount: s.assessments.filter((a) => a.status === 'live').length,
    draftCount: s.assessments.filter((a) => a.status === 'draft').length,
    totalAttempts,
    totalPassed,
    overallPassRate: totalAttempts === 0 ? 0 : Math.round((totalPassed / totalAttempts) * 100),
    totalRoster,
    totalCertifiedCurrent,
    totalOutdated,
    totalPending,
    speedRunFlags: s.attempts.filter((a) => a.speedRunFlag).length,
    rosterCoverageRate:
      totalRoster === 0 ? 0 : Math.round((totalCertifiedCurrent / totalRoster) * 100),
    mcpCallCount: s.mcpLogs.length,
  };
}

export function listAssessments() {
  const s = getState();
  return [...s.assessments]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((a) => ({
      ...a,
      stats: computeStats(a, s.attempts),
    }));
}

export function getAssessmentByIdOrSlug(idOrSlug) {
  const s = getState();
  const key = String(idOrSlug || '').trim().toLowerCase();
  const found = s.assessments.find(
    (a) => a.id.toLowerCase() === key || a.slug.toLowerCase() === key
  );
  if (!found) return null;
  const attempts = s.attempts
    .filter((att) => att.assessmentId === found.id)
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
  return {
    ...found,
    stats: computeStats(found, s.attempts),
    attempts,
  };
}

export function getPublicAssessment(idOrSlug) {
  const full = getAssessmentByIdOrSlug(idOrSlug);
  if (!full) return null;
  return {
    id: full.id,
    slug: full.slug,
    title: full.title,
    department: full.department,
    status: full.status,
    passingScore: full.passingScore,
    dueDate: full.dueDate,
    policySummary: full.policySummary,
    acknowledgementText: full.acknowledgementText,
    policyVersionHash: full.policyVersionHash,
    version: full.version,
    maxAttempts: full.maxAttempts ?? 0,
    shuffleOptions: full.shuffleOptions !== false,
    updatedAt: full.updatedAt,
    questionCount: full.questions.length,
    questions: full.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options,
    })),
  };
}

function uniqueSlug(desired, ignoreId = null) {
  const s = getState();
  const base = slugify(desired);
  let candidate = base;
  let counter = 2;
  while (
    s.assessments.some((a) => a.slug === candidate && a.id !== ignoreId)
  ) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  return candidate;
}

export function createAssessment(input, { source = 'web_ui' } = {}) {
  const s = getState();
  const timestamp = nowIso();
  const id = generateId('POL', 4);
  const title = String(input.title || 'Untitled Policy Assessment').trim();
  const questions = normalizeQuestions(input.questions || []);

  if (questions.length === 0) {
    throw new Error('At least one question is required to create an assessment.');
  }

  const assessment = {
    id,
    slug: uniqueSlug(input.slug || title),
    title,
    department: String(input.department || 'All Staff').trim(),
    status: ['live', 'draft', 'archived'].includes(input.status) ? input.status : 'live',
    passingScore: Math.min(100, Math.max(0, Number(input.passingScore ?? 80))),
    dueDate: input.dueDate ? String(input.dueDate).slice(0, 10) : daysFromNow(7),
    policySummary: String(input.policySummary || '').trim(),
    acknowledgementText: String(
      input.acknowledgementText ||
        'I have read and understood this policy and agree to follow all requirements.'
    ).trim(),
    targetLearners: Math.max(1, Number(input.targetLearners ?? 10)),
    assignedEmails: normalizeRoster(input.assignedEmails || []),
    maxAttempts: Math.max(0, Math.min(20, Number(input.maxAttempts ?? 3))),
    shuffleOptions: input.shuffleOptions !== false,
    createdBy: source,
    updatedBy: source,
    createdAt: timestamp,
    updatedAt: timestamp,
    version: 1,
    questions,
  };
  assessment.policyVersionHash = computePolicyVersionHash(assessment);
  assessment.versionHistory = [
    { version: 1, hash: assessment.policyVersionHash, updatedAt: timestamp, updatedBy: source },
  ];

  s.assessments.unshift(assessment);
  persist();

  return getAssessmentByIdOrSlug(assessment.id);
}

export function updateAssessment(idOrSlug, patch, { source = 'web_ui' } = {}) {
  const s = getState();
  const key = String(idOrSlug || '').trim().toLowerCase();
  const idx = s.assessments.findIndex(
    (a) => a.id.toLowerCase() === key || a.slug.toLowerCase() === key
  );
  if (idx === -1) return null;

  const existing = s.assessments[idx];
  const prevHash = existing.policyVersionHash;

  const next = {
    ...existing,
    title: patch.title !== undefined ? String(patch.title).trim() : existing.title,
    department:
      patch.department !== undefined ? String(patch.department).trim() : existing.department,
    status:
      patch.status !== undefined && ['live', 'draft', 'archived'].includes(patch.status)
        ? patch.status
        : existing.status,
    passingScore:
      patch.passingScore !== undefined
        ? Math.min(100, Math.max(0, Number(patch.passingScore)))
        : existing.passingScore,
    dueDate: patch.dueDate !== undefined ? String(patch.dueDate).slice(0, 10) : existing.dueDate,
    policySummary:
      patch.policySummary !== undefined
        ? String(patch.policySummary).trim()
        : existing.policySummary,
    acknowledgementText:
      patch.acknowledgementText !== undefined
        ? String(patch.acknowledgementText).trim()
        : existing.acknowledgementText,
    targetLearners:
      patch.targetLearners !== undefined
        ? Math.max(1, Number(patch.targetLearners))
        : existing.targetLearners,
    assignedEmails:
      patch.assignedEmails !== undefined
        ? normalizeRoster(patch.assignedEmails)
        : existing.assignedEmails || [],
    maxAttempts:
      patch.maxAttempts !== undefined
        ? Math.max(0, Math.min(20, Number(patch.maxAttempts)))
        : existing.maxAttempts ?? 0,
    shuffleOptions:
      patch.shuffleOptions !== undefined
        ? Boolean(patch.shuffleOptions)
        : existing.shuffleOptions !== false,
    versionHistory: Array.isArray(existing.versionHistory) ? [...existing.versionHistory] : [],
    questions:
      patch.questions !== undefined
        ? normalizeQuestions(patch.questions)
        : existing.questions,
    updatedBy: source,
    updatedAt: nowIso(),
  };

  if (patch.slug && patch.slug !== existing.slug) {
    next.slug = uniqueSlug(patch.slug, existing.id);
  }

  if (next.questions.length === 0) {
    throw new Error('Assessment must have at least one question.');
  }

  next.policyVersionHash = computePolicyVersionHash(next);
  if (next.policyVersionHash !== prevHash) {
    next.version = (existing.version || 1) + 1;
    next.versionHistory.push({
      version: next.version,
      hash: next.policyVersionHash,
      updatedAt: next.updatedAt,
      updatedBy: source,
    });
  }

  s.assessments[idx] = next;
  persist();
  return getAssessmentByIdOrSlug(next.id);
}

export function deleteAssessment(idOrSlug) {
  const s = getState();
  const key = String(idOrSlug || '').trim().toLowerCase();
  const idx = s.assessments.findIndex(
    (a) => a.id.toLowerCase() === key || a.slug.toLowerCase() === key
  );
  if (idx === -1) return null;
  const [removed] = s.assessments.splice(idx, 1);
  s.attempts = s.attempts.filter((att) => att.assessmentId !== removed.id);
  persist();
  return removed;
}

export function submitAttempt(idOrSlug, payload) {
  const s = getState();
  const assessment = s.assessments.find(
    (a) =>
      a.id.toLowerCase() === String(idOrSlug || '').toLowerCase() ||
      a.slug.toLowerCase() === String(idOrSlug || '').toLowerCase()
  );
  if (!assessment) return null;

  const employeeName = String(payload.employeeName || '').trim();
  const employeeEmail = String(payload.employeeEmail || '').trim();
  const department = String(payload.department || assessment.department || 'General').trim();
  const acknowledged = Boolean(payload.acknowledged);

  if (!employeeName) throw new Error('Full name is required.');
  if (!employeeEmail || !employeeEmail.includes('@')) {
    throw new Error('Valid work email is required.');
  }
  if (!acknowledged) {
    throw new Error('Please check the policy acknowledgement box before submitting.');
  }

  // Enforce anti-guessing maxAttempts cap on the current policy version
  const maxAttempts = Number(assessment.maxAttempts ?? 0);
  if (maxAttempts > 0) {
    const priorCount = s.attempts.filter(
      (a) =>
        a.assessmentId === assessment.id &&
        a.policyVersionHash === assessment.policyVersionHash &&
        String(a.employeeEmail || '').toLowerCase() === employeeEmail.toLowerCase()
    ).length;
    if (priorCount >= maxAttempts) {
      throw new Error(
        `Attempt limit reached (${maxAttempts}/${maxAttempts}) for this policy version to prevent brute-force guessing. Ask your manager to review.`
      );
    }
  }

  const durationSec = Math.max(0, Math.min(7200, Math.round(Number(payload.durationSec || 0))));
  const speedRunFlag = durationSec > 0 && durationSec < 12;

  const graded = gradeAttempt(assessment, payload.answers);
  const receiptId = generateId('RCPT', 3);
  const issuedAt = nowIso();
  const receiptHash = computeReceiptHash({
    receiptId,
    assessmentId: assessment.id,
    policyVersionHash: assessment.policyVersionHash,
    employeeName,
    employeeEmail,
    scorePercent: graded.scorePercent,
    passed: graded.passed,
    issuedAt,
  });

  const attempt = {
    receiptId,
    assessmentId: assessment.id,
    assessmentTitle: assessment.title,
    policyVersionHash: assessment.policyVersionHash,
    employeeName,
    employeeEmail,
    department,
    acknowledged,
    durationSec,
    speedRunFlag,
    issuedAt,
    receiptHash,
    ...graded,
  };

  s.attempts.unshift(attempt);
  persist();
  return attempt;
}

export function getReceipt(receiptId) {
  const s = getState();
  const key = String(receiptId || '').trim().toUpperCase();
  const found = s.attempts.find((a) => a.receiptId.toUpperCase() === key);
  if (!found) return null;

  const expectedHash = computeReceiptHash({
    receiptId: found.receiptId,
    assessmentId: found.assessmentId,
    policyVersionHash: found.policyVersionHash,
    employeeName: found.employeeName,
    employeeEmail: found.employeeEmail,
    scorePercent: found.scorePercent,
    passed: found.passed,
    issuedAt: found.issuedAt,
  });

  const assessment = s.assessments.find((a) => a.id === found.assessmentId);
  return {
    ...found,
    integrityValid: expectedHash === found.receiptHash,
    currentPolicyVersionHash: assessment?.policyVersionHash || found.policyVersionHash,
    isCurrentPolicyVersion:
      !assessment || assessment.policyVersionHash === found.policyVersionHash,
    orgName: s.org.name,
  };
}

export function getComplianceReport(idOrSlug) {
  const full = getAssessmentByIdOrSlug(idOrSlug);
  if (!full) return null;
  const hardestQuestions = [...full.stats.questionStats]
    .filter((q) => q.seen > 0)
    .sort((a, b) => b.missRate - a.missRate)
    .slice(0, 3);

  return {
    id: full.id,
    slug: full.slug,
    title: full.title,
    department: full.department,
    status: full.status,
    dueDate: full.dueDate,
    passingScore: full.passingScore,
    policyVersionHash: full.policyVersionHash,
    version: full.version,
    targetLearners: full.targetLearners,
    stats: {
      attemptCount: full.stats.attemptCount,
      passCount: full.stats.passCount,
      failCount: full.stats.failCount,
      uniquePassedCount: full.stats.uniquePassedCount,
      passRate: full.stats.passRate,
      avgScore: full.stats.avgScore,
      speedRunCount: full.stats.speedRunCount,
    },
    roster: full.stats.roster,
    hardestQuestions,
    passedLearners: full.attempts
      .filter((a) => a.passed)
      .map((a) => ({
        name: a.employeeName,
        email: a.employeeEmail,
        scorePercent: a.scorePercent,
        receiptId: a.receiptId,
        issuedAt: a.issuedAt,
      })),
    failedLearners: full.attempts
      .filter((a) => !a.passed)
      .map((a) => ({
        name: a.employeeName,
        email: a.employeeEmail,
        scorePercent: a.scorePercent,
        receiptId: a.receiptId,
        issuedAt: a.issuedAt,
      })),
  };
}

export function logMcpEvent({ tool, summary, assessmentId = null, durationMs = 0 }) {
  const s = getState();
  const entry = {
    id: generateId('MCP', 3),
    timestamp: nowIso(),
    tool,
    summary,
    assessmentId,
    durationMs,
  };
  s.mcpLogs.unshift(entry);
  if (s.mcpLogs.length > 50) s.mcpLogs = s.mcpLogs.slice(0, 50);
  persist();
  return entry;
}

export function getMcpLogs(limit = 30) {
  const s = getState();
  return s.mcpLogs.slice(0, limit);
}

export function getRecentAttempts(limit = 8) {
  const s = getState();
  return [...s.attempts]
    .sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
    .slice(0, limit)
    .map((a) => ({
      receiptId: a.receiptId,
      assessmentId: a.assessmentId,
      assessmentTitle: a.assessmentTitle,
      employeeName: a.employeeName,
      employeeEmail: a.employeeEmail,
      department: a.department,
      scorePercent: a.scorePercent,
      passed: a.passed,
      issuedAt: a.issuedAt,
      policyVersionHash: a.policyVersionHash,
    }));
}

export function getOverdueRoster(idOrSlug, baseUrl = 'http://localhost:3000') {
  const full = getAssessmentByIdOrSlug(idOrSlug);
  if (!full) return null;
  const quizUrl = `${String(baseUrl).replace(/\/+$/, '')}/q/${full.slug}`;
  return {
    id: full.id,
    title: full.title,
    version: full.version,
    policyVersionHash: full.policyVersionHash,
    dueDate: full.dueDate,
    quizUrl,
    ...full.stats.roster,
    reminderMessage: buildReminderMessage(full, full.stats.roster, quizUrl),
  };
}

export function getAuditPack(baseUrl = 'http://localhost:3000') {
  const s = getState();
  const root = String(baseUrl).replace(/\/+$/, '');
  const assessments = listAssessments().map((a) => ({
    id: a.id,
    slug: a.slug,
    title: a.title,
    department: a.department,
    status: a.status,
    version: a.version,
    dueDate: a.dueDate,
    passingScore: a.passingScore,
    maxAttempts: a.maxAttempts ?? 0,
    shuffleOptions: a.shuffleOptions !== false,
    policyVersionHash: a.policyVersionHash,
    versionHistory: a.versionHistory || [
      { version: a.version, hash: a.policyVersionHash, updatedAt: a.updatedAt, updatedBy: a.updatedBy },
    ],
    quizUrl: `${root}/q/${a.slug}`,
    reminderMessage: buildReminderMessage(a, a.stats.roster, `${root}/q/${a.slug}`),
    stats: a.stats,
  }));

  const flaggedSpeedRuns = s.attempts
    .filter((a) => a.speedRunFlag)
    .map((a) => ({
      receiptId: a.receiptId,
      assessmentTitle: a.assessmentTitle,
      employeeName: a.employeeName,
      employeeEmail: a.employeeEmail,
      durationSec: a.durationSec,
      scorePercent: a.scorePercent,
      issuedAt: a.issuedAt,
    }));

  return {
    generatedAt: new Date().toISOString(),
    controlMapping: 'SOC 2 CC2 (Communication) & CC5 (Control Activities)',
    aiInsideApp: false,
    overview: getWorkspaceOverview(),
    assessments,
    flaggedSpeedRuns,
    marketPainPoints: MARKET_PAIN_POINTS,
    recentMcpLogs: getMcpLogs(15),
  };
}

export function exportAuditCsv(idOrSlug = null) {
  const s = getState();
  let rows = s.attempts;
  if (idOrSlug) {
    const a = getAssessmentByIdOrSlug(idOrSlug);
    rows = a ? a.attempts : [];
  }
  const byId = new Map(s.assessments.map((a) => [a.id, a]));
  const header = [
    'Receipt ID',
    'Assessment ID',
    'Assessment Title',
    'Policy Version Hash',
    'Version Current?',
    'Employee Name',
    'Employee Email',
    'Department',
    'Score %',
    'Result',
    'Duration (s)',
    'Speed-Run Flag',
    'Acknowledged',
    'Issued At (UTC)',
    'SHA-256 Proof Hash',
  ];
  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) {
    const currentHash = byId.get(r.assessmentId)?.policyVersionHash || r.policyVersionHash;
    lines.push(
      [
        r.receiptId,
        r.assessmentId,
        r.assessmentTitle,
        r.policyVersionHash,
        currentHash === r.policyVersionHash ? 'YES' : 'OUTDATED',
        r.employeeName,
        r.employeeEmail,
        r.department,
        r.scorePercent,
        r.passed ? 'PASS' : 'FAIL',
        r.durationSec ?? '',
        r.speedRunFlag ? 'FLAGGED' : 'OK',
        r.acknowledged ? 'YES' : 'NO',
        r.issuedAt,
        r.receiptHash,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  return lines.join('\r\n');
}

export function resetDemoData() {
  const existingUsers = Array.isArray(state?.users) && state.users.length ? state.users : [defaultFounderUser()];
  state = buildSeedState();
  state.users = existingUsers;
  persist();
  return getWorkspaceOverview();
}
