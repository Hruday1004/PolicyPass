const topbarEl = document.getElementById('topbar');
const mainEl = document.getElementById('main-content');
const toastRoot = document.getElementById('toast-root');

let pollTimer = null;
let cachedOverview = null;
let editorDraft = null;

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'default') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3000);
}

async function copyText(text, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(label, 'success');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(label, 'success');
  }
}

function fmtRelative(iso) {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

function fmtUtc(iso) {
  if (!iso) return '—';
  return new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function navigate(path) {
  if (window.location.pathname + window.location.search === path) {
    renderRoute();
    return;
  }
  window.history.pushState({}, '', path);
  renderRoute();
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function renderTopbar(active = 'dashboard', isPublicMinimal = false) {
  if (isPublicMinimal) {
    topbarEl.innerHTML = `
      <div class="topbar-inner">
        <a href="/" class="brand" data-nav="/">
          <span class="brand-mark">P</span>
          <span>PolicyPass</span>
          <span class="brand-sub">Verified · Zero AI</span>
        </a>
        <div class="nav-links">
          <a href="/" class="btn btn-ghost btn-sm" data-nav="/">Dashboard</a>
        </div>
      </div>
    `;
    bindNavLinks(topbarEl);
    return;
  }

  topbarEl.innerHTML = `
    <div class="topbar-inner">
      <a href="/" class="brand" data-nav="/">
        <span class="brand-mark">P</span>
        <span>PolicyPass</span>
        <span class="brand-sub">Zero AI Inside · $0 AI Cost</span>
      </a>
      <nav class="nav-links">
        <a href="/" class="btn btn-ghost btn-sm ${active === 'dashboard' ? 'active' : ''}" data-nav="/">Dashboard</a>
        <a href="/connect" class="btn btn-ghost btn-sm ${active === 'connect' ? 'active' : ''}" data-nav="/connect">Connect Claude (MCP)</a>
        <a href="/edit/new" class="btn btn-primary btn-sm" data-nav="/edit/new">+ New Quiz</a>
      </nav>
    </div>
  `;
  bindNavLinks(topbarEl);
}

function bindNavLinks(root = document) {
  root.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      navigate(el.getAttribute('data-nav'));
    });
  });
}

function statusBadge(status) {
  if (status === 'live') return `<span class="badge badge-live">● Live</span>`;
  if (status === 'draft') return `<span class="badge badge-draft">Draft</span>`;
  return `<span class="badge badge-archived">Archived</span>`;
}

function originBadge(source) {
  if (source === 'claude_mcp') return `<span class="badge badge-claude">Claude MCP</span>`;
  return `<span class="badge badge-human">Human Edited</span>`;
}

// ==================== VIEW 1: DASHBOARD ====================
async function renderDashboard() {
  stopPolling();
  renderTopbar('dashboard');
  mainEl.innerHTML = `<div class="loading-state">Loading workspace…</div>`;

  const loadAndPaint = async (isBackground = false) => {
    try {
      const [overview, listData, logData] = await Promise.all([
        api('/api/overview'),
        api('/api/assessments'),
        api('/api/mcp-logs?limit=12'),
      ]);
      cachedOverview = overview;
      const assessments = listData.assessments || [];
      const logs = logData.logs || [];

      if (window.location.pathname !== '/') return;

      mainEl.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">${esc(overview.org.name)} — Compliance Hub</h1>
            <p class="page-subtitle">Claude writes the quiz from any policy doc or photo via MCP. PolicyPass hosts, grades deterministically, and issues SHA-256 sign-off certificates.</p>
          </div>
          <div class="flex-row">
            <a href="/api/export/csv" class="btn btn-secondary btn-sm">↓ Export Audit CSV</a>
            <a href="/connect" class="btn btn-primary btn-sm" data-nav="/connect">Connect Claude</a>
          </div>
        </div>

        <div class="mcp-banner">
          <div>
            <div class="mcp-banner-title">
              <span class="pulse-dot"></span>
              <span>Live Remote MCP Endpoint — Ready for Claude</span>
            </div>
            <p class="mcp-banner-sub">Add this URL in Claude.ai → Settings → Connectors → Add custom connector. Customer's Claude plan pays for AI.</p>
          </div>
          <div class="flex-row">
            <code class="mcp-url-pill">${esc(overview.mcpUrl)}</code>
            <button class="btn btn-light btn-sm" id="copy-mcp-btn">Copy URL</button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Live Policies</div>
            <div class="kpi-value">${overview.liveCount}</div>
            <div class="kpi-hint">${overview.draftCount} draft · ${overview.assessmentCount} total</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total Sign-Offs</div>
            <div class="kpi-value">${overview.totalAttempts}</div>
            <div class="kpi-hint">${overview.totalPassed} passed verified</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Pass Rate</div>
            <div class="kpi-value emerald">${overview.overallPassRate}%</div>
            <div class="kpi-hint">Deterministic grading</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Claude MCP Calls</div>
            <div class="kpi-value indigo">${overview.mcpCallCount}</div>
            <div class="kpi-hint">Live synced feed</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">App AI Cost</div>
            <div class="kpi-value emerald">$0.00</div>
            <div class="kpi-hint">0 API keys inside</div>
          </div>
        </div>

        <div class="grid-main">
          <div>
            <div class="card">
              <div class="card-header">
                <h2 class="card-title">Policy Assessments (${assessments.length})</h2>
                <span class="text-sm text-muted">Auto-refreshes every 5s for live Claude updates</span>
              </div>
              ${assessments.length === 0 ? `
                <div class="loading-state">
                  No assessments yet. Ask Claude to create one via MCP, or click <strong>+ New Quiz</strong>.
                </div>
              ` : assessments.map((a) => {
                const shareUrl = `${window.location.origin}/q/${a.slug}`;
                const pct = a.stats.passRate;
                const fillCls = a.stats.attemptCount === 0 ? '' : pct >= 75 ? '' : pct >= 50 ? 'warn' : 'low';
                return `
                  <article class="assessment-item">
                    <div class="assessment-top">
                      <div>
                        <h3 class="assessment-title">${esc(a.title)}</h3>
                        <div class="meta-row">
                          ${statusBadge(a.status)}
                          ${originBadge(a.updatedBy)}
                          <span class="badge badge-mono">v${a.version} · ${esc(a.policyVersionHash.slice(0, 8))}</span>
                          <span>${esc(a.department)}</span>
                          <span>· ${a.questions.length} Qs · Pass ≥ ${a.passingScore}%</span>
                          <span>· Due ${esc(a.dueDate)}</span>
                        </div>
                      </div>
                      <div style="text-align:right">
                        <div style="font-size:18px;font-weight:700">${a.stats.attemptCount > 0 ? `${pct}%` : '—'}</div>
                        <div class="text-sm text-muted">${a.stats.passCount}/${a.stats.attemptCount} passed</div>
                      </div>
                    </div>

                    <div class="progress-wrap">
                      <div class="progress-bar">
                        <div class="progress-fill ${fillCls}" style="width:${a.stats.attemptCount === 0 ? 0 : pct}%"></div>
                      </div>
                      <span class="text-sm text-muted">${a.stats.uniquePassedCount}/${a.targetLearners} team certified</span>
                    </div>

                    <div class="assessment-actions">
                      <a href="/q/${esc(a.slug)}" class="btn btn-primary btn-sm" data-nav="/q/${esc(a.slug)}">Open Live Quiz</a>
                      <button class="btn btn-secondary btn-sm" data-copy="${esc(shareUrl)}">Copy Share Link</button>
                      <a href="/edit/${esc(a.id)}" class="btn btn-secondary btn-sm" data-nav="/edit/${esc(a.id)}">Edit &amp; Audit</a>
                      <a href="/api/export/csv?assessment=${encodeURIComponent(a.id)}" class="btn btn-ghost btn-sm">CSV</a>
                    </div>
                  </article>
                `;
              }).join('')}
            </div>
          </div>

          <div>
            <div class="card">
              <div class="card-header">
                <h2 class="card-title">Live Claude MCP Feed</h2>
                <span class="badge badge-live">Listening</span>
              </div>
              <div class="feed-list">
                ${logs.length === 0 ? `<div class="text-sm text-muted">No MCP calls yet.</div>` : logs.map((l) => `
                  <div class="feed-item">
                    <div class="feed-tool">${esc(l.tool)}()</div>
                    <div class="feed-summary">${esc(l.summary)}</div>
                    <div class="feed-time">${fmtRelative(l.timestamp)} · ${l.durationMs}ms</div>
                  </div>
                `).join('')}
              </div>
              <div class="mt-16">
                <a href="/connect" class="btn btn-secondary btn-sm" style="width:100%" data-nav="/connect">View Claude Setup &amp; Prompts</a>
              </div>
            </div>

            <div class="card">
              <h2 class="card-title mb-12">Why Not Just Claude?</h2>
              <div class="text-sm text-muted" style="display:flex;flex-direction:column;gap:8px">
                <div>1. <strong>Persistent URLs:</strong> Keeps serving 50 employees after the chat ends.</div>
                <div>2. <strong>Server-Side Answer Keys:</strong> Learners can't inspect or spoof scores.</div>
                <div>3. <strong>SHA-256 Audit Receipts:</strong> Tamper-evident pass certificates at <code>/verify/:id</code>.</div>
                <div>4. <strong>Zero AI Margin Tax:</strong> \$0 API cost per employee attempt.</div>
              </div>
            </div>
          </div>
        </div>
      `;

      bindNavLinks(mainEl);
      mainEl.querySelector('#copy-mcp-btn')?.addEventListener('click', () => {
        copyText(overview.mcpUrl, 'MCP endpoint URL copied!');
      });
      mainEl.querySelectorAll('[data-copy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          copyText(btn.getAttribute('data-copy'), 'Shareable quiz link copied!');
        });
      });
    } catch (err) {
      if (!isBackground) {
        mainEl.innerHTML = `<div class="error-box">Failed to load dashboard: ${esc(err.message)}</div>`;
      }
    }
  };

  await loadAndPaint(false);
  pollTimer = setInterval(() => loadAndPaint(true), 5000);
}

// ==================== VIEW 2: HUMAN EDITOR & AUDIT ====================
async function renderEditor(id) {
  stopPolling();
  renderTopbar('');
  const isNew = id === 'new';

  if (isNew) {
    editorDraft = {
      id: null,
      title: '',
      department: 'All Staff',
      status: 'live',
      passingScore: 80,
      dueDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      targetLearners: 10,
      policySummary: '',
      acknowledgementText: 'I have read and understood this policy and agree to follow all requirements.',
      questions: [
        {
          id: 'Q-NEW-1',
          prompt: '',
          options: ['', '', '', ''],
          correctIndex: 0,
          explanation: '',
        },
      ],
      attempts: [],
      stats: { questionStats: [] },
    };
    paintEditor(true);
    return;
  }

  mainEl.innerHTML = `<div class="loading-state">Loading assessment…</div>`;
  try {
    const data = await api(`/api/assessments/${encodeURIComponent(id)}`);
    editorDraft = structuredClone(data.assessment);
    paintEditor(false);
  } catch (err) {
    mainEl.innerHTML = `
      <div class="error-box">${esc(err.message)}</div>
      <a href="/" class="btn btn-secondary" data-nav="/">← Back to Dashboard</a>
    `;
    bindNavLinks(mainEl);
  }
}

function syncDraftFromDom() {
  if (!editorDraft) return;
  const val = (id) => document.getElementById(id)?.value ?? '';
  editorDraft.title = val('ed-title');
  editorDraft.department = val('ed-dept');
  editorDraft.status = val('ed-status');
  editorDraft.passingScore = Number(val('ed-pass') || 80);
  editorDraft.dueDate = val('ed-due');
  editorDraft.targetLearners = Number(val('ed-target') || 10);
  editorDraft.policySummary = val('ed-summary');
  editorDraft.acknowledgementText = val('ed-ack');

  document.querySelectorAll('.q-editor').forEach((card, qIdx) => {
    const q = editorDraft.questions[qIdx];
    if (!q) return;
    q.prompt = card.querySelector('.q-prompt')?.value ?? q.prompt;
    q.explanation = card.querySelector('.q-explanation')?.value ?? q.explanation;
    const opts = [];
    card.querySelectorAll('.q-opt-input').forEach((inp) => {
      opts.push(inp.value);
    });
    q.options = opts;
    const checked = card.querySelector(`input[name="correct-${qIdx}"]:checked`);
    if (checked) q.correctIndex = Number(checked.value);
  });
}

function paintEditor(isNew) {
  const a = editorDraft;
  const shareUrl = a.slug ? `${window.location.origin}/q/${a.slug}` : '';

  mainEl.innerHTML = `
    <div class="page-header">
      <div>
        <div class="flex-row mb-12">
          <a href="/" class="btn btn-ghost btn-sm" data-nav="/">← Back</a>
          ${!isNew ? statusBadge(a.status) : ''}
          ${!isNew ? `<span class="badge badge-mono">v${a.version} · ${esc(a.policyVersionHash)}</span>` : ''}
          ${!isNew ? originBadge(a.updatedBy) : ''}
        </div>
        <h1 class="page-title">${isNew ? 'Create Policy Assessment' : esc(a.title)}</h1>
        <p class="page-subtitle">${isNew ? 'Create a quiz manually, or connect Claude via MCP to generate one from any doc.' : 'Edit any wording, pass threshold, or answer key Claude produced. Saving updates the live quiz immediately.'}</p>
      </div>
      <div class="flex-row">
        ${!isNew ? `<a href="/q/${esc(a.slug)}" class="btn btn-secondary btn-sm" data-nav="/q/${esc(a.slug)}">Open Live Quiz</a>` : ''}
        ${!isNew ? `<button class="btn btn-secondary btn-sm" id="ed-copy-link">Copy Link</button>` : ''}
        <button class="btn btn-primary btn-sm" id="ed-save-top">${isNew ? 'Publish Assessment' : 'Save Changes'}</button>
      </div>
    </div>

    <div class="grid-main">
      <div>
        <div class="card">
          <h2 class="card-title mb-16">Policy Settings</h2>
          <div class="grid-2">
            <div class="field">
              <label for="ed-title">Assessment Title</label>
              <input id="ed-title" class="input" value="${esc(a.title)}" placeholder="e.g. Refund & Escalation Policy 2026" />
            </div>
            <div class="field">
              <label for="ed-dept">Department / Audience</label>
              <input id="ed-dept" class="input" value="${esc(a.department)}" placeholder="e.g. Finance, Support, All Staff" />
            </div>
          </div>

          <div class="grid-2">
            <div class="field">
              <label for="ed-status">Status</label>
              <select id="ed-status" class="select">
                <option value="live" ${a.status === 'live' ? 'selected' : ''}>Live (Accepting responses)</option>
                <option value="draft" ${a.status === 'draft' ? 'selected' : ''}>Draft (Hidden for review)</option>
                <option value="archived" ${a.status === 'archived' ? 'selected' : ''}>Archived</option>
              </select>
            </div>
            <div class="field">
              <label for="ed-pass">Passing Score (%)</label>
              <input id="ed-pass" type="number" min="0" max="100" class="input" value="${a.passingScore}" />
            </div>
          </div>

          <div class="grid-2">
            <div class="field">
              <label for="ed-due">Due Date</label>
              <input id="ed-due" type="date" class="input" value="${esc(a.dueDate)}" />
            </div>
            <div class="field">
              <label for="ed-target">Target Team Size</label>
              <input id="ed-target" type="number" min="1" class="input" value="${a.targetLearners}" />
            </div>
          </div>

          <div class="field">
            <label for="ed-summary">Policy Summary (Shown to employees above the quiz)</label>
            <textarea id="ed-summary" class="textarea" placeholder="Summarize the core rules clearly…">${esc(a.policySummary)}</textarea>
          </div>

          <div class="field">
            <label for="ed-ack">Acknowledgement Checkbox Text</label>
            <input id="ed-ack" class="input" value="${esc(a.acknowledgementText)}" />
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h2 class="card-title">Quiz Questions (${a.questions.length})</h2>
            <button class="btn btn-secondary btn-sm" id="add-q-btn">+ Add Question</button>
          </div>

          <div id="q-list">
            ${a.questions.map((q, qIdx) => `
              <div class="q-editor" data-qidx="${qIdx}">
                <div class="q-editor-head">
                  <strong>Question ${qIdx + 1}</strong>
                  <div class="flex-row">
                    <button class="btn btn-ghost btn-sm" data-move-up="${qIdx}" ${qIdx === 0 ? 'disabled' : ''}>↑</button>
                    <button class="btn btn-ghost btn-sm" data-move-down="${qIdx}" ${qIdx === a.questions.length - 1 ? 'disabled' : ''}>↓</button>
                    <button class="btn btn-danger btn-sm" data-del-q="${qIdx}" ${a.questions.length <= 1 ? 'disabled' : ''}>Remove</button>
                  </div>
                </div>
                <div class="field">
                  <label>Question Prompt</label>
                  <input class="input q-prompt" value="${esc(q.prompt)}" placeholder="Enter question…" />
                </div>
                <div class="field">
                  <label>Options (select the correct answer)</label>
                  ${q.options.map((opt, oIdx) => `
                    <div class="option-row">
                      <label class="option-radio">
                        <input type="radio" name="correct-${qIdx}" value="${oIdx}" ${Number(q.correctIndex) === oIdx ? 'checked' : ''} />
                        <span>Correct</span>
                      </label>
                      <input class="input q-opt-input" value="${esc(opt)}" placeholder="Option ${oIdx + 1}" />
                      <button class="btn btn-ghost btn-sm" data-del-opt="${qIdx}:${oIdx}" ${q.options.length <= 2 ? 'disabled' : ''}>×</button>
                    </div>
                  `).join('')}
                  <button class="btn btn-ghost btn-sm" data-add-opt="${qIdx}">+ Add Option</button>
                </div>
                <div class="field" style="margin-bottom:0">
                  <label>Explanation (shown after grading)</label>
                  <input class="input q-explanation" value="${esc(q.explanation || '')}" placeholder="Why is this answer correct?" />
                </div>
              </div>
            `).join('')}
          </div>

          <div class="flex-row mt-16">
            <button class="btn btn-primary" id="ed-save-bottom">${isNew ? 'Publish Assessment' : 'Save Changes'}</button>
            <span class="spacer"></span>
            ${!isNew ? `<button class="btn btn-danger btn-sm" id="ed-delete">Delete Assessment</button>` : ''}
          </div>
        </div>
      </div>

      <div>
        ${!isNew ? `
          <div class="card">
            <div class="card-header">
              <h2 class="card-title">Live Performance</h2>
              <a href="/api/export/csv?assessment=${encodeURIComponent(a.id)}" class="btn btn-secondary btn-sm">CSV</a>
            </div>
            <div class="grid-2 mb-12">
              <div style="background:var(--surface-subtle);padding:12px;border-radius:8px">
                <div class="kpi-label">Pass Rate</div>
                <div style="font-size:22px;font-weight:700;color:var(--emerald)">${a.stats.attemptCount ? `${a.stats.passRate}%` : '—'}</div>
              </div>
              <div style="background:var(--surface-subtle);padding:12px;border-radius:8px">
                <div class="kpi-label">Attempts</div>
                <div style="font-size:22px;font-weight:700">${a.stats.attemptCount}</div>
              </div>
            </div>
            <div class="text-sm" style="font-weight:600;margin-bottom:8px">Question Miss Rates</div>
            ${(a.stats.questionStats || []).map((qs, idx) => `
              <div style="margin-bottom:10px">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px">
                  <span>Q${idx + 1}: ${esc(qs.prompt.slice(0, 38))}${qs.prompt.length > 38 ? '…' : ''}</span>
                  <strong>${qs.missRate}% miss</strong>
                </div>
                <div class="progress-bar">
                  <div class="progress-fill ${qs.missRate >= 40 ? 'low' : qs.missRate >= 20 ? 'warn' : ''}" style="width:${qs.missRate}%"></div>
                </div>
              </div>
            `).join('')}
          </div>

          <div class="card">
            <h2 class="card-title mb-12">Recent Sign-Offs (${(a.attempts || []).length})</h2>
            ${(a.attempts || []).length === 0 ? `<div class="text-sm text-muted">No attempts yet. Share the live quiz link!</div>` : `
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Score</th>
                      <th>Receipt</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${a.attempts.slice(0, 10).map((att) => `
                      <tr>
                        <td>
                          <div style="font-weight:600">${esc(att.employeeName)}</div>
                          <div class="text-sm text-muted">${fmtRelative(att.issuedAt)}</div>
                        </td>
                        <td>
                          <span class="badge ${att.passed ? 'badge-live' : 'badge-fail'}">${att.scorePercent}% ${att.passed ? 'PASS' : 'FAIL'}</span>
                        </td>
                        <td>
                          <a href="/verify/${esc(att.receiptId)}" class="mono text-sm" data-nav="/verify/${esc(att.receiptId)}">${esc(att.receiptId)}</a>
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>
        ` : `
          <div class="card">
            <h2 class="card-title mb-12">Tip: Use Claude MCP</h2>
            <p class="text-sm text-muted">Instead of typing questions manually, connect Claude to your PolicyPass MCP endpoint and paste any policy PDF, email, or photo. Claude drafts and publishes the quiz straight into this editor.</p>
            <a href="/connect" class="btn btn-secondary btn-sm" style="width:100%" data-nav="/connect">Open MCP Setup</a>
          </div>
        `}
      </div>
    </div>
  `;

  bindNavLinks(mainEl);

  mainEl.querySelector('#ed-copy-link')?.addEventListener('click', () => {
    copyText(shareUrl, 'Shareable quiz link copied!');
  });

  mainEl.querySelector('#add-q-btn')?.addEventListener('click', () => {
    syncDraftFromDom();
    editorDraft.questions.push({
      id: `Q-${Date.now()}`,
      prompt: '',
      options: ['', '', '', ''],
      correctIndex: 0,
      explanation: '',
    });
    paintEditor(isNew);
  });

  mainEl.querySelectorAll('[data-del-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      const idx = Number(btn.getAttribute('data-del-q'));
      editorDraft.questions.splice(idx, 1);
      paintEditor(isNew);
    });
  });

  mainEl.querySelectorAll('[data-move-up]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      const idx = Number(btn.getAttribute('data-move-up'));
      if (idx > 0) {
        const tmp = editorDraft.questions[idx - 1];
        editorDraft.questions[idx - 1] = editorDraft.questions[idx];
        editorDraft.questions[idx] = tmp;
        paintEditor(isNew);
      }
    });
  });

  mainEl.querySelectorAll('[data-move-down]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      const idx = Number(btn.getAttribute('data-move-down'));
      if (idx < editorDraft.questions.length - 1) {
        const tmp = editorDraft.questions[idx + 1];
        editorDraft.questions[idx + 1] = editorDraft.questions[idx];
        editorDraft.questions[idx] = tmp;
        paintEditor(isNew);
      }
    });
  });

  mainEl.querySelectorAll('[data-add-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      const qIdx = Number(btn.getAttribute('data-add-opt'));
      editorDraft.questions[qIdx].options.push('');
      paintEditor(isNew);
    });
  });

  mainEl.querySelectorAll('[data-del-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      const [qIdx, oIdx] = btn.getAttribute('data-del-opt').split(':').map(Number);
      const q = editorDraft.questions[qIdx];
      q.options.splice(oIdx, 1);
      if (q.correctIndex >= q.options.length) q.correctIndex = 0;
      paintEditor(isNew);
    });
  });

  const handleSave = async () => {
    syncDraftFromDom();
    if (!editorDraft.title.trim()) {
      showToast('Please enter an assessment title.', 'error');
      return;
    }
    const payload = {
      title: editorDraft.title,
      department: editorDraft.department,
      status: editorDraft.status,
      passingScore: editorDraft.passingScore,
      dueDate: editorDraft.dueDate,
      targetLearners: editorDraft.targetLearners,
      policySummary: editorDraft.policySummary,
      acknowledgementText: editorDraft.acknowledgementText,
      questions: editorDraft.questions.map((q) => ({
        id: q.id,
        prompt: q.prompt || 'Untitled question',
        options: q.options.map((o) => o.trim()).filter(Boolean),
        correctIndex: q.correctIndex,
        explanation: q.explanation,
      })),
    };
    try {
      if (isNew) {
        const res = await api('/api/assessments', { method: 'POST', body: JSON.stringify(payload) });
        showToast('Assessment published!', 'success');
        navigate(`/edit/${res.assessment.id}`);
      } else {
        const res = await api(`/api/assessments/${encodeURIComponent(editorDraft.id)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        editorDraft = structuredClone(res.assessment);
        showToast(`Saved! Policy version v${editorDraft.version} updated.`, 'success');
        paintEditor(false);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  mainEl.querySelector('#ed-save-top')?.addEventListener('click', handleSave);
  mainEl.querySelector('#ed-save-bottom')?.addEventListener('click', handleSave);

  mainEl.querySelector('#ed-delete')?.addEventListener('click', async () => {
    if (!window.confirm(`Permanently delete "${editorDraft.title}" and all its sign-off logs?`)) return;
    try {
      await api(`/api/assessments/${encodeURIComponent(editorDraft.id)}`, { method: 'DELETE' });
      showToast('Assessment deleted.', 'success');
      navigate('/');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// ==================== VIEW 3: LIVE EMPLOYEE QUIZ ====================
async function renderQuiz(slug) {
  stopPolling();
  renderTopbar('', true);
  mainEl.innerHTML = `<div class="loading-state">Loading compliance quiz…</div>`;

  try {
    const data = await api(`/api/public/assessments/${encodeURIComponent(slug)}`);
    const a = data.assessment;
    const answers = {};

    const paintQuiz = () => {
      mainEl.innerHTML = `
        <div class="container-narrow">
          <div class="card">
            <div class="flex-row mb-12">
              ${statusBadge(a.status)}
              <span class="badge badge-human">${esc(a.department)}</span>
              <span class="badge badge-mono">Pass ≥ ${a.passingScore}%</span>
              <span class="badge badge-mono">Due ${esc(a.dueDate)}</span>
              <span class="badge badge-mono">Hash ${esc(a.policyVersionHash.slice(0, 8))}</span>
            </div>
            <h1 class="page-title">${esc(a.title)}</h1>
            <div class="policy-box">
              <strong>Policy Summary:</strong><br/>
              ${esc(a.policySummary)}
            </div>

            <div id="quiz-error"></div>

            <div class="grid-2">
              <div class="field">
                <label for="qz-name">Your Full Name *</label>
                <input id="qz-name" class="input" placeholder="e.g. Riya Sharma" />
              </div>
              <div class="field">
                <label for="qz-email">Work Email *</label>
                <input id="qz-email" type="email" class="input" placeholder="e.g. riya@company.com" />
              </div>
            </div>
            <div class="field">
              <label for="qz-dept">Team / Department</label>
              <input id="qz-dept" class="input" value="${esc(a.department)}" />
            </div>

            <div class="mt-16">
              ${a.questions.map((q, qIdx) => `
                <div class="quiz-question">
                  <div class="quiz-q-title">${qIdx + 1}. ${esc(q.prompt)}</div>
                  ${q.options.map((opt, oIdx) => `
                    <label class="quiz-option ${answers[qIdx] === oIdx ? 'selected' : ''}" data-q="${qIdx}" data-o="${oIdx}">
                      <input type="radio" name="qz-q-${qIdx}" value="${oIdx}" ${answers[qIdx] === oIdx ? 'checked' : ''} />
                      <span>${esc(opt)}</span>
                    </label>
                  `).join('')}
                </div>
              `).join('')}
            </div>

            <label class="ack-box">
              <input type="checkbox" id="qz-ack" style="margin-top:3px" />
              <span>${esc(a.acknowledgementText)}</span>
            </label>

            <button class="btn btn-primary btn-lg" id="qz-submit" style="width:100%">
              Submit &amp; Generate Verification Receipt
            </button>
            <p class="text-sm text-muted" style="text-align:center;margin-top:10px">
              Graded deterministically on PolicyPass servers with SHA-256 timestamped proof · Zero AI inside.
            </p>
          </div>
        </div>
      `;

      mainEl.querySelectorAll('.quiz-option').forEach((optEl) => {
        optEl.addEventListener('click', () => {
          const qIdx = Number(optEl.getAttribute('data-q'));
          const oIdx = Number(optEl.getAttribute('data-o'));
          answers[qIdx] = oIdx;
          optEl.closest('.quiz-question').querySelectorAll('.quiz-option').forEach((sib) => {
            sib.classList.toggle('selected', sib === optEl);
          });
        });
      });

      mainEl.querySelector('#qz-submit').addEventListener('click', async () => {
        const employeeName = mainEl.querySelector('#qz-name').value.trim();
        const employeeEmail = mainEl.querySelector('#qz-email').value.trim();
        const department = mainEl.querySelector('#qz-dept').value.trim();
        const acknowledged = mainEl.querySelector('#qz-ack').checked;
        const errBox = mainEl.querySelector('#quiz-error');

        const answerArr = a.questions.map((_, idx) =>
          answers[idx] !== undefined ? answers[idx] : -1
        );

        try {
          const res = await api(`/api/public/assessments/${encodeURIComponent(slug)}/submit`, {
            method: 'POST',
            body: JSON.stringify({
              employeeName,
              employeeEmail,
              department,
              answers: answerArr,
              acknowledged,
            }),
          });
          paintResult(res.attempt, a);
        } catch (err) {
          errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
          errBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    };

    const paintResult = (attempt) => {
      const verifyUrl = `${window.location.origin}/verify/${attempt.receiptId}`;
      mainEl.innerHTML = `
        <div class="container-narrow">
          ${attempt.passed ? `
            <div class="certificate">
              <div class="cert-badge">✓ Verified Compliance Sign-Off</div>
              <div class="cert-name">${esc(attempt.employeeName)}</div>
              <p style="margin:0;color:var(--ink-secondary);font-size:15px">
                passed <strong>${esc(attempt.assessmentTitle)}</strong> with a deterministic score of
                <strong style="color:var(--emerald)">${attempt.scorePercent}%</strong> (${attempt.correctCount}/${attempt.totalQuestions} correct).
              </p>

              <div class="cert-meta-grid">
                <div><div class="kpi-label">Work Email</div><div>${esc(attempt.employeeEmail)}</div></div>
                <div><div class="kpi-label">Department</div><div>${esc(attempt.department)}</div></div>
                <div><div class="kpi-label">Receipt ID</div><div class="mono"><strong>${esc(attempt.receiptId)}</strong></div></div>
                <div><div class="kpi-label">Issued At</div><div class="mono">${fmtUtc(attempt.issuedAt)}</div></div>
              </div>

              <div class="cert-hash">
                <strong>SHA-256 Cryptographic Proof Hash:</strong><br/>
                ${esc(attempt.receiptHash)}<br/>
                <span class="text-muted">Policy Version Hash: ${esc(attempt.policyVersionHash)}</span>
              </div>

              <div class="flex-row mt-16 no-print">
                <button class="btn btn-primary" onclick="window.print()">Print / Save Certificate PDF</button>
                <a href="/verify/${esc(attempt.receiptId)}" class="btn btn-secondary" data-nav="/verify/${esc(attempt.receiptId)}">Open Public Verify Link</a>
                <button class="btn btn-ghost" id="copy-verify-btn">Copy Verify URL</button>
              </div>
            </div>
          ` : `
            <div class="card" style="border-color:var(--rose-border);background:var(--rose-soft)">
              <span class="badge badge-fail mb-12">Did Not Pass</span>
              <h1 class="page-title">${attempt.scorePercent}% (${attempt.correctCount}/${attempt.totalQuestions})</h1>
              <p style="margin:6px 0 14px;color:var(--ink-secondary)">Required passing score is <strong>${attempt.passingScore}%</strong>. Review the policy explanations below and retake the quiz.</p>
              <button class="btn btn-primary" id="retake-btn">Retake Quiz</button>
            </div>
          `}

          <div class="card mt-24 no-print">
            <h2 class="card-title mb-12">Question-by-Question Review</h2>
            ${attempt.breakdown.map((b, idx) => `
              <div class="quiz-question">
                <div class="flex-row mb-12">
                  <strong>Q${idx + 1}. ${esc(b.prompt)}</strong>
                  <span class="spacer"></span>
                  <span class="badge ${b.isCorrect ? 'badge-live' : 'badge-fail'}">${b.isCorrect ? 'Correct' : 'Missed'}</span>
                </div>
                <div class="text-sm">
                  <div>Your answer: <strong>${b.selectedIndex >= 0 ? esc(b.options[b.selectedIndex]) : 'No answer'}</strong></div>
                  ${!b.isCorrect ? `<div style="color:var(--emerald)">Correct answer: <strong>${esc(b.options[b.correctIndex])}</strong></div>` : ''}
                  ${b.explanation ? `<div class="text-muted mt-12">💡 ${esc(b.explanation)}</div>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
      bindNavLinks(mainEl);
      mainEl.querySelector('#copy-verify-btn')?.addEventListener('click', () => {
        copyText(verifyUrl, 'Public verification URL copied!');
      });
      mainEl.querySelector('#retake-btn')?.addEventListener('click', paintQuiz);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    paintQuiz();
  } catch (err) {
    mainEl.innerHTML = `
      <div class="container-narrow">
        <div class="error-box">${esc(err.message)}</div>
        <a href="/" class="btn btn-secondary" data-nav="/">← Back to Dashboard</a>
      </div>
    `;
    bindNavLinks(mainEl);
  }
}

// ==================== VIEW 4: PUBLIC RECEIPT VERIFICATION ====================
async function renderVerify(receiptId) {
  stopPolling();
  renderTopbar('', true);
  mainEl.innerHTML = `<div class="loading-state">Recomputing SHA-256 cryptographic proof…</div>`;

  try {
    const data = await api(`/api/verify/${encodeURIComponent(receiptId)}`);
    const r = data.receipt;

    mainEl.innerHTML = `
      <div class="container-narrow">
        <div class="certificate">
          <div class="flex-row">
            <span class="cert-badge">${r.integrityValid ? '✓ Cryptographically Verified' : '⚠ Hash Mismatch'}</span>
            <span class="badge ${r.passed ? 'badge-live' : 'badge-fail'}">${r.passed ? 'PASSED' : 'FAILED'} · ${r.scorePercent}%</span>
            <span class="badge badge-mono">${r.isCurrentPolicyVersion ? 'Current Policy Version' : 'Earlier Policy Version'}</span>
          </div>

          <div class="cert-name">${esc(r.employeeName)}</div>
          <p style="margin:0;color:var(--ink-secondary);font-size:15px">
            ${esc(r.orgName)} — <strong>${esc(r.assessmentTitle)}</strong>
          </p>

          <div class="cert-meta-grid">
            <div><div class="kpi-label">Receipt ID</div><div class="mono"><strong>${esc(r.receiptId)}</strong></div></div>
            <div><div class="kpi-label">Issued At</div><div class="mono">${fmtUtc(r.issuedAt)}</div></div>
            <div><div class="kpi-label">Work Email</div><div>${esc(r.employeeEmail)}</div></div>
            <div><div class="kpi-label">Department</div><div>${esc(r.department)}</div></div>
            <div><div class="kpi-label">Deterministic Score</div><div>${r.correctCount}/${r.totalQuestions} (${r.scorePercent}% · pass ≥ ${r.passingScore}%)</div></div>
            <div><div class="kpi-label">Policy Version Hash</div><div class="mono">${esc(r.policyVersionHash)}</div></div>
          </div>

          <div class="cert-hash">
            <strong>Recomputed SHA-256 Proof Hash (${r.integrityValid ? 'MATCH ✓' : 'INVALID'}):</strong><br/>
            ${esc(r.receiptHash)}
          </div>

          <div class="flex-row mt-16 no-print">
            <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
            <a href="/" class="btn btn-secondary" data-nav="/">Back to Dashboard</a>
          </div>
        </div>
      </div>
    `;
    bindNavLinks(mainEl);
  } catch (err) {
    mainEl.innerHTML = `
      <div class="container-narrow">
        <div class="error-box">Receipt not found: ${esc(err.message)}</div>
        <a href="/" class="btn btn-secondary" data-nav="/">← Back to Dashboard</a>
      </div>
    `;
    bindNavLinks(mainEl);
  }
}

// ==================== VIEW 5: CONNECT CLAUDE (MCP) ====================
async function renderConnect() {
  stopPolling();
  renderTopbar('connect');

  const overview = cachedOverview || (await api('/api/overview'));
  const mcpUrl = overview.mcpUrl;
  const desktopJson = JSON.stringify(
    {
      mcpServers: {
        policypass: {
          command: 'npx',
          args: ['-y', 'mcp-remote', mcpUrl],
        },
      },
    },
    null,
    2
  );

  const samplePrompt1 = `Here is our new Remote Work & Laptop Security Policy:\n"All laptops must use full-disk encryption and auto-lock after 5 minutes. Public Wi-Fi requires company VPN. Lost or stolen devices must be reported to #it-help within 1 hour."\n\nCreate a 3-question PolicyPass compliance quiz for Engineering with a 100% pass mark, due next Friday, and give me the live link.`;
  const samplePrompt2 = `Check my PolicyPass assessments and tell me who failed the Corporate Card & Expense Policy quiz and which question people miss the most.`;

  mainEl.innerHTML = `
    <div class="container-narrow">
      <div class="page-header">
        <div>
          <h1 class="page-title">Connect PolicyPass to Claude (MCP)</h1>
          <p class="page-subtitle">Real stateless Streamable HTTP MCP server. Zero AI keys inside PolicyPass — your customer's Claude plan does all the thinking.</p>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title">1. Your Live MCP Endpoint URL</h2>
        <div class="flex-row mt-12">
          <code class="mcp-url-pill" style="background:#0f172a;color:#e0e7ff;flex:1">${esc(mcpUrl)}</code>
          <button class="btn btn-primary btn-sm" id="btn-copy-mcp">Copy URL</button>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title">2. Connect in Claude.ai (Recommended — 30 Seconds)</h2>
        <ol class="text-sm" style="color:var(--ink-secondary);padding-left:18px;line-height:1.8">
          <li>Open <strong>claude.ai</strong> → <strong>Settings</strong> → <strong>Connectors</strong> (or Integrations).</li>
          <li>Click <strong>Add custom connector</strong>.</li>
          <li>Name it <code>PolicyPass</code> and paste the MCP URL above.</li>
          <li>No OAuth setup or API key needed for this demo workspace.</li>
        </ol>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">3. Or Connect in Claude Desktop</h2>
          <button class="btn btn-secondary btn-sm" id="btn-copy-json">Copy JSON</button>
        </div>
        <p class="text-sm text-muted">Paste this into your <code>claude_desktop_config.json</code> and restart Claude Desktop:</p>
        <pre class="code-block">${esc(desktopJson)}</pre>
      </div>

      <div class="card">
        <h2 class="card-title mb-12">4. Try These Prompts in Claude</h2>
        <div class="prompt-card">
          <div class="flex-row mb-12">
            <strong>Prompt A — Create a Live Quiz from Policy Text (or a Photo/PDF)</strong>
            <span class="spacer"></span>
            <button class="btn btn-secondary btn-sm" id="copy-p1">Copy</button>
          </div>
          <div style="white-space:pre-wrap;font-size:13px">${esc(samplePrompt1)}</div>
        </div>
        <div class="prompt-card">
          <div class="flex-row mb-12">
            <strong>Prompt B — Two-Way Compliance Audit Check</strong>
            <span class="spacer"></span>
            <button class="btn btn-secondary btn-sm" id="copy-p2">Copy</button>
          </div>
          <div style="font-size:13px">${esc(samplePrompt2)}</div>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title mb-12">Exposed MCP Tools (6 Real Actions)</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Tool Name</th><th>What Claude Can Do</th></tr>
            </thead>
            <tbody>
              <tr><td class="mono">create_assessment</td><td>Turn any pasted policy/SOP/photo into a live quiz &amp; sign-off URL</td></tr>
              <tr><td class="mono">list_assessments</td><td>See all policies, live pass rates, due dates, and links</td></tr>
              <tr><td class="mono">get_assessment</td><td>Inspect full questions, answer keys, version hash, and attempts</td></tr>
              <tr><td class="mono">update_assessment</td><td>Edit wording, pass mark, status, due date, or questions (bumps hash)</td></tr>
              <tr><td class="mono">get_compliance_report</td><td>Pull hardest questions, passed learners, and failed learners</td></tr>
              <tr><td class="mono">delete_assessment</td><td>Remove an assessment and its attempt history</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="flex-row">
          <div>
            <h2 class="card-title">Reset Demo Workspace</h2>
            <p class="text-sm text-muted" style="margin:2px 0 0">Restore the 3 realistic sample policies and 12 signed certificates anytime.</p>
          </div>
          <span class="spacer"></span>
          <button class="btn btn-danger btn-sm" id="btn-reset-demo">Reset Demo Data</button>
        </div>
      </div>
    </div>
  `;

  mainEl.querySelector('#btn-copy-mcp').addEventListener('click', () => copyText(mcpUrl, 'MCP URL copied!'));
  mainEl.querySelector('#btn-copy-json').addEventListener('click', () => copyText(desktopJson, 'Claude Desktop config copied!'));
  mainEl.querySelector('#copy-p1').addEventListener('click', () => copyText(samplePrompt1, 'Prompt copied!'));
  mainEl.querySelector('#copy-p2').addEventListener('click', () => copyText(samplePrompt2, 'Prompt copied!'));
  mainEl.querySelector('#btn-reset-demo').addEventListener('click', async () => {
    if (!window.confirm('Reset workspace back to default sample data?')) return;
    await api('/api/reset-demo', { method: 'POST' });
    showToast('Demo data restored.', 'success');
    navigate('/');
  });
}

// ==================== ROUTER ====================
function renderRoute() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);

  if (path === '/' && params.get('edit')) {
    navigate(`/edit/${encodeURIComponent(params.get('edit'))}`);
    return;
  }

  if (path === '/') return renderDashboard();
  if (path === '/connect') return renderConnect();
  if (path.startsWith('/edit/')) return renderEditor(decodeURIComponent(path.slice(6)));
  if (path.startsWith('/q/')) return renderQuiz(decodeURIComponent(path.slice(3)));
  if (path.startsWith('/verify/')) return renderVerify(decodeURIComponent(path.slice(8)));
  return renderDashboard();
}

window.addEventListener('popstate', renderRoute);
renderRoute();
