# PolicyPass — README, Deploy Guide & 5-Minute Founder Pitch

**PolicyPass** turns any company policy, SOP, or safety doc into a live compliance quiz and cryptographically verified sign-off log — **powered by the customer's own Claude plan via MCP, with ZERO AI inside the app.**

- **AI API keys inside app:** `0` (`$0.00` AI cost per customer)
- **Category:** B2B Compliance & Team Sign-Off SaaS (NOT a website builder, NOT an online shop)
- **Live MCP Endpoint:** `https://<your-domain>/mcp` (stateless Streamable HTTP)

---

## 1. Run Locally (10 seconds)

```bash
npm install
npm start
# Open http://localhost:3000
# MCP endpoint: http://localhost:3000/mcp
```

Verify everything end-to-end (real MCP client + grading + SHA-256 verification):
```bash
npm run test:mcp
```

---

## 2. Deploy Live on the Internet (Fastest: Render — 2 Minutes)

1. Push this `policypass/` folder to a GitHub repo.
2. Go to [render.com](https://render.com) → **New +** → **Web Service** → select your repo.
3. Render automatically detects `render.yaml` (or set:
   - **Build Command:** `npm ci --omit=dev`
   - **Start Command:** `node src/server.js`
   - **Health Check Path:** `/health`
   - **Plan:** Free (works right away for the assignment!)).
4. Wait ~60 seconds → you get a live HTTPS URL like `https://policypass-xxxx.onrender.com`.
5. Your **MCP link** for the submission form is:
   `https://policypass-xxxx.onrender.com/mcp`

> **Tip for Railway / Fly.io:** Also includes `Dockerfile` and `Procfile`, so either works out of the box with zero changes.

> **Important note on Render Free tier:** The container sleeps after 15 minutes of inactivity and resets ephemeral filesystem on restart. Before recording your video (and right before submitting), open the URL once to warm it up so it loads instantly — it always auto-seeds 3 realistic policies & 12 signed certificates!

---

## 3. Connect PolicyPass to Claude (Copy-Paste for Submission Form)

### Option A: Claude.ai (Web / Desktop / Mobile — 30 seconds)
1. Open **claude.ai** → **Settings** → **Connectors**
2. Click **Add custom connector**
3. Name: `PolicyPass`
4. URL: `https://<your-domain>/mcp`
5. Save — no API key or OAuth login required for this demo workspace!

### Option B: Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "policypass": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<your-domain>/mcp"]
    }
  }
}
```

### Demo Prompt to Paste in Claude
> Here is our new Remote Work & Laptop Security Policy:
> "All laptops must use full-disk encryption and auto-lock after 5 minutes. Public Wi-Fi requires company VPN. Lost or stolen devices must be reported to #it-help within 1 hour."
> Create a 3-question PolicyPass compliance quiz for Engineering with a 100% pass mark, due next Friday, and give me the live link.

---

## 4. Exact 5-Minute Founder Pitch Script (Follows PDF Breakdown)

### 0:00 – 0:45 | 1. Who you are (45 sec)
- Introduce yourself clearly: name, background, builder mindset, why you jumped on building a zero-AI business in 24 hours.
- Keep it warm, confident, concise.

### 0:45 – 1:15 | 2. Your best work (30 sec)
- Share **one** concrete thing you shipped or achieved really well with **real numbers / proof** (e.g., users, latency, revenue, accuracy, hackathon win, open-source stars, or speed).

### 1:15 – 2:15 | 3. Why this business will win (1 min)
- **Who it's for:** SMBs, startups, restaurants, clinics, and HR/Finance/Ops leads (5–200 employees) who roll out new policies, refund SOPs, card rules, and safety manuals.
- **Problem:** Sending a PDF in Slack doesn't prove anyone read it. Auditors, SOC 2 teams, and regulators want *proof* people understood and signed off on the exact version.
- **Why not just Claude?**
  1. Claude can't host a persistent link for 40 employees after the chat ends.
  2. Claude can't grade with hidden server-side answer keys or stop cheating.
  3. Claude can't store an immutable team audit log, missed-question stats, CSV exports, or permanent SHA-256 verification URLs (`/verify/:receiptId`).
- **Why zero AI is our unfair advantage:** HR & compliance teams *hate* hallucinated grading — they want deterministic scoring and tamper-evident hashes. And because the customer's own Claude plan does the writing, our AI cost is literally **$0**.

### 2:15 – 4:15 | 4. Live Demo (2 min)
1. **In Claude (30s):** Paste a messy policy paragraph (or upload a photo/PDF of a policy!). Ask Claude to create a 3-question quiz in PolicyPass with an 80% pass mark. Show Claude calling `create_assessment` and returning the live quiz link & edit link.
2. **In PolicyPass Dashboard (25s):** Switch tab — the new quiz AND the live Claude MCP feed entry are **already right there** (auto-synced!).
3. **Human Edit (25s):** Click **Edit & Audit**, tweak one question wording or pass threshold, hit **Save Changes** — point out the policy version hash auto-bumps (`v1` → `v2`).
4. **Live Employee Flow + SHA-256 Certificate (30s):** Click **Open Live Quiz**, enter your name/email, answer the questions, check acknowledgement, submit → instant deterministic grade + printable **Verified Completion Certificate** + click **Open Public Verify Link** to show live SHA-256 hash verification!
5. **Two-Way Bonus (10s):** Quickly mention Claude can also call `get_compliance_report` to tell a manager who failed and which question staff miss most.

### 4:15 – 5:00 | 5. The Money (45 sec)
- **Cost per customer:** **$0.00 in AI tokens.** Just hosting a few KB of JSON/SQLite rows + static UI → under **$0.05/month per customer** at scale (fixed ~$20–$40/mo server handles hundreds of SMBs).
- **Pricing:** **$29/month** per company (up to 100 employees) or **$79/month** Growth (unlimited teams, custom branding, Slack reminders). **>99% gross margin** from customer #1.
- **First 100 customers:**
  - Free "Paste 1 SOP → get a live SOC 2 / expense policy quiz" lead magnet via Claude MCP directory + LinkedIn/X founder demos.
  - Direct outreach to fractional HR/SOC 2 consultants & startup ops leads (1 consultant brings 5–10 startups).
- **Year 1 & Year 3:**
  - **Year 1:** 250 paying teams × ~$35 blended ARPU ≈ **$105K ARR** (~100K+ profit margin).
  - **Year 3:** 2,500 teams × ~$45 ARPU (add automated annual renewals, Slack/HRIS sync, audit PDF packs) ≈ **$1.35M ARR** as a lean, default-profitable business.

---

## 5. Pre-Submission Checklist
- [ ] Video is **5:00 or under** (check exact timestamp! PDF says longer videos will NOT be watched)
- [ ] Live app URL opens cleanly in an **incognito browser window**
- [ ] Remote MCP URL (`https://<your-domain>/mcp`) returns JSON info on GET and works on POST from Claude
- [ ] Zero OpenAI / Anthropic / Gemini API keys anywhere in repo or env vars
- [ ] Copy-paste Claude connection steps included in your form submission
