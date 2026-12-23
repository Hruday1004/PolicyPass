import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const BASE_URL = process.env.TEST_URL || 'http://127.0.0.1:3000';

async function main() {
  console.log(`Testing PolicyPass live server at ${BASE_URL}...`);

  // 1. Health check — verify Zero AI
  const healthRes = await fetch(`${BASE_URL}/health`);
  const health = await healthRes.json();
  if (!health.ok || health.aiInsideApp !== false || health.aiKeysConfigured !== 0) {
    throw new Error(`Health check failed: ${JSON.stringify(health)}`);
  }
  console.log('✓ /health OK (aiInsideApp: false, aiKeysConfigured: 0)');

  // 2. Connect real MCP Client over Streamable HTTP
  const client = new Client({ name: 'verify-script', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`));
  await client.connect(transport);
  console.log('✓ Connected to real MCP server at /mcp');

  // 3. List tools
  const { tools } = await client.listTools();
  const toolNames = tools.map((t) => t.name);
  console.log(`✓ Listed ${tools.length} MCP tools: ${toolNames.join(', ')}`);

  // 4. Create assessment via MCP
  const createRes = await client.callTool({
    name: 'create_assessment',
    arguments: {
      title: 'Verification Smoke Test Policy',
      department: 'QA',
      policySummary: 'All test PRs must include passing unit tests and zero AI keys.',
      passingScore: 100,
      status: 'live',
      questions: [
        {
          prompt: 'How many AI API keys should exist inside PolicyPass?',
          options: ['1', '0', '2', '3'],
          correctIndex: 1,
          explanation: 'PolicyPass runs entirely on the customer’s Claude plan.',
        },
        {
          prompt: 'What hashes each verified completion certificate?',
          options: ['MD5', 'SHA-256', 'Base64', 'ROT13'],
          correctIndex: 1,
          explanation: 'Pure deterministic SHA-256 cryptographic receipts.',
        },
      ],
    },
  });
  const created = JSON.parse(createRes.content[0].text);
  if (!created.id || !created.liveQuizUrl) {
    throw new Error(`create_assessment unexpected response: ${JSON.stringify(created)}`);
  }
  console.log(`✓ MCP create_assessment OK -> ${created.id} (${created.liveQuizUrl})`);

  // 5. Public quiz must NOT leak correctIndex
  const pubRes = await fetch(`${BASE_URL}/api/public/assessments/${created.slug}`);
  const pubData = await pubRes.json();
  if ('correctIndex' in pubData.assessment.questions[0]) {
    throw new Error('SECURITY BUG: correctIndex leaked to public quiz endpoint!');
  }
  console.log('✓ Public quiz endpoint strips answer keys cleanly');

  // 6. Submit passing attempt deterministically & verify receipt hash
  const submitRes = await fetch(`${BASE_URL}/api/public/assessments/${created.slug}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      employeeName: 'Test Reviewer',
      employeeEmail: 'reviewer@volopay.co',
      department: 'Product',
      answers: [1, 1],
      acknowledged: true,
    }),
  });
  const { attempt } = await submitRes.json();
  if (!attempt.passed || attempt.scorePercent !== 100) {
    throw new Error(`Unexpected grading result: ${JSON.stringify(attempt)}`);
  }
  console.log(`✓ Deterministic grading OK -> ${attempt.scorePercent}% PASS (${attempt.receiptId})`);

  // 7. Public SHA-256 receipt verification
  const verifyRes = await fetch(`${BASE_URL}/api/verify/${attempt.receiptId}`);
  const { receipt } = await verifyRes.json();
  if (!receipt.integrityValid || receipt.isCurrentPolicyVersion !== true) {
    throw new Error(`Receipt verification failed: ${JSON.stringify(receipt)}`);
  }
  console.log(`✓ Cryptographic receipt verification OK (integrityValid: true)`);

  // 8. Two-way MCP compliance report
  const reportRes = await client.callTool({
    name: 'get_compliance_report',
    arguments: { idOrSlug: created.id },
  });
  const report = JSON.parse(reportRes.content[0].text);
  if (report.stats.passCount !== 1 || report.stats.passRate !== 100) {
    throw new Error(`Unexpected report: ${JSON.stringify(report)}`);
  }
  console.log(`✓ MCP get_compliance_report OK (1/1 passed, 100%)`);

  // 9. Update assessment via MCP & verify policy version hash bumps
  const updateRes = await client.callTool({
    name: 'update_assessment',
    arguments: {
      idOrSlug: created.id,
      passingScore: 90,
    },
  });
  const updated = JSON.parse(updateRes.content[0].text);
  if (updated.version !== 2 || updated.policyVersionHash === created.policyVersionHash) {
    throw new Error(`Version hash did not bump on update: ${JSON.stringify(updated)}`);
  }
  console.log(`✓ MCP update_assessment OK (bumped to v${updated.version}, hash ${updated.policyVersionHash})`);

  // 10. Clean up smoke test assessment via MCP
  await client.callTool({
    name: 'delete_assessment',
    arguments: { idOrSlug: created.id },
  });
  console.log('✓ MCP delete_assessment OK (cleaned up smoke test)');

  await client.close();
  console.log('\n🎉 ALL END-TO-END MCP, API, GRADING, AND SHA-256 CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
