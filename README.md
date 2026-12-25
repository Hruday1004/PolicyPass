<div align="center">

<img src="docs/images/hero-banner.svg" alt="PolicyPass — Zero-AI Compliance Vault Powered by Claude MCP" width="100%" />

<br/><br/>

[![Live Demo](https://img.shields.io/badge/Live%20App-policypass.onrender.com-10B981?style=for-the-badge&logo=render&logoColor=white)](https://policypass.onrender.com)
![Node.js](https://img.shields.io/badge/Node.js-0F172A?style=for-the-badge&logo=nodedotjs&logoColor=4ADE80)
![MCP](https://img.shields.io/badge/Claude%20MCP-0F172A?style=for-the-badge&logo=anthropic&logoColor=D97757)
![Docker](https://img.shields.io/badge/Docker-0F172A?style=for-the-badge&logo=docker&logoColor=38BDF8)
![MIT](https://img.shields.io/badge/License-MIT-0F172A?style=for-the-badge)

</div>

---
> **Build a business that runs on Claude, with zero AI inside it.**  
> Turn any company policy, SOP, or safety document into a live compliance quiz, roster gap radar, and cryptographically verified SHA-256 sign-off certificate — powered entirely by the customer's own Claude plan via **Model Context Protocol (MCP)**.

| Resource | Link |
|---|---|
| **Live Web App** | https://policypass.onrender.com |
| **Live Remote MCP Endpoint** | https://policypass.onrender.com/mcp |
| **Demo Admin Login** | `founder@policypass.app` / `demo1234` *(or click **Create Account** on `/login`)* |
| **Public Sample Quiz (No Login)** | https://policypass.onrender.com/q/corporate-card-expense-policy |
| **Public SHA-256 Verify (No Login)** | https://policypass.onrender.com/verify/RCPT-9A1B2C |
| **Health Check (Zero AI Proof)** | https://policypass.onrender.com/health |

- **AI API Keys Inside App:** `0` (`aiInsideApp: false`, `$0.00` AI cost per customer)
- **Category:** B2B Compliance & Policy Sign-Off SaaS *(not a website builder or online shop)*
- **Built by:** Makam Guru Hruday — B.Tech CSE (Cyber Security), GITAM University, Bengaluru

---

## How It Works

<img src="docs/images/architecture.svg" alt="PolicyPass Zero-AI MCP Architecture" width="100%" />


```text
1. Customer pastes policy text / PDF / photo into Claude
2. Claude thinks & writes questions (paid for by customer's Claude plan)
3. Claude calls PolicyPass via MCP (POST https://policypass.onrender.com/mcp)
4. Quiz lands live in PolicyPass — human reviews & edits at /edit/:id
5. Employees take shuffled, timed quiz at /q/:slug (no login required)
6. Deterministic server-side grading mints tamper-evident SHA-256 certificate
7. Auditors verify receipts live at /verify/:receiptId & export SOC 2 pack at /audit
```

---

## Connect to Claude (30 Seconds)

### Option A — Claude.ai (Web / Desktop)
1. Open **claude.ai** and click **Plugins** in the left sidebar.
2. Click **Add ▾** (top right) → **Add custom connector**.
3. Enter:
   - **Name:** `PolicyPass`
   - **Server URL:** `https://policypass.onrender.com/mcp`
   - **Sign-in method:** `No sign-in`
4. Click **Add** — all 7 MCP tools connect immediately.

### Option B — Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "policypass": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://policypass.onrender.com/mcp"]
    }
  }
}
```

### Sample Prompt to Try in Claude
> Here is our new Incident Response Policy: "Report any suspected phishing email to #security-alerts within 15 minutes. Never approve unexpected MFA push prompts. Lost devices must be wiped and reported to IT within 1 hour." Create a 3-question PolicyPass compliance quiz for All Staff with a 100% pass mark, due next Friday, and assign it to ananya@acmefin.co and dev@acmefin.co.

---

## Exposed MCP Tools (7 Lean, Audit-Safe Actions)

All tool names stay well under Claude's 64-character limit (`max 21 chars`), keeping context usage lean (`~1,250 tokens`) with a live SHA-256 `toolSchemaHash` exposed on `GET /mcp` and `/api/mcp-info`.

| Tool | Purpose |
|---|---|
| `create_assessment` | Create a live or draft compliance quiz from any policy doc/SOP/photo |
| `list_assessments` | List all policies with live pass rates, due dates, and URLs |
| `get_assessment` | Inspect full questions, answer keys, version hash, and attempts |
| `update_assessment` | Update rules, pass %, roster, or questions (auto-bumps SHA-256 hash) |
| `get_compliance_report` | Return pass rates, hardest questions, passed & failed learners |
| `get_overdue_roster` | SOC 2 Gap Radar: pending / outdated / failed staff + Slack/Email nudge |
| `delete_assessment` | Delete an assessment and its attempt history |

---

## Real-World Problems Solved (Zero AI Inside)

1. **The Version-Control Trap (SOC 2 CC2/CC5):** Editing a policy auto-bumps a deterministic SHA-256 `policyVersionHash`, records `versionHistory`, and flips prior sign-offs to **`OUTDATED — Re-sign Required`**.
2. **Joiner–Mover–Leaver Denominator Gap:** Assigned employee rosters reconcile into **`Certified` / `Outdated` / `Failed` / `Pending`** with 1-click Slack/Email reminder nudges.
3. **Brute-Force Guessing & "Check-the-Box" Fatigue:** Per-session option shuffling, server-enforced `maxAttempts` caps, and `<12s` **Speed-Run Flags**.
4. **Audit Fatigue:** Printable SOC 2 readiness pack (`/audit`), JSON Audit Pack export (`/api/export/audit-pack.json`), and RFC 4180 CSV trail (`/api/export/csv`).
5. **MCP Context Bloat & "Rug Pull" Anxiety:** Lean 7-tool stateless Streamable HTTP server with live `toolSchemaHash` fingerprint and real-time MCP activity feed.

---

## Key Features & Routes

| Route | Auth | Description |
|---|---|---|
| `/login` | Public | 3D interactive canvas Sign-In & **Create Account** page (`scrypt` salted hashes) |
| `/` | Admin | 3D Dashboard with KPIs, floating 3D cube, live MCP call feed, Gap Radar cards |
| `/edit/:id` | Admin | Human editor for questions, answer keys, pass %, roster, anti-guessing & history |
| `/audit` | Admin | SOC 2 Audit Evidence Pack + 6 researched compliance pain points + nudges |
| `/connect` | Admin | Live MCP setup guide, copyable prompts, schema hash fingerprint & reset demo |
| `/q/:slug` | Public | Mobile-friendly shuffled, timed quiz with hidden server-side answer keys |
| `/verify/:receiptId` | Public | Printable 3D holographic certificate with live SHA-256 recomputation |
| `/mcp` | Open | Stateless Streamable HTTP MCP server (`POST` JSON-RPC, `GET` JSON info) |

---

## Verified Reliability & Performance

- **End-to-End MCP & Security Suite:** `npm run test:mcp` (`scripts/verify-mcp.js`) verifies all 7 MCP tools, answer-key stripping, speed-run flags, `maxAttempts` blocking (`HTTP 400`), version-drift `OUTDATED` alerts, auth gating (`401` / `200`), and SHA-256 receipt integrity.
- **100-Concurrent-User Stress Test:** `node scripts/load-test.js`
  - **100 simultaneous quiz opens:** `100/100` OK in `197ms`
  - **100 simultaneous quiz submissions:** `100/100` OK in `78ms`
  - **Unique receipt IDs:** `100/100` (zero collisions)
  - **Serialization:** Coalesced atomic write queue with retry-on-busy (`EPERM`/`EBUSY`) prevents disk races under load.

---

## Local Development

```bash
npm install
npm start
# App: http://localhost:3000
# MCP: http://localhost:3000/mcp

# Run full MCP + security + auth verification
npm run test:mcp

# Run 100-concurrent-user stress test
node scripts/load-test.js
```

### Environment Variables (All Optional)
| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Server port |
| `DATA_DIR` | `./data` | Directory for persistent `store.json` |
| `MCP_TOKEN` | *(empty)* | Optional Bearer/`?token=` lock for `/mcp` |
| `DEMO_EMAIL` | `founder@policypass.app` | Default founder login email |
| `DEMO_PASSWORD` | `demo1234` | Default founder login password |
| `PUBLIC_BASE_URL` | *(auto)* | Override base URL returned inside MCP tool responses |

---

## Business Model
- **AI Cost per Customer:** `$0.00` (customer's Claude plan pays for AI)
- **Hosting Cost:** `<$0.05` / customer / month
- **Pricing:** `$29/mo` Starter (up to 100 employees) · `$79/mo` Growth (unlimited teams & audit packs) — **>99% gross margin**

---

## License
MIT
