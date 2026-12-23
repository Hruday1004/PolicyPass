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
