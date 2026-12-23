import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:3000';

async function main() {
  console.log(`Testing PolicyPass live server at ${BASE_URL}...`);

  // 1. Health check — verify Zero AI
  const health = await (await fetch(`${BASE_URL}/health`)).json();
  if (!health.ok || health.aiInsideApp !== false || health.aiKeysConfigured !== 0) {
    throw new Error(`Health check failed: ${JSON.stringify(health)}`);
  }
  console.log('✓ /health OK (aiInsideApp: false, aiKeysConfigured: 0)');

  // 2. MCP Security Fingerprint check
  const mcpInfo = await (await fetch(`${BASE_URL}/api/mcp-info`)).json();
  if (mcpInfo.security?.toolCount !== 7 || !mcpInfo.security?.claude64CharLimitSafe) {
    throw new Error(`Unexpected MCP security info: ${JSON.stringify(mcpInfo)}`);
  }
  console.log(`✓ /api/mcp-info OK (7 tools, maxLen=${mcpInfo.security.maxToolNameLength}, schemaHash=${mcpInfo.security.toolSchemaHash})`);

  // 3. Connect real MCP Client over Streamable HTTP
  const client = new Client({ name: 'verify-script', version: '1.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`));
  await client.connect(transport);
  console.log('✓ Connected to real MCP server at /mcp');

  // 4. List 7 lean tools
  const { tools } = await client.listTools();
  const toolNames = tools.map((t) => t.name);
  if (!toolNames.includes('get_overdue_roster') || tools.length !== 7) {
    throw new Error(`Expected 7 tools incl get_overdue_roster, got: ${toolNames.join(', ')}`);
  }
  console.log(`✓ Listed 7 lean MCP tools: ${toolNames.join(', ')}`);

  // 5. Create assessment with roster + anti-guessing cap via MCP
  const createRes = await client.callTool({
    name: 'create_assessment',
    arguments: {
      title: 'Verification Gap Radar Policy',
      department: 'QA',
      policySummary: 'All PRs must include passing checks and zero AI keys.',
      passingScore: 100,
      status: 'live',
      assignedEmails: ['reviewer@volopay.co', 'missing@volopay.co'],
      maxAttempts: 2,
      shuffleOptions: true,
      questions: [
        {
          prompt: 'How many AI API keys exist inside PolicyPass?',
          options: ['1', '0', '2', '3'],
          correctIndex: 1,
          explanation: 'Zero AI inside.',
        },
        {
          prompt: 'What hashes each verified certificate?',
          options: ['MD5', 'SHA-256', 'Base64', 'ROT13'],
          correctIndex: 1,
          explanation: 'Deterministic SHA-256.',
        },
      ],
    },
  });
  const created = JSON.parse(createRes.content[0].text);
  console.log(`✓ MCP create_assessment OK -> ${created.id}`);

  // 6. Check public endpoint strips answer keys
  const pubData = await (await fetch(`${BASE_URL}/api/public/assessments/${created.slug}`)).json();
  if ('correctIndex' in pubData.assessment.questions[0]) {
    throw new Error('SECURITY BUG: correctIndex leaked!');
  }
  console.log('✓ Public quiz strips answer keys cleanly');

  // 7. Submit fast passing attempt (speedRunFlag expected!)
  const submit1 = await (
    await fetch(`${BASE_URL}/api/public/assessments/${created.slug}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeName: 'Test Reviewer',
        employeeEmail: 'reviewer@volopay.co',
        department: 'Product',
        answers: [1, 1],
        acknowledged: true,
        durationSec: 5,
      }),
    })
  ).json();
  if (!submit1.attempt.passed || !submit1.attempt.speedRunFlag) {
    throw new Error(`Expected pass + speedRunFlag: ${JSON.stringify(submit1.attempt)}`);
  }
  console.log(`✓ Grading + speed-run flag OK -> ${submit1.attempt.receiptId} (durationSec=5, speedRunFlag=true)`);

  // 8. Check Gap Radar via MCP (1 certified, 1 pending!)
  const overdue1 = JSON.parse(
    (await client.callTool({ name: 'get_overdue_roster', arguments: { idOrSlug: created.id } })).content[0].text
  );
  if (overdue1.certifiedCount !== 1 || overdue1.pendingCount !== 1 || !overdue1.reminderMessage.includes('missing@volopay.co')) {
    throw new Error(`Unexpected Gap Radar v1: ${JSON.stringify(overdue1)}`);
  }
  console.log('✓ MCP get_overdue_roster v1 OK (1 certified, 1 pending, reminder generated)');

  // 9. Enforce anti-guessing maxAttempts=2 cap
  await fetch(`${BASE_URL}/api/public/assessments/${created.slug}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      employeeName: 'Test Reviewer',
      employeeEmail: 'reviewer@volopay.co',
      answers: [0, 0],
      acknowledged: true,
      durationSec: 30,
    }),
  });
  const blockedRes = await fetch(`${BASE_URL}/api/public/assessments/${created.slug}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      employeeName: 'Test Reviewer',
      employeeEmail: 'reviewer@volopay.co',
      answers: [1, 1],
      acknowledged: true,
      durationSec: 30,
    }),
  });
  if (blockedRes.status !== 400) {
    throw new Error(`Expected 400 max-attempt guard, got ${blockedRes.status}`);
  }
  console.log('✓ Anti-guessing maxAttempts cap OK (3rd attempt blocked with HTTP 400)');

  // 10. Update policy via MCP -> verify version-drift flips reviewer@volopay.co to OUTDATED!
  await client.callTool({ name: 'update_assessment', arguments: { idOrSlug: created.id, passingScore: 90 } });
  const overdue2 = JSON.parse(
    (await client.callTool({ name: 'get_overdue_roster', arguments: { idOrSlug: created.id } })).content[0].text
  );
  if (overdue2.outdatedCount !== 1 || overdue2.certifiedCount !== 0) {
    throw new Error(`Version-drift failed: ${JSON.stringify(overdue2)}`);
  }
  console.log('✓ Version-drift detection OK (reviewer auto-flipped to OUTDATED on v2!)');

  // 11. Real Auth Gate + Audit Pack API check
  const unauthRes = await fetch(`${BASE_URL}/api/audit-pack`);
  if (unauthRes.status !== 401) {
    throw new Error(`Expected 401 without auth on /api/audit-pack, got ${unauthRes.status}`);
  }
  const badLogin = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'founder@policypass.app', password: 'wrong' }),
  });
  if (badLogin.status !== 401) {
    throw new Error(`Expected 401 on wrong password, got ${badLogin.status}`);
  }
  const loginData = await (
    await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'founder@policypass.app', password: 'demo1234' }),
    })
  ).json();
  if (!loginData.token) throw new Error('Login did not return token!');
  const pack = await (
    await fetch(`${BASE_URL}/api/audit-pack`, {
      headers: { Authorization: `Bearer ${loginData.token}` },
    })
  ).json();
  if (!Array.isArray(pack.marketPainPoints) || pack.marketPainPoints.length < 6) {
    throw new Error('Audit pack missing marketPainPoints!');
  }
  console.log(`✓ Auth gate + /api/audit-pack OK (401 unauth, 200 w/ token, ${pack.marketPainPoints.length} pain points)`);

  // 12. Clean up smoke test
  await client.callTool({ name: 'delete_assessment', arguments: { idOrSlug: created.id } });
  await client.close();
  console.log('\n🎉 ALL v1.1 END-TO-END CHECKS (GAP RADAR, VERSION-DRIFT, ANTI-GUESSING, MCP, AUDIT PACK) PASSED!');
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
