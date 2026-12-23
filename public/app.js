import { init3DScene } from '/scene3d.js';

const topbarEl = document.getElementById('topbar');
const mainEl = document.getElementById('main-content');
const toastRoot = document.getElementById('toast-root');

init3DScene(document.getElementById('bg-3d-canvas'));

const TOKEN_KEY = 'policypass_token';
let pollTimer = null;
let cachedOverview = null;
let currentUser = null;
let lastDashboardSignature = null;
let editorDraft = null;

function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {}
}

function exportUrl(basePath) {
  const token = getToken();
  if (!token) return basePath;
  return `${basePath}${basePath.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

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
  setTimeout(() => el.remove(), 3000);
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
  const target = path || '/';
  if (window.location.pathname + window.location.search === target) {
    renderRoute();
    return;
  }
  window.history.pushState({}, '', target);
  renderRoute();
}

async function api(url, options = {}) {
  const token = getToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    setToken('');
    currentUser = null;
    if (!['/login'].includes(window.location.pathname) && !window.location.pathname.startsWith('/q/') && !window.location.pathname.startsWith('/verify/')) {
      window.history.replaceState({}, '', '/login');
      renderLogin();
    }
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function ensureAuthenticated() {
  const token = getToken();
  if (!token) {
    currentUser = null;
    return false;
  }
  if (currentUser) return true;
  try {
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await res.json();
    if (data.authenticated) {
      currentUser = data.user;
      return true;
    }
  } catch {}
  setToken('');
  currentUser = null;
  return false;
}

// ==================== INTERACTIVE 3D TILT + SPECULAR GLARE ====================
const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function bind3DTilt(root = document) {
  if (prefersReducedMotion) return;
  root.querySelectorAll('.tilt-card').forEach((card) => {
    if (card.dataset.tiltBound) return;
    card.dataset.tiltBound = '1';
    const maxDeg = Number(card.getAttribute('data-tilt-max') || 6);

    card.addEventListener('pointermove', (e) => {
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;
      const rotY = (x - 0.5) * (maxDeg * 2);
      const rotX = (0.5 - y) * (maxDeg * 2);
      card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
      card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
      card.style.transform = `perspective(950px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translateZ(6px)`;
    });

    card.addEventListener('pointerleave', () => {
      card.style.transform = '';
    });
  });
}

function renderTopbar(active = 'dashboard', isPublicMinimal = false) {
  if (active === 'login') {
    topbarEl.innerHTML = `
      <div class="topbar-inner">
        <a href="/login" class="brand" data-nav="/login">
          <span class="brand-mark">P</span>
          <span>PolicyPass 3D</span>
          <span class="brand-sub">Zero AI · Claude MCP</span>
        </a>
        <div class="nav-links">
          <a href="/q/corporate-card-expense-policy" class="btn btn-ghost btn-sm" data-nav="/q/corporate-card-expense-policy">Try Public Quiz →</a>
          <a href="/verify/RCPT-9A1B2C" class="btn btn-secondary btn-sm" data-nav="/verify/RCPT-9A1B2C">Verify Certificate</a>
        </div>
      </div>
    `;
    return;
  }

  if (isPublicMinimal) {
    topbarEl.innerHTML = `
      <div class="topbar-inner">
        <a href="/" class="brand" data-nav="/">
          <span class="brand-mark">P</span>
          <span>PolicyPass 3D</span>
          <span class="brand-sub">Verified · Zero AI</span>
        </a>
        <div class="nav-links">
          <a href="${currentUser ? '/' : '/login'}" class="btn btn-secondary btn-sm" data-nav="${currentUser ? '/' : '/login'}">${currentUser ? '← Dashboard' : 'Admin Sign In'}</a>
        </div>
      </div>
    `;
    return;
  }

  topbarEl.innerHTML = `
    <div class="topbar-inner">
      <a href="/" class="brand" data-nav="/">
        <span class="brand-mark">P</span>
        <span>PolicyPass 3D</span>
        <span class="brand-sub">Zero AI · $0 Cost</span>
      </a>
      <nav class="nav-links">
        <a href="/" class="btn btn-ghost btn-sm ${active === 'dashboard' ? 'active' : ''}" data-nav="/">Dashboard</a>
        <a href="/audit" class="btn btn-ghost btn-sm ${active === 'audit' ? 'active' : ''}" data-nav="/audit">Audit &amp; Gaps</a>
        <a href="/connect" class="btn btn-ghost btn-sm ${active === 'connect' ? 'active' : ''}" data-nav="/connect">Connect Claude</a>
        <a href="/edit/new" class="btn btn-primary btn-sm" data-nav="/edit/new">+ New Quiz</a>
        ${currentUser ? `
          <span class="user-pill">● ${esc(currentUser.name)}</span>
          <button class="btn btn-secondary btn-sm" id="btn-logout">Sign Out</button>
        ` : ''}
      </nav>
    </div>
  `;
  topbarEl.querySelector('#btn-logout')?.addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    setToken('');
    currentUser = null;
    cachedOverview = null;
    showToast('Signed out safely.', 'default');
    navigate('/login');
  });
}

// Single global delegated SPA link handler so clicks NEVER drop during re-renders
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-nav]');
  if (!link) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  navigate(link.getAttribute('data-nav'));
});

function bindNavLinks() {
  // Navigation is handled globally via delegation above.
}

function statusBadge(status) {
  if (status === 'live') return `<span class="badge badge-live">● Live</span>`;
  if (status === 'draft') return `<span class="badge badge-draft">Draft</span>`;
  return `<span class="badge badge-archived">Archived</span>`;
}

function originBadge(source) {
  if (source === 'claude_mcp') return `<span class="badge badge-claude">✦ Claude MCP</span>`;
  return `<span class="badge badge-human">Human Edited</span>`;
}

// ==================== VIEW 0: 3D SIGN-IN & SIGN-UP PAGE ====================
function renderLogin(initialMode = 'signin') {
  stopPolling();
  renderTopbar('login');
  let mode = initialMode;

  const paintAuth = () => {
    const isSignup = mode === 'signup';
    mainEl.innerHTML = `
      <div class="login-shell">
        <div>
          <div class="login-hero-badge"><span class="pulse-dot"></span><span>Real-Time 3D Vault · Zero AI Inside</span></div>
          <h1 class="login-hero-title">Compliance Proofs,<br/>Powered by Claude.</h1>
          <p class="login-hero-sub">
            Your customer's Claude reads any policy PDF or photo via MCP. PolicyPass hosts live quizzes, handles 100+ simultaneous learners safely, tracks roster version gaps, and mints SHA-256 certificates at <strong style="color:#fff">$0 AI cost</strong>.
          </p>

          <div class="stack-3d">
            <div class="stack-layer stack-layer-3"></div>
            <div class="stack-layer stack-layer-2"></div>
            <div class="stack-layer stack-layer-1">
              <div class="flex-row mb-12">
                <span class="badge badge-live">● Certified v2</span>
                <span class="badge badge-claude">✦ Claude MCP</span>
                <span class="badge badge-mono">100+ Ready</span>
              </div>
              <div style="font-size:18px;font-weight:800;color:#fff;margin-bottom:6px">Corporate Card &amp; Expense Policy</div>
              <div class="text-sm" style="color:#cbd5e1">4/8 current v2 · 1 outdated v1 auto-flagged · 2 pending on roster</div>
              <div class="progress-wrap">
                <div class="progress-bar"><div class="progress-fill" style="width:76%"></div></div>
                <span class="mono text-sm" style="color:#67e8f9">76%</span>
              </div>
            </div>
          </div>
        </div>

        <div class="login-card tilt-card" data-tilt-max="4">
          <div class="flex-row mb-12">
            <span class="brand-mark" style="width:32px;height:32px;font-size:15px">P</span>
            <div>
              <h2 style="margin:0;font-size:20px;font-weight:800;color:#fff">${isSignup ? 'Create your account' : 'Sign in to PolicyPass'}</h2>
              <div class="text-sm text-muted">Admin &amp; Compliance Workspace</div>
            </div>
          </div>

          <div class="auth-tabs" role="tablist">
            <button type="button" class="auth-tab ${!isSignup ? 'active' : ''}" id="tab-signin">Sign In</button>
            <button type="button" class="auth-tab ${isSignup ? 'active' : ''}" id="tab-signup">Create Account</button>
          </div>

          <div id="login-error"></div>

          ${isSignup ? `
            <form id="signup-form">
              <div class="field">
                <label for="su-name">Full Name</label>
                <input id="su-name" type="text" class="input" required placeholder="e.g. Riya Sharma" />
              </div>
              <div class="field">
                <label for="su-org">Company / Team Name</label>
                <input id="su-org" type="text" class="input" placeholder="e.g. Acme Corp" />
              </div>
              <div class="field">
                <label for="su-email">Work Email</label>
                <input id="su-email" type="email" class="input" required autocomplete="email" placeholder="riya@company.com" />
              </div>
              <div class="field">
                <label for="su-password">Password (min 6 characters)</label>
                <input id="su-password" type="password" class="input" required minlength="6" autocomplete="new-password" placeholder="Create a strong password" />
              </div>
              <button type="submit" class="btn btn-primary btn-lg" style="width:100%" id="signup-submit">
                Create Account &amp; Enter Vault →
              </button>
            </form>
          ` : `
            <form id="login-form">
              <div class="field">
                <label for="login-email">Work Email</label>
                <input id="login-email" type="email" class="input" required autocomplete="email" placeholder="founder@policypass.app" value="founder@policypass.app" />
              </div>
              <div class="field">
                <label for="login-password">Password</label>
                <input id="login-password" type="password" class="input" required autocomplete="current-password" placeholder="Enter password" value="demo1234" />
              </div>
              <button type="submit" class="btn btn-primary btn-lg" style="width:100%" id="login-submit">
                Enter 3D Vault →
              </button>
            </form>

            <div class="demo-cred-box">
              <div class="flex-row" style="justify-content:space-between;margin-bottom:4px">
                <strong style="color:#fff">Reviewer Demo Login</strong>
                <button type="button" class="btn btn-ghost btn-sm" id="fill-demo-btn" style="padding:2px 8px">Auto-fill</button>
              </div>
              <div>Email: <code>founder@policypass.app</code></div>
              <div>Password: <code>demo1234</code></div>
              <div class="text-muted" style="margin-top:6px;font-size:11.5px">Public quiz links (<code>/q/...</code>), certificates (<code>/verify/...</code>), and MCP (<code>/mcp</code>) stay open with no login wall.</div>
            </div>
          `}
        </div>
      </div>
    `;

    bind3DTilt(mainEl);

    mainEl.querySelector('#tab-signin').addEventListener('click', () => {
      mode = 'signin';
      paintAuth();
    });
    mainEl.querySelector('#tab-signup').addEventListener('click', () => {
      mode = 'signup';
      paintAuth();
    });

    if (isSignup) {
      mainEl.querySelector('#signup-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = mainEl.querySelector('#su-name').value.trim();
        const org = mainEl.querySelector('#su-org').value.trim();
        const email = mainEl.querySelector('#su-email').value.trim();
        const password = mainEl.querySelector('#su-password').value;
        const btn = mainEl.querySelector('#signup-submit');
        const errEl = mainEl.querySelector('#login-error');
        errEl.innerHTML = '';
        btn.disabled = true;
        btn.textContent = 'Creating account…';

        try {
          const data = await api('/api/auth/signup', {
            method: 'POST',
            body: JSON.stringify({ name, org, email, password }),
          });
          setToken(data.token);
          currentUser = data.user;
          showToast(`Account created! Welcome, ${data.user.name}.`, 'success');
          navigate('/');
        } catch (err) {
          errEl.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
          btn.disabled = false;
          btn.textContent = 'Create Account & Enter Vault →';
        }
      });
    } else {
      mainEl.querySelector('#fill-demo-btn').addEventListener('click', () => {
        mainEl.querySelector('#login-email').value = 'founder@policypass.app';
        mainEl.querySelector('#login-password').value = 'demo1234';
        showToast('Demo credentials filled!', 'default');
      });

      mainEl.querySelector('#login-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = mainEl.querySelector('#login-email').value.trim();
        const password = mainEl.querySelector('#login-password').value;
        const btn = mainEl.querySelector('#login-submit');
        const errEl = mainEl.querySelector('#login-error');
        errEl.innerHTML = '';
        btn.disabled = true;
        btn.textContent = 'Verifying…';

        try {
          const data = await api('/api/auth/login', {
            method: 'POST',
            body: JSON.stringify({ email, password }),
          });
          setToken(data.token);
          currentUser = data.user;
          showToast(`Welcome back, ${data.user.name}!`, 'success');
          navigate('/');
        } catch (err) {
          errEl.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
          btn.disabled = false;
          btn.textContent = 'Enter 3D Vault →';
        }
      });
    }
  };

  paintAuth();
}

// ==================== VIEW 1: 3D DASHBOARD ====================
async function renderDashboard() {
  stopPolling();
  lastDashboardSignature = null;
  renderTopbar('dashboard');
  mainEl.innerHTML = `<div class="loading-state">Loading 3D Compliance Vault…</div>`;

  const loadAndPaint = async (isBackground = false) => {
    try {
      const [overview, listData, logData] = await Promise.all([
        api('/api/overview'),
        api('/api/assessments'),
        api('/api/mcp-logs?limit=10'),
      ]);
      if (window.location.pathname !== '/') return;

      cachedOverview = overview;
      const assessments = listData.assessments || [];
      const logs = logData.logs || [];
      const recentAttempts = overview.recentAttempts || [];

      const sig = JSON.stringify({
        a: assessments.map((x) => `${x.id}:${x.updatedAt}:${x.stats.attemptCount}:${x.stats.passCount}`),
        l: logs.map((x) => x.id),
        r: recentAttempts.map((x) => x.receiptId),
      });
      if (isBackground && sig === lastDashboardSignature) return;
      lastDashboardSignature = sig;

      mainEl.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">${esc(overview.org.name)} — Compliance Vault</h1>
            <p class="page-subtitle">Claude reads your docs &amp; writes quizzes via MCP. PolicyPass hosts, grades deterministically, and issues holographic SHA-256 certificates.</p>
          </div>
          <div class="flex-row">
            <a href="${esc(exportUrl('/api/export/csv'))}" class="btn btn-secondary btn-sm">↓ Export CSV</a>
            <a href="/connect" class="btn btn-primary btn-sm" data-nav="/connect">Connect Claude</a>
          </div>
        </div>

        <section class="hero-3d tilt-card" data-tilt-max="2.5">
          <div>
            <div class="hero-eyebrow"><span class="pulse-dot"></span><span>Live Remote MCP Endpoint</span></div>
            <div class="mcp-banner-title">Plug your customer's Claude directly into PolicyPass</div>
            <p class="mcp-banner-sub">Paste any SOP, email, or photo into Claude — it creates live quizzes and reads pass reports with <strong>zero AI keys inside this app</strong>.</p>
            <div class="flex-row">
              <code class="mcp-url-pill">${esc(overview.mcpUrl)}</code>
              <button class="btn btn-light btn-sm" id="copy-mcp-btn">Copy MCP URL</button>
              <a href="/connect" class="btn btn-secondary btn-sm" data-nav="/connect">Setup Steps →</a>
            </div>
          </div>

          <div class="cube-stage" aria-hidden="true">
            <div class="cube-3d">
              <div class="cube-face face-front"><strong>0 AI</strong><span>Inside</span></div>
              <div class="cube-face face-back"><strong>MCP</strong><span>Live</span></div>
              <div class="cube-face face-right"><strong>SHA</strong><span>256</span></div>
              <div class="cube-face face-left"><strong>$0</strong><span>Tokens</span></div>
              <div class="cube-face face-top"><strong>99%</strong><span>Margin</span></div>
              <div class="cube-face face-bottom"><strong>PASS</strong><span>Vault</span></div>
            </div>
          </div>
        </section>

        <div class="kpi-grid">
          <div class="kpi-card tilt-card" data-tilt-max="8">
            <div class="kpi-label">Roster Coverage</div>
            <div class="kpi-value emerald">${overview.rosterCoverageRate ?? 0}%</div>
            <div class="kpi-hint">${overview.totalCertifiedCurrent ?? 0}/${overview.totalRoster ?? 0} current version</div>
          </div>
          <div class="kpi-card tilt-card" data-tilt-max="8">
            <div class="kpi-label">Version Gaps</div>
            <div class="kpi-value" style="color:${(overview.totalOutdated || 0) > 0 ? 'var(--amber)' : 'var(--emerald)'}">${(overview.totalOutdated || 0) + (overview.totalPending || 0)}</div>
            <div class="kpi-hint">${overview.totalOutdated ?? 0} outdated · ${overview.totalPending ?? 0} pending</div>
          </div>
          <div class="kpi-card tilt-card" data-tilt-max="8">
            <div class="kpi-label">Speed-Run Flags</div>
            <div class="kpi-value" style="color:${(overview.speedRunFlags || 0) > 0 ? '#fdba74' : '#fff'}">${overview.speedRunFlags ?? 0}</div>
            <div class="kpi-hint">&lt;12s anti-cheat watch</div>
          </div>
          <div class="kpi-card tilt-card" data-tilt-max="8">
            <div class="kpi-label">MCP Calls</div>
            <div class="kpi-value indigo">${overview.mcpCallCount}</div>
            <div class="kpi-hint">7 lean tools live</div>
          </div>
          <div class="kpi-card tilt-card" data-tilt-max="8">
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
                <span class="text-sm text-muted">Smart auto-sync enabled</span>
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
                  <article class="assessment-item tilt-card" data-tilt-max="3.2">
                    <div class="assessment-top">
                      <div>
                        <h3 class="assessment-title">${esc(a.title)}</h3>
                        <div class="meta-row">
                          ${statusBadge(a.status)}
                          ${originBadge(a.updatedBy)}
                          <span class="badge badge-mono">v${a.version} · ${esc(a.policyVersionHash.slice(0, 8))}</span>
                          <span>${esc(a.department)}</span>
                          <span>· ${a.questions.length} Qs · ≥ ${a.passingScore}%</span>
                          <span>· Due ${esc(a.dueDate)}</span>
                        </div>
                      </div>
                      <div style="text-align:right">
                        <div style="font-size:20px;font-weight:800;color:#fff">${a.stats.attemptCount > 0 ? `${pct}%` : '—'}</div>
                        <div class="text-sm text-muted">${a.stats.passCount}/${a.stats.attemptCount} passed</div>
                      </div>
                    </div>

                    <div class="progress-wrap">
                      <div class="progress-bar">
                        <div class="progress-fill ${a.stats.roster?.coveragePercent >= 75 ? '' : a.stats.roster?.coveragePercent >= 40 ? 'warn' : 'low'}" style="width:${a.stats.roster?.rosterCount ? a.stats.roster.coveragePercent : (a.stats.attemptCount ? pct : 0)}%"></div>
                      </div>
                      <span class="text-sm text-muted">${a.stats.roster?.rosterCount ? `${a.stats.roster.certifiedCount}/${a.stats.roster.rosterCount} current v${a.version}` : `${a.stats.uniquePassedCount}/${a.targetLearners} certified`}</span>
                    </div>

                    ${a.stats.roster?.rosterCount ? `
                      <div class="gap-strip">
                        <span class="badge badge-live">${a.stats.roster.certifiedCount} Certified</span>
                        ${a.stats.roster.outdatedCount ? `<span class="badge badge-outdated">⚠ ${a.stats.roster.outdatedCount} Outdated v1</span>` : ''}
                        ${a.stats.roster.failedCount ? `<span class="badge badge-fail">${a.stats.roster.failedCount} Failed</span>` : ''}
                        ${a.stats.roster.pendingCount ? `<span class="badge badge-pending">${a.stats.roster.pendingCount} Pending</span>` : ''}
                        ${a.stats.speedRunCount ? `<span class="badge badge-flag">⚡ ${a.stats.speedRunCount} Speed-Run</span>` : ''}
                      </div>
                    ` : ''}

                    <div class="assessment-actions">
                      <a href="/q/${esc(a.slug)}" class="btn btn-primary btn-sm" data-nav="/q/${esc(a.slug)}">Open Live Quiz</a>
                      <button class="btn btn-secondary btn-sm" data-copy="${esc(shareUrl)}">Copy Link</button>
                      <button class="btn btn-secondary btn-sm" data-nudge="${esc(a.id)}">Copy Reminder</button>
                      <a href="/edit/${esc(a.id)}" class="btn btn-secondary btn-sm" data-nav="/edit/${esc(a.id)}">Edit &amp; Roster</a>
                      <a href="${esc(exportUrl(`/api/export/csv?assessment=${encodeURIComponent(a.id)}`))}" class="btn btn-ghost btn-sm">CSV</a>
                    </div>
                  </article>
                `;
              }).join('')}
            </div>

            <div class="card">
              <div class="card-header">
                <h2 class="card-title">Recent Verified Certificates</h2>
                <span class="text-sm text-muted">Click any Receipt ID to inspect SHA-256 proof</span>
              </div>
              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Policy</th>
                      <th>Score</th>
                      <th>Receipt Proof</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${recentAttempts.map((r) => `
                      <tr>
                        <td>
                          <div style="color:#fff;font-weight:600">${esc(r.employeeName)}</div>
                          <div class="text-sm text-muted">${fmtRelative(r.issuedAt)}</div>
                        </td>
                        <td>${esc(r.assessmentTitle)}</td>
                        <td><span class="badge ${r.passed ? 'badge-live' : 'badge-fail'}">${r.scorePercent}% ${r.passed ? 'PASS' : 'FAIL'}</span></td>
                        <td><a href="/verify/${esc(r.receiptId)}" class="mono" data-nav="/verify/${esc(r.receiptId)}">${esc(r.receiptId)} →</a></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div>
            <div class="card tilt-card" data-tilt-max="4">
              <div class="card-header">
                <h2 class="card-title">Live Claude MCP Feed</h2>
                <span class="badge badge-live">● Listening</span>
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

            <div class="card tilt-card" data-tilt-max="4">
              <h2 class="card-title mb-12">Why Not Just Claude?</h2>
              <div class="text-sm text-muted" style="display:flex;flex-direction:column;gap:9px">
                <div>1. <strong style="color:#fff">Persistent URLs:</strong> Keeps serving 50 employees after the chat ends.</div>
                <div>2. <strong style="color:#fff">Hidden Answer Keys:</strong> Learners cannot inspect or spoof scores.</div>
                <div>3. <strong style="color:#fff">SHA-256 Receipts:</strong> Tamper-evident certificates at <code>/verify/:id</code>.</div>
                <div>4. <strong style="color:#fff">Zero AI Tax:</strong> $0 API spend per employee attempt.</div>
              </div>
            </div>
          </div>
        </div>
      `;

      mainEl.querySelector('#copy-mcp-btn')?.addEventListener('click', () => {
        copyText(overview.mcpUrl, 'MCP endpoint URL copied!');
      });
      mainEl.querySelectorAll('[data-copy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          copyText(btn.getAttribute('data-copy'), 'Shareable quiz link copied!');
        });
      });
      mainEl.querySelectorAll('[data-nudge]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            const { overdue } = await api(`/api/assessments/${encodeURIComponent(btn.getAttribute('data-nudge'))}/overdue`);
            await copyText(overdue.reminderMessage, 'Slack/Email reminder nudge copied!');
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      });
      bind3DTilt(mainEl);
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
      assignedEmails: [],
      maxAttempts: 3,
      shuffleOptions: true,
      policySummary: '',
      acknowledgementText: 'I have read and understood this policy and agree to follow all requirements.',
      questions: [
        { id: 'Q-NEW-1', prompt: '', options: ['', '', '', ''], correctIndex: 0, explanation: '' },
      ],
      attempts: [],
      stats: { questionStats: [] },
    };
    paintEditor(true);
    return;
  }

  mainEl.innerHTML = `<div class="loading-state">Loading assessment editor…</div>`;
  try {
    const data = await api(`/api/assessments/${encodeURIComponent(id)}`);
    editorDraft = structuredClone(data.assessment);
    paintEditor(false);
  } catch (err) {
    mainEl.innerHTML = `
      <div class="error-box">${esc(err.message)}</div>
      <a href="/" class="btn btn-secondary" data-nav="/">← Back to Dashboard</a>
    `;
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
  editorDraft.maxAttempts = Number(val('ed-max-attempts') || 0);
  editorDraft.shuffleOptions = Boolean(document.getElementById('ed-shuffle')?.checked);
  editorDraft.assignedEmails = val('ed-roster')
    .split(/[\n,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s && s.includes('@'));
  editorDraft.policySummary = val('ed-summary');
  editorDraft.acknowledgementText = val('ed-ack');

  document.querySelectorAll('.q-editor').forEach((card, qIdx) => {
    const q = editorDraft.questions[qIdx];
    if (!q) return;
    q.prompt = card.querySelector('.q-prompt')?.value ?? q.prompt;
    q.explanation = card.querySelector('.q-explanation')?.value ?? q.explanation;
    const opts = [];
    card.querySelectorAll('.q-opt-input').forEach((inp) => opts.push(inp.value));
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
          <a href="/" class="btn btn-secondary btn-sm" data-nav="/">← Dashboard</a>
          ${!isNew ? statusBadge(a.status) : ''}
          ${!isNew ? `<span class="badge badge-mono">v${a.version} · ${esc(a.policyVersionHash)}</span>` : ''}
          ${!isNew ? originBadge(a.updatedBy) : ''}
        </div>
        <h1 class="page-title">${isNew ? 'Create Policy Assessment' : esc(a.title)}</h1>
        <p class="page-subtitle">${isNew ? 'Draft a quiz manually or let Claude generate it via MCP.' : 'Edit any question, answer key, or pass threshold. Saving automatically updates the live quiz &amp; bumps the SHA-256 version hash.'}</p>
      </div>
      <div class="flex-row">
        ${!isNew ? `<a href="/q/${esc(a.slug)}" class="btn btn-secondary btn-sm" data-nav="/q/${esc(a.slug)}">Open Live Quiz</a>` : ''}
        ${!isNew ? `<button class="btn btn-secondary btn-sm" id="ed-copy-link">Copy Link</button>` : ''}
        <button class="btn btn-primary btn-sm" id="ed-save-top">${isNew ? 'Publish Quiz' : 'Save Changes'}</button>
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
            <label for="ed-summary">Policy Summary (Shown above the quiz)</label>
            <textarea id="ed-summary" class="textarea" placeholder="Summarize key rules clearly…">${esc(a.policySummary)}</textarea>
          </div>

          <div class="field">
            <label for="ed-ack">Acknowledgement Checkbox Text</label>
            <input id="ed-ack" class="input" value="${esc(a.acknowledgementText)}" />
          </div>

          <div class="grid-2">
            <div class="field">
              <label for="ed-max-attempts">Anti-Guessing: Max Attempts / Version (0 = unlimited)</label>
              <input id="ed-max-attempts" type="number" min="0" max="20" class="input" value="${a.maxAttempts ?? 3}" />
            </div>
            <div class="field" style="display:flex;align-items:flex-end;padding-bottom:6px">
              <label style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;margin:0">
                <input id="ed-shuffle" type="checkbox" ${a.shuffleOptions !== false ? 'checked' : ''} />
                <span>Shuffle answer options per learner</span>
              </label>
            </div>
          </div>

          <div class="field" style="margin-bottom:0">
            <label for="ed-roster">Assigned Employee Roster (SOC 2 Gap Radar — comma or newline separated emails)</label>
            <textarea id="ed-roster" class="textarea" style="min-height:76px;font-family:var(--font-mono);font-size:12.5px" placeholder="ananya@company.com, marcus@company.com, ...">${esc((a.assignedEmails || []).join(', '))}</textarea>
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
                  <strong style="color:#fff">Question ${qIdx + 1}</strong>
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
            <button class="btn btn-primary" id="ed-save-bottom">${isNew ? 'Publish Quiz' : 'Save Changes'}</button>
            <span class="spacer"></span>
            ${!isNew ? `<button class="btn btn-danger btn-sm" id="ed-delete">Delete Assessment</button>` : ''}
          </div>
        </div>
      </div>

      <div>
        ${!isNew ? `
          <div class="card tilt-card" data-tilt-max="4">
            <div class="card-header">
              <h2 class="card-title">Live Analytics</h2>
              <a href="${esc(exportUrl(`/api/export/csv?assessment=${encodeURIComponent(a.id)}`))}" class="btn btn-secondary btn-sm">CSV</a>
            </div>
            <div class="grid-2 mb-12">
              <div style="background:rgba(5,8,20,0.55);padding:12px;border-radius:10px;border:1px solid var(--border)">
                <div class="kpi-label">Pass Rate</div>
                <div style="font-size:24px;font-weight:800;color:var(--emerald)">${a.stats.attemptCount ? `${a.stats.passRate}%` : '—'}</div>
              </div>
              <div style="background:rgba(5,8,20,0.55);padding:12px;border-radius:10px;border:1px solid var(--border)">
                <div class="kpi-label">Attempts</div>
                <div style="font-size:24px;font-weight:800;color:#fff">${a.stats.attemptCount}</div>
              </div>
            </div>
            <div class="text-sm" style="font-weight:700;margin-bottom:10px;color:#fff">Question Miss Rates</div>
            ${(a.stats.questionStats || []).map((qs, idx) => `
              <div style="margin-bottom:10px">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;color:var(--ink-secondary)">
                  <span>Q${idx + 1}: ${esc(qs.prompt.slice(0, 34))}${qs.prompt.length > 34 ? '…' : ''}</span>
                  <strong style="color:#fff">${qs.missRate}%</strong>
                </div>
                <div class="progress-bar">
                  <div class="progress-fill ${qs.missRate >= 40 ? 'low' : qs.missRate >= 20 ? 'warn' : ''}" style="width:${qs.missRate}%"></div>
                </div>
              </div>
            `).join('')}
          </div>

          <div class="card">
            <div class="card-header">
              <h2 class="card-title">Roster Gap Radar (${a.stats.roster?.rosterCount || 0})</h2>
              <button class="btn btn-secondary btn-sm" id="ed-copy-nudge">Copy Nudge</button>
            </div>
            ${!a.stats.roster?.rosterCount ? `<div class="text-sm text-muted">Add assigned emails in Policy Settings to detect missing &amp; outdated sign-offs.</div>` : `
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Employee</th><th>Status</th></tr></thead>
                  <tbody>
                    ${a.stats.roster.rows.map((row) => `
                      <tr>
                        <td>
                          <div style="color:#fff;font-weight:600;font-size:12.5px">${esc(row.employeeName)}</div>
                          <div class="text-sm text-muted">${esc(row.email)}</div>
                        </td>
                        <td>
                          ${row.status === 'certified' ? `<span class="badge badge-live">Certified</span>` : row.status === 'outdated' ? `<span class="badge badge-outdated">Outdated</span>` : row.status === 'failed' ? `<span class="badge badge-fail">Failed</span>` : `<span class="badge badge-pending">Pending</span>`}
                          ${row.speedRunFlag ? `<span class="badge badge-flag">⚡</span>` : ''}
                        </td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>

          <div class="card">
            <h2 class="card-title mb-12">Version History Trail</h2>
            <div class="feed-list">
              ${(a.versionHistory || []).slice().reverse().map((vh) => `
                <div class="feed-item">
                  <div class="feed-tool">v${vh.version} · ${esc(vh.hash)}</div>
                  <div class="feed-time">${esc(vh.updatedBy)} · ${fmtUtc(vh.updatedAt)}</div>
                </div>
              `).join('')}
            </div>
          </div>

          <div class="card">
            <h2 class="card-title mb-12">Sign-Off Log (${(a.attempts || []).length})</h2>
            ${(a.attempts || []).length === 0 ? `<div class="text-sm text-muted">No attempts yet. Share the live quiz link!</div>` : `
              <div class="table-wrap">
                <table>
                  <thead><tr><th>Employee</th><th>Score</th><th>Receipt</th></tr></thead>
                  <tbody>
                    ${a.attempts.slice(0, 12).map((att) => `
                      <tr>
                        <td>
                          <div style="font-weight:600;color:#fff">${esc(att.employeeName)}</div>
                          <div class="text-sm text-muted">${fmtRelative(att.issuedAt)}</div>
                        </td>
                        <td><span class="badge ${att.passed ? 'badge-live' : 'badge-fail'}">${att.scorePercent}%</span></td>
                        <td><a href="/verify/${esc(att.receiptId)}" class="mono text-sm" data-nav="/verify/${esc(att.receiptId)}">${esc(att.receiptId)}</a></td>
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              </div>
            `}
          </div>
        ` : `
          <div class="card tilt-card" data-tilt-max="4">
            <h2 class="card-title mb-12">Tip: Use Claude MCP</h2>
            <p class="text-sm text-muted">Instead of typing manually, connect Claude to PolicyPass MCP and paste any policy PDF, email, or photo. Claude generates and publishes it straight here.</p>
            <a href="/connect" class="btn btn-secondary btn-sm" style="width:100%" data-nav="/connect">Open MCP Setup</a>
          </div>
        `}
      </div>
    </div>
  `;

  bind3DTilt(mainEl);

  mainEl.querySelector('#ed-copy-link')?.addEventListener('click', () => copyText(shareUrl, 'Quiz link copied!'));
  mainEl.querySelector('#ed-copy-nudge')?.addEventListener('click', async () => {
    try {
      const { overdue } = await api(`/api/assessments/${encodeURIComponent(editorDraft.id)}/overdue`);
      await copyText(overdue.reminderMessage, 'Slack/Email reminder nudge copied!');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
  mainEl.querySelector('#add-q-btn')?.addEventListener('click', () => {
    syncDraftFromDom();
    editorDraft.questions.push({ id: `Q-${Date.now()}`, prompt: '', options: ['', '', '', ''], correctIndex: 0, explanation: '' });
    paintEditor(isNew);
  });
  mainEl.querySelectorAll('[data-del-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      editorDraft.questions.splice(Number(btn.getAttribute('data-del-q')), 1);
      paintEditor(isNew);
    });
  });
  mainEl.querySelectorAll('[data-move-up]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      const idx = Number(btn.getAttribute('data-move-up'));
      if (idx > 0) {
        [editorDraft.questions[idx - 1], editorDraft.questions[idx]] = [editorDraft.questions[idx], editorDraft.questions[idx - 1]];
        paintEditor(isNew);
      }
    });
  });
  mainEl.querySelectorAll('[data-move-down]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      const idx = Number(btn.getAttribute('data-move-down'));
      if (idx < editorDraft.questions.length - 1) {
        [editorDraft.questions[idx], editorDraft.questions[idx + 1]] = [editorDraft.questions[idx + 1], editorDraft.questions[idx]];
        paintEditor(isNew);
      }
    });
  });
  mainEl.querySelectorAll('[data-add-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncDraftFromDom();
      editorDraft.questions[Number(btn.getAttribute('data-add-opt'))].options.push('');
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
    if (!editorDraft.title.trim()) return showToast('Please enter an assessment title.', 'error');
    const payload = {
      title: editorDraft.title,
      department: editorDraft.department,
      status: editorDraft.status,
      passingScore: editorDraft.passingScore,
      dueDate: editorDraft.dueDate,
      targetLearners: editorDraft.targetLearners,
      assignedEmails: editorDraft.assignedEmails,
      maxAttempts: editorDraft.maxAttempts,
      shuffleOptions: editorDraft.shuffleOptions,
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
        const res = await api(`/api/assessments/${encodeURIComponent(editorDraft.id)}`, { method: 'PUT', body: JSON.stringify(payload) });
        editorDraft = structuredClone(res.assessment);
        showToast(`Saved! Updated to v${editorDraft.version}.`, 'success');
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
    const startedAtMs = Date.now();

    // Deterministic per-session option shuffle (prevents "1=B, 2=C" answer key sharing!)
    const displayedOptions = a.questions.map((q) => {
      const entries = q.options.map((text, origIndex) => ({ text, origIndex }));
      if (a.shuffleOptions !== false) {
        for (let i = entries.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [entries[i], entries[j]] = [entries[j], entries[i]];
        }
      }
      return entries;
    });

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
              ${a.shuffleOptions !== false ? `<span class="badge badge-claude">Options Shuffled</span>` : ''}
              ${a.maxAttempts > 0 ? `<span class="badge badge-outdated">Max ${a.maxAttempts} tries</span>` : ''}
            </div>
            <h1 class="page-title">${esc(a.title)}</h1>
            <div class="policy-box">
              <strong style="color:#fff">Policy Summary:</strong><br/>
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
                  ${displayedOptions[qIdx].map((entry) => `
                    <label class="quiz-option ${answers[qIdx] === entry.origIndex ? 'selected' : ''}" data-q="${qIdx}" data-o="${entry.origIndex}">
                      <input type="radio" name="qz-q-${qIdx}" value="${entry.origIndex}" ${answers[qIdx] === entry.origIndex ? 'checked' : ''} />
                      <span>${esc(entry.text)}</span>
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
              Submit &amp; Mint SHA-256 Certificate
            </button>
            <p class="text-sm text-muted" style="text-align:center;margin-top:12px">
              Graded deterministically on PolicyPass servers with timestamped cryptographic proof · Zero AI inside.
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

        try {
          const res = await api(`/api/public/assessments/${encodeURIComponent(slug)}/submit`, {
            method: 'POST',
            body: JSON.stringify({
              employeeName,
              employeeEmail,
              department,
              answers: a.questions.map((_, idx) => (answers[idx] !== undefined ? answers[idx] : -1)),
              acknowledged,
              durationSec: Math.max(1, Math.round((Date.now() - startedAtMs) / 1000)),
            }),
          });
          paintResult(res.attempt);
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
            <div class="certificate tilt-card" data-tilt-max="5">
              <div class="cert-badge">✓ Verified Compliance Certificate</div>
              <div class="cert-name">${esc(attempt.employeeName)}</div>
              <p style="margin:0;color:var(--ink-secondary);font-size:15px">
                passed <strong style="color:#fff">${esc(attempt.assessmentTitle)}</strong> with a deterministic score of
                <strong style="color:var(--emerald)">${attempt.scorePercent}%</strong> (${attempt.correctCount}/${attempt.totalQuestions} correct).
              </p>

              <div class="cert-meta-grid">
                <div><div class="kpi-label">Work Email</div><div style="color:#fff">${esc(attempt.employeeEmail)}</div></div>
                <div><div class="kpi-label">Department</div><div style="color:#fff">${esc(attempt.department)}</div></div>
                <div><div class="kpi-label">Receipt ID</div><div class="mono" style="color:var(--cyan)"><strong>${esc(attempt.receiptId)}</strong></div></div>
                <div><div class="kpi-label">Issued At</div><div class="mono" style="color:#fff">${fmtUtc(attempt.issuedAt)}</div></div>
              </div>
              ${attempt.speedRunFlag ? `<div class="mt-12"><span class="badge badge-flag">⚡ Speed-Run Flag (${attempt.durationSec}s completion — flagged for auditor review)</span></div>` : ''}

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
              <p style="margin:6px 0 14px;color:var(--ink-secondary)">Required passing score is <strong style="color:#fff">${attempt.passingScore}%</strong>. Review the explanations below and try again.</p>
              <button class="btn btn-primary" id="retake-btn">Retake Quiz</button>
            </div>
          `}

          <div class="card mt-24 no-print">
            <h2 class="card-title mb-12">Question-by-Question Review</h2>
            ${attempt.breakdown.map((b, idx) => `
              <div class="quiz-question">
                <div class="flex-row mb-12">
                  <strong style="color:#fff">Q${idx + 1}. ${esc(b.prompt)}</strong>
                  <span class="spacer"></span>
                  <span class="badge ${b.isCorrect ? 'badge-live' : 'badge-fail'}">${b.isCorrect ? 'Correct' : 'Missed'}</span>
                </div>
                <div class="text-sm">
                  <div>Your answer: <strong style="color:#fff">${b.selectedIndex >= 0 ? esc(b.options[b.selectedIndex]) : 'No answer'}</strong></div>
                  ${!b.isCorrect ? `<div style="color:var(--emerald)">Correct answer: <strong>${esc(b.options[b.correctIndex])}</strong></div>` : ''}
                  ${b.explanation ? `<div class="text-muted mt-12">💡 ${esc(b.explanation)}</div>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
      bind3DTilt(mainEl);
      mainEl.querySelector('#copy-verify-btn')?.addEventListener('click', () => copyText(verifyUrl, 'Verify URL copied!'));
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
  }
}

// ==================== VIEW 4: 3D HOLOGRAPHIC RECEIPT VERIFICATION ====================
async function renderVerify(receiptId) {
  stopPolling();
  renderTopbar('', true);
  mainEl.innerHTML = `<div class="loading-state">Recomputing SHA-256 cryptographic proof…</div>`;

  try {
    const data = await api(`/api/verify/${encodeURIComponent(receiptId)}`);
    const r = data.receipt;

    mainEl.innerHTML = `
      <div class="container-narrow">
        <div class="certificate tilt-card" data-tilt-max="6">
          <div class="flex-row">
            <span class="cert-badge">${r.integrityValid ? '✓ Cryptographically Verified' : '⚠ Hash Mismatch'}</span>
            <span class="badge ${r.passed ? 'badge-live' : 'badge-fail'}">${r.passed ? 'PASSED' : 'FAILED'} · ${r.scorePercent}%</span>
            <span class="badge badge-mono">${r.isCurrentPolicyVersion ? 'Current Policy Version' : 'Earlier Policy Version'}</span>
          </div>

          <div class="cert-name">${esc(r.employeeName)}</div>
          <p style="margin:0;color:var(--ink-secondary);font-size:15px">
            ${esc(r.orgName)} — <strong style="color:#fff">${esc(r.assessmentTitle)}</strong>
          </p>

          <div class="cert-meta-grid">
            <div><div class="kpi-label">Receipt ID</div><div class="mono" style="color:var(--cyan)"><strong>${esc(r.receiptId)}</strong></div></div>
            <div><div class="kpi-label">Issued At</div><div class="mono" style="color:#fff">${fmtUtc(r.issuedAt)}</div></div>
            <div><div class="kpi-label">Work Email</div><div style="color:#fff">${esc(r.employeeEmail)}</div></div>
            <div><div class="kpi-label">Department</div><div style="color:#fff">${esc(r.department)}</div></div>
            <div><div class="kpi-label">Deterministic Score</div><div style="color:#fff">${r.correctCount}/${r.totalQuestions} (${r.scorePercent}% · pass ≥ ${r.passingScore}%)</div></div>
            <div><div class="kpi-label">Policy Version Hash</div><div class="mono" style="color:var(--cyan)">${esc(r.policyVersionHash)}</div></div>
          </div>

          <div class="cert-hash">
            <strong>Recomputed SHA-256 Proof Hash (${r.integrityValid ? 'MATCH ✓' : 'INVALID'}):</strong><br/>
            ${esc(r.receiptHash)}
          </div>

          <div class="flex-row mt-16 no-print">
            <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
            <a href="/" class="btn btn-secondary" data-nav="/">← Back to Dashboard</a>
          </div>
        </div>
      </div>
    `;
    bind3DTilt(mainEl);
  } catch (err) {
    mainEl.innerHTML = `
      <div class="container-narrow">
        <div class="error-box">Receipt not found: ${esc(err.message)}</div>
        <a href="/" class="btn btn-secondary" data-nav="/">← Back to Dashboard</a>
      </div>
    `;
  }
}

// ==================== VIEW 5: SOC 2 AUDIT PACK & MARKET DIFFICULTIES ====================
async function renderAudit() {
  stopPolling();
  renderTopbar('audit');
  mainEl.innerHTML = `<div class="loading-state">Assembling SOC 2 CC2/CC5 Audit Evidence Pack…</div>`;

  try {
    const pack = await api('/api/audit-pack');
    const ov = pack.overview;

    mainEl.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Audit Pack &amp; Real-World Pain Points</h1>
          <p class="page-subtitle">${esc(pack.controlMapping)} · Live roster-backed evidence showing the 6 real compliance &amp; MCP difficulties happening right now — solved with zero AI inside.</p>
        </div>
        <div class="flex-row no-print">
          <a href="${esc(exportUrl('/api/export/audit-pack.json'))}" class="btn btn-secondary btn-sm">↓ JSON Pack</a>
          <a href="${esc(exportUrl('/api/export/csv'))}" class="btn btn-secondary btn-sm">↓ CSV Trail</a>
          <button class="btn btn-primary btn-sm" onclick="window.print()">Print PDF Pack</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card tilt-card" data-tilt-max="7">
          <div class="kpi-label">Current-Ver Coverage</div>
          <div class="kpi-value emerald">${ov.rosterCoverageRate}%</div>
          <div class="kpi-hint">${ov.totalCertifiedCurrent}/${ov.totalRoster} assigned staff</div>
        </div>
        <div class="kpi-card tilt-card" data-tilt-max="7">
          <div class="kpi-label">Outdated Signatures</div>
          <div class="kpi-value" style="color:var(--amber)">${ov.totalOutdated}</div>
          <div class="kpi-hint">Must re-sign new hash</div>
        </div>
        <div class="kpi-card tilt-card" data-tilt-max="7">
          <div class="kpi-label">Pending (Missing)</div>
          <div class="kpi-value" style="color:var(--rose)">${ov.totalPending}</div>
          <div class="kpi-hint">Denominator gaps</div>
        </div>
        <div class="kpi-card tilt-card" data-tilt-max="7">
          <div class="kpi-label">Speed-Run Flags</div>
          <div class="kpi-value" style="color:#fdba74">${pack.flaggedSpeedRuns.length}</div>
          <div class="kpi-hint">&lt;12s completion watch</div>
        </div>
        <div class="kpi-card tilt-card" data-tilt-max="7">
          <div class="kpi-label">AI Risk / Spend</div>
          <div class="kpi-value emerald">$0.00</div>
          <div class="kpi-hint">100% deterministic</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Today's 6 Real-World Difficulties → How PolicyPass Solves Them</h2>
          <span class="badge badge-claude">2025–2026 Research</span>
        </div>
        <div class="pain-grid">
          ${pack.marketPainPoints.map((p) => `
            <div class="pain-card tilt-card" data-tilt-max="4">
              <span class="badge badge-mono">${esc(p.category)}</span>
              <div class="pain-title">${esc(p.difficulty)}</div>
              <div class="pain-problem"><strong>Difficulty Now:</strong> ${esc(p.problem)}</div>
              <div class="pain-solution"><strong>PolicyPass Fix:</strong> ${esc(p.solution)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="card">
        <h2 class="card-title mb-12">Policy-by-Policy Roster Gaps &amp; Auto-Generated Reminders</h2>
        ${pack.assessments.map((a) => `
          <div class="assessment-item" style="margin-bottom:14px">
            <div class="assessment-top">
              <div>
                <h3 class="assessment-title">${esc(a.title)} <span class="badge badge-mono">v${a.version} · ${esc(a.policyVersionHash.slice(0, 8))}</span></h3>
                <div class="gap-strip">
                  <span class="badge badge-live">${a.stats.roster.certifiedCount} Certified</span>
                  <span class="badge badge-outdated">${a.stats.roster.outdatedCount} Outdated</span>
                  <span class="badge badge-fail">${a.stats.roster.failedCount} Failed</span>
                  <span class="badge badge-pending">${a.stats.roster.pendingCount} Pending</span>
                </div>
              </div>
              <div class="flex-row no-print">
                <button class="btn btn-primary btn-sm" data-copy-rem="${esc(a.id)}">Copy Reminder Nudge</button>
                <a href="/edit/${esc(a.id)}" class="btn btn-secondary btn-sm" data-nav="/edit/${esc(a.id)}">Open Roster</a>
              </div>
            </div>
            <div class="reminder-box mt-12">${esc(a.reminderMessage)}</div>
          </div>
        `).join('')}
      </div>

      ${pack.flaggedSpeedRuns.length ? `
        <div class="card">
          <h2 class="card-title mb-12">⚡ Flagged Speed-Run Attempts (&lt;12 seconds)</h2>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Employee</th><th>Policy</th><th>Duration</th><th>Score</th><th>Receipt</th></tr></thead>
              <tbody>
                ${pack.flaggedSpeedRuns.map((f) => `
                  <tr>
                    <td><strong style="color:#fff">${esc(f.employeeName)}</strong><div class="text-sm text-muted">${esc(f.employeeEmail)}</div></td>
                    <td>${esc(f.assessmentTitle)}</td>
                    <td><span class="badge badge-flag">${f.durationSec}s</span></td>
                    <td>${f.scorePercent}%</td>
                    <td><a href="/verify/${esc(f.receiptId)}" class="mono" data-nav="/verify/${esc(f.receiptId)}">${esc(f.receiptId)}</a></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      ` : ''}
    `;

    bind3DTilt(mainEl);
    mainEl.querySelectorAll('[data-copy-rem]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = pack.assessments.find((x) => x.id === btn.getAttribute('data-copy-rem'));
        if (found) copyText(found.reminderMessage, 'Slack/Email reminder nudge copied!');
      });
    });
  } catch (err) {
    mainEl.innerHTML = `<div class="error-box">Failed to load Audit Pack: ${esc(err.message)}</div>`;
  }
}

// ==================== VIEW 6: CONNECT CLAUDE (MCP) ====================
async function renderConnect() {
  stopPolling();
  renderTopbar('connect');

  const [overview, mcpInfo] = await Promise.all([
    cachedOverview ? Promise.resolve(cachedOverview) : api('/api/overview'),
    api('/api/mcp-info'),
  ]);
  const mcpUrl = overview.mcpUrl;
  const desktopJson = JSON.stringify(
    { mcpServers: { policypass: { command: 'npx', args: ['-y', 'mcp-remote', mcpUrl] } } },
    null,
    2
  );

  const samplePrompt1 = `Here is our new Remote Work & Laptop Security Policy:\n"All laptops must use full-disk encryption and auto-lock after 5 minutes. Public Wi-Fi requires company VPN. Lost or stolen devices must be reported to #it-help within 1 hour."\n\nCreate a 3-question PolicyPass compliance quiz for Engineering with a 100% pass mark, due next Friday, and give me the live link.`;
  const samplePrompt2 = `Check my PolicyPass assessments and tell me who failed the Corporate Card & Expense Policy quiz and which question people miss the most.`;
  const samplePrompt3 = `Run PolicyPass Gap Radar (get_overdue_roster) on the Corporate Card & Expense Policy and give me the ready-to-paste Slack reminder for pending and outdated staff.`;

  mainEl.innerHTML = `
    <div class="container-narrow">
      <div class="page-header">
        <div>
          <h1 class="page-title">Connect PolicyPass to Claude (MCP)</h1>
          <p class="page-subtitle">Real stateless Streamable HTTP MCP endpoint. Zero AI keys inside PolicyPass — your customer's Claude plan does all the thinking.</p>
        </div>
      </div>

      <div class="card tilt-card" data-tilt-max="3">
        <div class="card-header">
          <h2 class="card-title">1. Your Live MCP Endpoint URL</h2>
          <span class="badge badge-live">Schema Hash: ${esc(mcpInfo.security?.toolSchemaHash || '')}</span>
        </div>
        <div class="flex-row mt-12">
          <code class="mcp-url-pill" style="flex:1">${esc(mcpUrl)}</code>
          <button class="btn btn-primary btn-sm" id="btn-copy-mcp">Copy URL</button>
        </div>
        <div class="gap-strip mt-12">
          <span class="badge badge-claude">${mcpInfo.security?.toolCount || 7} Lean Tools</span>
          <span class="badge badge-mono">Max Name: ${mcpInfo.security?.maxToolNameLength || 21}/64 chars ✓</span>
          <span class="badge badge-live">~${mcpInfo.security?.estimatedContextTokens || 1250} Context Tokens</span>
          <span class="badge badge-human">0 AI Keys Inside</span>
        </div>
      </div>

      <div class="card tilt-card" data-tilt-max="3">
        <h2 class="card-title">2. Connect in Claude.ai (30 Seconds)</h2>
        <ol class="text-sm" style="color:var(--ink-secondary);padding-left:18px;line-height:1.9">
          <li>Open <strong style="color:#fff">claude.ai</strong> → <strong style="color:#fff">Settings</strong> → <strong style="color:#fff">Connectors</strong>.</li>
          <li>Click <strong style="color:#fff">Add custom connector</strong>.</li>
          <li>Name it <code>PolicyPass</code> and paste the MCP URL above.</li>
          <li>No OAuth setup or API key needed for this demo workspace.</li>
        </ol>
      </div>

      <div class="card">
        <div class="card-header">
          <h2 class="card-title">3. Or Connect in Claude Desktop</h2>
          <button class="btn btn-secondary btn-sm" id="btn-copy-json">Copy JSON</button>
        </div>
        <p class="text-sm text-muted">Paste into <code>claude_desktop_config.json</code> and restart Claude Desktop:</p>
        <pre class="code-block">${esc(desktopJson)}</pre>
      </div>

      <div class="card">
        <h2 class="card-title mb-12">4. Try These Prompts in Claude</h2>
        <div class="prompt-card">
          <div class="flex-row mb-12">
            <strong style="color:#fff">Prompt A — Create a Live Quiz from Policy Text (or a Photo/PDF)</strong>
            <span class="spacer"></span>
            <button class="btn btn-secondary btn-sm" id="copy-p1">Copy</button>
          </div>
          <div style="white-space:pre-wrap;font-size:13px">${esc(samplePrompt1)}</div>
        </div>
        <div class="prompt-card">
          <div class="flex-row mb-12">
            <strong style="color:#fff">Prompt B — Two-Way Compliance Audit Check</strong>
            <span class="spacer"></span>
            <button class="btn btn-secondary btn-sm" id="copy-p2">Copy</button>
          </div>
          <div style="font-size:13px">${esc(samplePrompt2)}</div>
        </div>
        <div class="prompt-card">
          <div class="flex-row mb-12">
            <strong style="color:#fff">Prompt C — Roster Gap Radar &amp; Slack Reminder</strong>
            <span class="spacer"></span>
            <button class="btn btn-secondary btn-sm" id="copy-p3">Copy</button>
          </div>
          <div style="font-size:13px">${esc(samplePrompt3)}</div>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title mb-12">Exposed MCP Tools (7 Lean, Audit-Safe Actions)</h2>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Tool Name</th><th>What Claude Can Do</th></tr></thead>
            <tbody>
              <tr><td class="mono" style="color:var(--cyan)">create_assessment</td><td>Turn any pasted policy/SOP/photo into a live quiz &amp; sign-off URL</td></tr>
              <tr><td class="mono" style="color:var(--cyan)">list_assessments</td><td>See all policies, live pass rates, due dates, and links</td></tr>
              <tr><td class="mono" style="color:var(--cyan)">get_assessment</td><td>Inspect full questions, answer keys, version hash, and attempts</td></tr>
              <tr><td class="mono" style="color:var(--cyan)">update_assessment</td><td>Edit wording, pass mark, status, due date, roster, or questions (bumps hash)</td></tr>
              <tr><td class="mono" style="color:var(--cyan)">get_compliance_report</td><td>Pull hardest questions, passed learners, and failed learners</td></tr>
              <tr><td class="mono" style="color:var(--cyan)">get_overdue_roster</td><td>SOC 2 Gap Radar: list pending/outdated/failed staff + reminder nudge</td></tr>
              <tr><td class="mono" style="color:var(--cyan)">delete_assessment</td><td>Remove an assessment and its attempt history</td></tr>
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

  bind3DTilt(mainEl);
  mainEl.querySelector('#btn-copy-mcp').addEventListener('click', () => copyText(mcpUrl, 'MCP URL copied!'));
  mainEl.querySelector('#btn-copy-json').addEventListener('click', () => copyText(desktopJson, 'Claude Desktop config copied!'));
  mainEl.querySelector('#copy-p1').addEventListener('click', () => copyText(samplePrompt1, 'Prompt copied!'));
  mainEl.querySelector('#copy-p2').addEventListener('click', () => copyText(samplePrompt2, 'Prompt copied!'));
  mainEl.querySelector('#copy-p3').addEventListener('click', () => copyText(samplePrompt3, 'Prompt copied!'));
  mainEl.querySelector('#btn-reset-demo').addEventListener('click', async () => {
    if (!window.confirm('Reset workspace back to default sample data?')) return;
    await api('/api/reset-demo', { method: 'POST' });
    showToast('Demo data restored.', 'success');
    navigate('/');
  });
}

// ==================== ROUTER ====================
async function renderRoute() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);

  // Public routes (no login wall — matches Volopay PDF!)
  if (path.startsWith('/q/')) return renderQuiz(decodeURIComponent(path.slice(3)));
  if (path.startsWith('/verify/')) return renderVerify(decodeURIComponent(path.slice(8)));
  if (path === '/login') {
    const ok = await ensureAuthenticated();
    if (ok) {
      window.history.replaceState({}, '', '/');
      return renderDashboard();
    }
    return renderLogin();
  }

  // Protected admin workspace routes
  const authed = await ensureAuthenticated();
  if (!authed) {
    window.history.replaceState({}, '', '/login');
    return renderLogin();
  }

  if (path === '/' && params.get('edit')) {
    navigate(`/edit/${encodeURIComponent(params.get('edit'))}`);
    return;
  }

  if (path === '/') return renderDashboard();
  if (path === '/audit') return renderAudit();
  if (path === '/connect') return renderConnect();
  if (path.startsWith('/edit/')) return renderEditor(decodeURIComponent(path.slice(6)));
  return renderDashboard();
}

window.addEventListener('popstate', renderRoute);
renderRoute();
