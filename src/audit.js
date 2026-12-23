import crypto from 'node:crypto';

export function generateId(prefix = 'ID', bytes = 4) {
  const token = crypto.randomBytes(bytes).toString('hex').toUpperCase();
  return `${prefix}-${token}`;
}

export function slugify(text = '') {
  const base = String(text)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || `policy-${crypto.randomBytes(2).toString('hex')}`;
}

export function sha256(payload) {
  return crypto.createHash('sha256').update(String(payload), 'utf8').digest('hex');
}

/**
 * Deterministic hash of the current policy & quiz content.
 * Changes automatically whenever a human or Claude edits a question, answer key,
 * pass mark, or policy summary.
 */
export function computePolicyVersionHash(assessment) {
  const canonical = JSON.stringify({
    title: assessment.title || '',
    policySummary: assessment.policySummary || '',
    passingScore: Number(assessment.passingScore ?? 80),
    acknowledgementText: assessment.acknowledgementText || '',
    questions: (assessment.questions || []).map((q) => ({
      prompt: q.prompt || '',
      options: q.options || [],
      correctIndex: Number(q.correctIndex ?? 0),
    })),
  });
  return sha256(canonical).slice(0, 16).toUpperCase();
}

/**
 * Cryptographic receipt hash proving a specific person passed/attempted
 * a specific policy version at a specific UTC timestamp. Zero AI involved.
 */
export function computeReceiptHash({
  receiptId,
  assessmentId,
  policyVersionHash,
  employeeName,
  employeeEmail,
  scorePercent,
  passed,
  issuedAt,
}) {
  const canonical = [
    receiptId,
    assessmentId,
    policyVersionHash,
    String(employeeName || '').trim().toLowerCase(),
    String(employeeEmail || '').trim().toLowerCase(),
    String(scorePercent),
    passed ? 'PASS' : 'FAIL',
    issuedAt,
  ].join('|');
  return sha256(canonical);
}

/**
 * Pure deterministic server-side grading.
 */
export function gradeAttempt(assessment, answers = []) {
  const questions = assessment.questions || [];
  let correctCount = 0;

  const breakdown = questions.map((q, index) => {
    const raw = Array.isArray(answers)
      ? answers[index]
      : answers && typeof answers === 'object'
        ? answers[q.id] ?? answers[String(index)]
        : undefined;
    const selectedIndex =
      raw === undefined || raw === null || raw === '' ? -1 : Number(raw);
    const isCorrect = selectedIndex === Number(q.correctIndex);
    if (isCorrect) correctCount += 1;

    return {
      questionId: q.id,
      prompt: q.prompt,
      options: q.options,
      selectedIndex,
      correctIndex: Number(q.correctIndex),
      isCorrect,
      explanation: q.explanation || '',
    };
  });

  const totalQuestions = questions.length;
  const scorePercent =
    totalQuestions === 0 ? 100 : Math.round((correctCount / totalQuestions) * 100);
  const passingScore = Number(assessment.passingScore ?? 80);
  const passed = scorePercent >= passingScore;

  return {
    correctCount,
    totalQuestions,
    scorePercent,
    passingScore,
    passed,
    breakdown,
  };
}

export function csvCell(value) {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Normalize an assigned employee email roster (accepts array or comma/newline string).
 */
export function normalizeRoster(input) {
  const items = Array.isArray(input)
    ? input
    : String(input || '')
        .split(/[\n,;]+/)
        .map((s) => s.trim());
  const seen = new Set();
  const out = [];
  for (const raw of items) {
    const email = String(raw || '').trim().toLowerCase();
    if (!email || !email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

/**
 * Compute SOC 2 Joiner-Mover-Leaver roster compliance status against
 * the CURRENT policyVersionHash (detects missing + outdated signatures!).
 */
export function computeRosterCompliance(assessment, attempts = []) {
  const roster = normalizeRoster(assessment.assignedEmails || []);
  const currentHash = assessment.policyVersionHash;
  const byEmail = new Map();

  for (const att of attempts) {
    if (att.assessmentId !== assessment.id) continue;
    const key = String(att.employeeEmail || '').trim().toLowerCase();
    if (!key) continue;
    if (!byEmail.has(key)) byEmail.set(key, []);
    byEmail.get(key).push(att);
  }

  const rows = roster.map((email) => {
    const hist = (byEmail.get(email) || []).sort((a, b) =>
      b.issuedAt.localeCompare(a.issuedAt)
    );
    const currentPass = hist.find((a) => a.passed && a.policyVersionHash === currentHash);
    const outdatedPass = hist.find((a) => a.passed && a.policyVersionHash !== currentHash);
    const latest = hist[0] || null;

    let status = 'pending'; // never attempted
    if (currentPass) status = 'certified';
    else if (outdatedPass) status = 'outdated';
    else if (latest && !latest.passed) status = 'failed';

    return {
      email,
      employeeName: latest?.employeeName || email.split('@')[0],
      status,
      attemptCount: hist.length,
      bestScore: hist.length ? Math.max(...hist.map((a) => Number(a.scorePercent || 0))) : null,
      lastAttemptAt: latest?.issuedAt || null,
      signedHash: currentPass?.policyVersionHash || outdatedPass?.policyVersionHash || null,
      receiptId: currentPass?.receiptId || outdatedPass?.receiptId || latest?.receiptId || null,
      speedRunFlag: Boolean(currentPass?.speedRunFlag || latest?.speedRunFlag),
    };
  });

  const certified = rows.filter((r) => r.status === 'certified');
  const outdated = rows.filter((r) => r.status === 'outdated');
  const failed = rows.filter((r) => r.status === 'failed');
  const pending = rows.filter((r) => r.status === 'pending');

  return {
    rosterCount: roster.length,
    certifiedCount: certified.length,
    outdatedCount: outdated.length,
    failedCount: failed.length,
    pendingCount: pending.length,
    coveragePercent:
      roster.length === 0 ? 0 : Math.round((certified.length / roster.length) * 100),
    rows,
    reminderTargets: [...pending, ...outdated, ...failed].map((r) => ({
      email: r.email,
      status: r.status,
    })),
  };
}

/**
 * Deterministic reminder message for Slack/Email — zero AI required.
 */
export function buildReminderMessage(assessment, rosterStatus, quizUrl) {
  const targets = rosterStatus.reminderTargets || [];
  if (targets.length === 0) {
    return `All ${rosterStatus.rosterCount} assigned team members are certified on the current version (v${assessment.version}) of "${assessment.title}".`;
  }
  const outdated = targets.filter((t) => t.status === 'outdated').map((t) => t.email);
  const pending = targets.filter((t) => t.status === 'pending').map((t) => t.email);
  const failed = targets.filter((t) => t.status === 'failed').map((t) => t.email);

  const lines = [
    `Action required: "${assessment.title}" (v${assessment.version}, due ${assessment.dueDate})`,
    `Pass threshold: ${assessment.passingScore}% · Estimated time: 2 min`,
  ];
  if (pending.length) lines.push(`• Pending sign-off (${pending.length}): ${pending.join(', ')}`);
  if (outdated.length) lines.push(`• Re-sign updated v${assessment.version} (${outdated.length}): ${outdated.join(', ')}`);
  if (failed.length) lines.push(`• Retake needed (${failed.length}): ${failed.join(', ')}`);
  lines.push(`Complete here: ${quizUrl}`);
  return lines.join('\n');
}

/**
 * Real-world compliance & MCP difficulties (2025–2026) presented transparently
 * for founder pitches and auditors.
 */
export const MARKET_PAIN_POINTS = [
  {
    id: 'version-trap',
    category: 'SOC 2 CC2 / CC5',
    difficulty: 'The Version-Control Trap',
    problem:
      'Auditors reject "signed once" spreadsheets. If a policy changes after an employee signed the old PDF, that creates an instant compliance gap.',
    solution:
      'Every edit auto-bumps a deterministic SHA-256 policy version hash and flags prior sign-offs as OUTDATED — Re-sign Required.',
  },
  {
    id: 'denominator-gap',
    category: 'Joiner–Mover–Leaver',
    difficulty: 'The Missing-Roster Denominator Gap',
    problem:
      'Most SMBs know who passed, not who is missing. New hires and busy engineers slip through the cracks until auditors compare the full roster.',
    solution:
      'Roster Gap Radar reconciles assigned emails against current-version receipts (Certified / Outdated / Failed / Pending).',
  },
  {
    id: 'quiz-gaming',
    category: 'Human Behavior',
    difficulty: 'Brute-Force Retakes & "Check-the-Box" Fatigue',
    problem:
      'Employees share answer keys ("1=B, 2=C") or speed-click through infinite retakes, creating 100% paper completion with zero retention.',
    solution:
      'Option shuffling, configurable max-attempt caps, and deterministic speed-run flagging (<12s completion).',
  },
  {
    id: 'audit-fatigue',
    category: 'Operations & Time',
    difficulty: 'Manual Chasing & Audit Fatigue',
    problem:
      'HR and Security leads lose dozens of hours cross-referencing Slack pings, PDFs, and CSVs to assemble Type I / Type II evidence packs.',
    solution:
      '1-click Slack/Email reminder generator, version history trail, and printable SOC 2 Audit Evidence Pack at /audit.',
  },
  {
    id: 'forgetting-curve',
    category: 'Type II Proof',
    difficulty: 'Static PDFs & The Forgetting Curve',
    problem:
      'Humans forget unreinforced rules within days, causing silent operational incidents and failed Type II observation windows.',
    solution:
      'Short role-specific micro-quizzes + missed-question analytics show exactly which rule confuses your team most.',
  },
  {
    id: 'mcp-trust',
    category: 'Claude MCP Ecosystem',
    difficulty: 'MCP Context Bloat & "Rug Pull" Anxiety',
    problem:
      'Bloated remote MCP servers burn tens of thousands of tokens, break 64-char tool caps, and change schemas silently with no audit trail.',
    solution:
      'Lean 7-tool stateless MCP server (<25-char names, ~1.2k context tokens), live SHA-256 tool-schema fingerprint, and real-time call logs.',
  },
];
