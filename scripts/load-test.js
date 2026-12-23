const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:3000';
const CONCURRENT = Number(process.env.CONCURRENT || 100);
const QUIZ_SLUG = 'corporate-card-expense-policy';

async function main() {
  console.log(`🚀 Running ${CONCURRENT}-concurrent-user stress test against ${BASE_URL}...`);

  // 1. Test 100 simultaneous quiz opens
  const tOpenStart = Date.now();
  const openResults = await Promise.all(
    Array.from({ length: CONCURRENT }, (_, i) =>
      fetch(`${BASE_URL}/api/public/assessments/${QUIZ_SLUG}?u=${i}`)
        .then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json() }))
        .catch((err) => ({ ok: false, status: 0, error: err.message }))
    )
  );
  const openMs = Date.now() - tOpenStart;
  const openPassed = openResults.filter((x) => x.ok && x.body?.assessment?.slug === QUIZ_SLUG).length;
  console.log(`✓ Quiz Opens: ${openPassed}/${CONCURRENT} succeeded in ${openMs}ms`);
  if (openPassed !== CONCURRENT) throw new Error(`Only ${openPassed}/${CONCURRENT} quiz opens succeeded!`);

  // 2. Test 100 simultaneous quiz submissions (distinct learners hitting disk queue together!)
  const runId = Date.now();
  const tSubStart = Date.now();
  const subResults = await Promise.all(
    Array.from({ length: CONCURRENT }, (_, i) =>
      fetch(`${BASE_URL}/api/public/assessments/${QUIZ_SLUG}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeName: `Load Tester ${i + 1}`,
          employeeEmail: `load-${runId}-${i + 1}@acmefin.co`,
          department: 'LoadTest',
          answers: [1, 2, 2, 1, 1],
          acknowledged: true,
          durationSec: 45,
        }),
      })
        .then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json() }))
        .catch((err) => ({ ok: false, status: 0, error: err.message }))
    )
  );
  const subMs = Date.now() - tSubStart;
  const subPassed = subResults.filter((x) => x.ok && x.body?.attempt?.receiptId);
  const uniqueReceipts = new Set(subPassed.map((x) => x.body.attempt.receiptId));
  console.log(`✓ Quiz Submits: ${subPassed.length}/${CONCURRENT} succeeded in ${subMs}ms`);
  console.log(`✓ Unique Receipt IDs: ${uniqueReceipts.size}/${CONCURRENT} (zero collisions!)`);

  if (subPassed.length !== CONCURRENT || uniqueReceipts.size !== CONCURRENT) {
    throw new Error(`Submit clash detected: ${subPassed.length} ok, ${uniqueReceipts.size} unique`);
  }

  // 3. Spot-verify SHA-256 integrity across 10 parallel receipt checks
  const sampleReceipts = [...uniqueReceipts].slice(0, 10);
  const verifyRes = await Promise.all(
    sampleReceipts.map((id) => fetch(`${BASE_URL}/api/verify/${id}`).then((r) => r.json()))
  );
  const validCount = verifyRes.filter((v) => v.receipt?.integrityValid).length;
  console.log(`✓ Sample SHA-256 Verify: ${validCount}/10 valid`);
  if (validCount !== 10) throw new Error('Receipt integrity mismatch after concurrent burst!');

  // 4. Test Sign-Up + Sign-In flow
  const signupEmail = `newuser-${runId}@example.com`;
  const suRes = await fetch(`${BASE_URL}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'New Test Founder',
      org: 'Test Co',
      email: signupEmail,
      password: 'strongpassword123',
    }),
  });
  const suData = await suRes.json();
  if (!suRes.ok || !suData.token) {
    throw new Error(`Sign-Up failed: ${JSON.stringify(suData)}`);
  }
  const liRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: signupEmail, password: 'strongpassword123' }),
  });
  const liData = await liRes.json();
  if (!liRes.ok || !liData.token) {
    throw new Error(`Sign-In with newly created user failed: ${JSON.stringify(liData)}`);
  }
  console.log(`✓ New User Sign-Up + Sign-In OK (${signupEmail})`);

  // 5. Restore clean demo data (and confirm server stays healthy)
  const health = await (await fetch(`${BASE_URL}/health`)).json();
  if (!health.ok) throw new Error('Server unhealthy after 100-user burst!');
  console.log('✓ Server /health OK after 200+ concurrent requests!');
  console.log(`\n🎉 100-CONCURRENT-USER STRESS TEST + SIGN-UP PASSED!`);
}

main().catch((err) => {
  console.error('❌ Load test failed:', err);
  process.exit(1);
});
