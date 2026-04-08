/* ═══════════════════════════════════════════
   MoonStream — Frontend Application Logic
═══════════════════════════════════════════ */

'use strict';

// ─── State ──────────────────────────────────────────
const state = {
  token: null,
  user: null,
  currentSection: 'dashboard',
  metrics: null,
  sessions: [],
  ws: null,
  chartPoints: Array(20).fill(0),
  chartCtx: null,
  metricsInterval: null,
  uptimeInterval: null,
};

// ─── Helpers ─────────────────────────────────────────
const API_BASE = location.hostname === 'localhost'
  ? ''
  : 'https://stream-cloud-production-51b2.up.railway.app';

function api(path, opts = {}) {
  return fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      'x-auth-token': state.token || '',
      ...opts.headers
    },
    ...opts,
  }).then(async (r) => {
    if (!r.ok) throw await r.json();
    return r.json();
  });
}

function toast(msg, type = 'info', icon = '') {
  const tc = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `${icon ? `<span>${icon}</span>` : ''}<span>${msg}</span>`;
  tc.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

// ─── Login ────────────────────────────────────────────
async function doLogin() {
  const username = document.getElementById('inp-user').value.trim();
  const password = document.getElementById('inp-pass').value;
  const errEl    = document.getElementById('login-error');
  const btn      = document.getElementById('btn-login');

  if (!username || !password) { errEl.textContent = 'Please enter username and password.'; errEl.classList.remove('hidden'); return; }

  btn.textContent = 'Authenticating…';
  btn.disabled = true;
  errEl.classList.add('hidden');

  try {
    const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    state.token = data.token;
    state.user  = data;
    bootApp(data);
  } catch (e) {
    errEl.textContent = 'Invalid credentials. Use admin / admin123';
    errEl.classList.remove('hidden');
  } finally {
    btn.innerHTML = '<span>Secure Login</span><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12h14M12 5l7 7-7 7"/></svg>';
    btn.disabled = false;
  }
}

// Enter key on login
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && document.getElementById('page-login').classList.contains('active')) doLogin();
});

// ─── Boot App ─────────────────────────────────────────
function bootApp(user) {
  // Flip pages
  document.getElementById('page-login').classList.remove('active');
  document.getElementById('page-app').classList.add('active');

  // Fill user info
  document.getElementById('sidebar-username').textContent = user.username.charAt(0).toUpperCase() + user.username.slice(1) + ' User';
  document.getElementById('sidebar-role').textContent     = user.role;
  document.getElementById('sidebar-avatar').textContent   = user.avatar;

  // Connect WebSocket
  connectWS();

  // Load initial data
  showPage('dashboard');
  refreshMetrics();
  checkApolloStatus();
  loadApolloInfo();

  // Poll metrics every 8s
  state.metricsInterval = setInterval(refreshMetrics, 8000);

  // Uptime counter on settings page
  let uptimeBase = Date.now();
  state.uptimeInterval = setInterval(() => {
    const el = document.getElementById('uptime-val');
    if (el && state.metrics) {
      const secs = state.metrics.uptime + Math.round((Date.now() - uptimeBase) / 1000);
      el.textContent = formatUptime(secs);
    }
  }, 1000);
}

function formatUptime(s) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}h ${m}m ${sec}s`;
}

// ─── Logout ───────────────────────────────────────────
async function doLogout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) { /* ignore */ }
  clearInterval(state.metricsInterval);
  clearInterval(state.uptimeInterval);
  if (state.ws) state.ws.close();
  state.token = null; state.user = null;
  document.getElementById('page-app').classList.remove('active');
  document.getElementById('page-login').classList.add('active');
  document.getElementById('inp-pass').value = '';
}

// ─── Navigation ───────────────────────────────────────
function showPage(name) {
  state.currentSection = name;
  
  // Clear all
  document.querySelectorAll('.content-section').forEach((s) => {
    s.classList.remove('active');
    s.style.display = 'none'; // Forced hide
  });
  document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));

  // Show selected
  const el = document.getElementById(`sec-${name}`);
  if (el) {
    el.classList.add('active');
    el.style.display = 'flex'; // Forced show
  }
  const navEl = document.getElementById(`nav-${name}`);
  if (navEl) navEl.classList.add('active');

  if (name === 'sessions') {
    loadSessions();
    if (state.sessionsInterval) clearInterval(state.sessionsInterval);
    state.sessionsInterval = setInterval(() => {
      const hasStarting = state.sessions.some(s => s.status === 'starting');
      if (hasStarting && state.currentSection === 'sessions') loadSessions();
      else if (!hasStarting) clearInterval(state.sessionsInterval);
    }, 1000);
  }
  if (name === 'streaming') { checkApolloStatus(); loadApolloInfo(); }
  
  if (name === 'admin') {
    const frame = document.getElementById('apollo-admin-frame');
    const loader = document.querySelector('.frame-loader');
    const btn    = document.getElementById('btn-launch-apollo');
    const title  = document.getElementById('admin-loader-title');
    const sub    = document.getElementById('admin-loader-sub');
    const redir  = document.getElementById('btn-redir-admin');

    if (frame) {
      loader.style.display = 'flex';
      loader.classList.remove('error');
      btn.classList.add('hidden');
      frame.src = 'about:blank';
      
      api('/api/apollo/status').then(data => {
        if (redir) {
          redir.onclick = () => window.open(`https://${data.host}:${data.port === 47989 ? 47990 : data.port}`, '_blank');
        }
        if (data.connected) {
          frame.src = '/apollo-admin/';
          frame.onload = () => { loader.style.display = 'none'; };
        } else {
          loader.classList.add('error');
          title.textContent = 'Apollo Admin Unreachable';
          sub.textContent = 'Apollo/Sunshine node at ' + data.host + ' is not responding.';
          btn.classList.remove('hidden');
        }
      }).catch(() => {
        loader.classList.add('error');
        btn.classList.remove('hidden');
      });
    }
  }
}

// ─── Launch Desktop Apollo App ────────────────────────
async function launchApolloApp() {
  const btn = document.getElementById('btn-launch-apollo');
  btn.disabled = true;
  btn.textContent = '⏳ Launching...';

  try {
    await api('/api/apollo/launch', { method: 'POST' });
    toast('Launch command sent to host machine. Refreshing in 6s.', 'success', '🚀');
    setTimeout(() => { showPage('admin'); }, 6000);
  } catch (e) {
    toast('Failed to launch Apollo: ' + (e.error || 'Check path in index.js'), 'error', '❌');
    btn.disabled = false;
    btn.textContent = '🚀 Launch Apollo Application';
  }
}

// ─── WebSocket ────────────────────────────────────────
function connectWS() {
  const wsUrl = location.hostname === 'localhost'
    ? `ws://${location.host}`
    : `wss://stream-cloud-production-51b2.up.railway.app`;

  state.ws = new WebSocket(wsUrl);

  state.ws.onopen = () => {
    document.getElementById('ws-status-val').textContent = 'Connected ✓';
    document.getElementById('ws-status-val').style.color = 'var(--green)';
  };

  state.ws.onclose = () => {
    document.getElementById('ws-status-val').textContent = 'Disconnected';
    document.getElementById('ws-status-val').style.color = 'var(--red)';
    setTimeout(connectWS, 5000);
  };

  state.ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'apollo_status') updateApolloIndicators(msg.connected);
    if (msg.type === 'apollo_info') { 
      updateApolloIndicators(msg.connected); 
      renderApolloProof(msg.info); 
    }
    if (msg.type === 'session_launched' || msg.type === 'session_update') {
      toast(
        `Session ${msg.session.id.slice(-8)}: ${msg.session.status}`,
        msg.session.status === 'active' ? 'success' : 'info',
        msg.session.status === 'active' ? '🟢' : '🔵'
      );
      if (state.currentSection === 'sessions') loadSessions();
      refreshMetrics();
    }
  };
}

// ─── Apollo Status ────────────────────────────────────
async function checkApolloStatus() {
  try {
    const data = await api('/api/apollo/status');
    updateApolloIndicators(data.connected, data.message);

    const el = document.getElementById('apollo-connect-status');
    if (el) {
      el.className = `connect-status ${data.connected ? 'online' : 'offline'}`;
      el.textContent = data.connected ? `Apollo Online — ${data.host}:${data.port}` : data.message;
    }
  } catch (_) { updateApolloIndicators(false); }
}

function updateApolloIndicators(online, msg) {
  const cls  = online ? 'online' : 'offline';
  const text = online ? 'Apollo Online' : 'Apollo Offline';

  ['dot-sidebar', 'dot-header'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) { el.className = `status-dot ${cls}`; }
  });
  ['apollo-status-text', 'apollo-pill-text'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  });
}

// ─── Load Real Apollo Info (proof of integration) ──────
async function loadApolloInfo() {
  try {
    const data = await api('/api/apollo/info');
    updateApolloIndicators(data.connected);
    if (data.info) renderApolloProof(data.info);
    else renderApolloProofOffline();
  } catch (e) {
    renderApolloProofOffline();
  }
}

function renderApolloProof(info) {
  if (!info) return renderApolloProofOffline();

  const stateLabel = (info.state || '').includes('FREE') ? '🟢 Idle / Ready' : '🔴 In Session';
  const paired     = info.pairStatus === '1' ? '✅ Paired' : '⏳ Not Paired';
  const fetchTime  = info.fetchedAt ? new Date(info.fetchedAt).toLocaleTimeString() : '—';

  const html = `
    <div class="proof-grid">
      <div class="proof-item">
        <div class="proof-item-label">💻 PC Hostname</div>
        <div class="proof-item-value highlight">${info.hostname}</div>
      </div>
      <div class="proof-item">
        <div class="proof-item-label">🌐 Local IP</div>
        <div class="proof-item-value">${info.localIp}</div>
      </div>
      <div class="proof-item">
        <div class="proof-item-label">📡 API Endpoint</div>
        <div class="proof-item-value mono">${info.host}:${info.apiPort}</div>
      </div>
      <div class="proof-item">
        <div class="proof-item-label">🎮 Server State</div>
        <div class="proof-item-value">${stateLabel}</div>
      </div>
      <div class="proof-item">
        <div class="proof-item-label">🔗 Pair Status</div>
        <div class="proof-item-value">${paired}</div>
      </div>
      <div class="proof-item">
        <div class="proof-item-label">ℹ️ Apollo Version</div>
        <div class="proof-item-value">${info.appVersion}</div>
      </div>
      ${info.gpuModel && info.gpuModel !== 'Not reported' ? `
      <div class="proof-item span2">
        <div class="proof-item-label">🖥️ GPU</div>
        <div class="proof-item-value">${info.gpuModel}</div>
      </div>` : ''}
      <div class="proof-item span2">
        <div class="proof-item-label">🔑 Machine ID (unique)</div>
        <div class="proof-item-value mono">${info.uniqueId}</div>
      </div>
    </div>
    <div class="proof-timestamp">✅ Data fetched at <span>${fetchTime}</span> directly from Apollo's <code>/serverinfo</code> API</div>
  `;

  const dashBody   = document.getElementById('apollo-proof-body');
  const streamBody = document.getElementById('streaming-apollo-info');
  if (dashBody)   dashBody.innerHTML   = html;
  if (streamBody) streamBody.innerHTML = renderMiniProof(info);

  // Update streaming page status pill
  const el = document.getElementById('apollo-connect-status');
  if (el) {
    el.className = 'connect-status online';
    el.textContent = 'Apollo Online — ' + info.hostname + ' (' + info.localIp + ')';
  }
}

function renderMiniProof(info) {
  const paired = info.pairStatus === '1' ? '✅ Paired' : '⏳ Not Paired';
  const state  = (info.state || '').includes('FREE') ? 'Ready' : 'Streaming';
  return `
    <div class="proof-mini-grid">
      <div class="proof-mini-row"><span class="proof-mini-key">💻 Hostname</span><span class="proof-mini-val">${info.hostname}</span></div>
      <div class="proof-mini-row"><span class="proof-mini-key">🌐 Local IP</span><span class="proof-mini-val">${info.localIp}</span></div>
      <div class="proof-mini-row"><span class="proof-mini-key">🔗 Pair Status</span><span class="proof-mini-val">${paired}</span></div>
      <div class="proof-mini-row"><span class="proof-mini-key">🎮 State</span><span class="proof-mini-val">${state}</span></div>
      <div class="proof-mini-row"><span class="proof-mini-key">ℹ️ Version</span><span class="proof-mini-val">${info.appVersion}</span></div>
    </div>
  `;
}

function renderApolloProofOffline() {
  const html = `
    <div class="proof-offline">
      <div class="proof-offline-icon">⚠️</div>
      <h4>Apollo Not Reachable</h4>
      <p>Make sure <strong>Sunshine / Apollo</strong> is running on your PC.<br>
      Checking <code>localhost:47989/serverinfo</code></p>
    </div>`;
  const dashBody   = document.getElementById('apollo-proof-body');
  const streamBody = document.getElementById('streaming-apollo-info');
  if (dashBody)   dashBody.innerHTML   = html;
  if (streamBody) streamBody.innerHTML = html;
  updateApolloIndicators(false);
}


// ─── Metrics ──────────────────────────────────────────
async function refreshMetrics() {
  if (!state.token) return;
  try {
    const m = await api('/api/metrics');
    state.metrics = m;

    setText('val-streams', m.activeStreams);
    setText('val-bitrate', m.bitrate);
    setText('val-latency', m.latency);
    setText('val-sessions', m.totalSessions);
    setText('foot-streams', m.activeStreams > 0 ? `${m.activeStreams} active` : 'No active sessions');
    updateApolloIndicators(m.apolloOnline);

    // Update chart
    state.chartPoints = m.networkPoints;
    drawChart();

    // Update recent sessions
    const sessions = await api('/api/sessions');
    state.sessions = sessions;
    renderRecentSessions(sessions.slice(0, 4));
  } catch (_) { /* silent */ }
}

function setText(id, val) {
  const el = document.getElementById(id);
  if (el) el.textContent = val;
}

// ─── Canvas Chart ─────────────────────────────────────
function drawChart() {
  const canvas = document.getElementById('network-chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.offsetWidth, H = 200;
  canvas.width = W; canvas.height = H;

  ctx.clearRect(0, 0, W, H);

  const pts = state.chartPoints;
  const max = 3600;
  const pad = { t: 16, b: 32, l: 48, r: 16 };
  const cW = W - pad.l - pad.r;
  const cH = H - pad.t - pad.b;

  // Grid lines
  ctx.strokeStyle = 'rgba(99,102,241,0.08)';
  ctx.lineWidth = 1;
  [0, 0.25, 0.5, 0.75, 1].forEach((frac) => {
    const y = pad.t + cH * frac;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillStyle = 'rgba(148,163,200,0.4)';
    ctx.font = '10px Inter';
    ctx.fillText(Math.round(max * (1 - frac)), 4, y + 4);
  });

  if (!pts || pts.length < 2) return;

  const xStep = cW / (pts.length - 1);
  const coords = pts.map((v, i) => ({ x: pad.l + i * xStep, y: pad.t + cH * (1 - v / max) }));

  // Fill gradient
  const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + cH);
  grad.addColorStop(0, 'rgba(99,102,241,0.35)');
  grad.addColorStop(1, 'rgba(99,102,241,0.01)');

  ctx.beginPath();
  ctx.moveTo(coords[0].x, coords[0].y);
  for (let i = 1; i < coords.length; i++) {
    const cp = coords[i - 1], c = coords[i];
    const mx = (cp.x + c.x) / 2;
    ctx.bezierCurveTo(mx, cp.y, mx, c.y, c.x, c.y);
  }
  ctx.lineTo(coords[coords.length - 1].x, pad.t + cH);
  ctx.lineTo(coords[0].x, pad.t + cH);
  ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();

  // Line
  ctx.beginPath();
  ctx.moveTo(coords[0].x, coords[0].y);
  for (let i = 1; i < coords.length; i++) {
    const cp = coords[i - 1], c = coords[i];
    const mx = (cp.x + c.x) / 2;
    ctx.bezierCurveTo(mx, cp.y, mx, c.y, c.x, c.y);
  }
  ctx.strokeStyle = '#818cf8'; ctx.lineWidth = 2.5;
  ctx.shadowColor = '#6366f1'; ctx.shadowBlur = 8;
  ctx.stroke(); ctx.shadowBlur = 0;

  // Dot at end
  const last = coords[coords.length - 1];
  ctx.beginPath(); ctx.arc(last.x, last.y, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#a78bfa'; ctx.fill();
  ctx.beginPath(); ctx.arc(last.x, last.y, 3, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill();
}

// ─── Recent Sessions ──────────────────────────────────
function renderRecentSessions(sessions) {
  const el = document.getElementById('recent-sessions-list');
  if (!el) return;
  if (!sessions.length) { el.innerHTML = '<div class="empty-state">No sessions yet</div>'; return; }
  el.innerHTML = sessions.map((s) => `
    <div class="recent-item">
      <div>
        <div class="ri-name">${s.rig?.name || 'Cloud Rig'}</div>
        <div class="ri-sub">${s.os} · ${timeSince(s.startedAt)}</div>
      </div>
      <span class="status-pill ${s.status}">${s.status}</span>
    </div>`).join('');
}

function timeSince(iso) {
  const d = (Date.now() - new Date(iso)) / 1000;
  if (d < 60) return `${Math.round(d)}s ago`;
  if (d < 3600) return `${Math.round(d / 60)}m ago`;
  return `${Math.round(d / 3600)}h ago`;
}

// ─── Launch Session ───────────────────────────────────
async function launchSession() {
  const btn = document.getElementById('btn-launch');
  btn.disabled = true;
  btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="animation:spin 1s linear infinite"><path d="M12 2a10 10 0 1 0 10 10"/></svg> Launching…';

  const rigId      = document.getElementById('sel-rig').value;
  const os         = document.getElementById('sel-os').value;
  const resolution = document.getElementById('sel-res').value;
  const fps        = document.getElementById('sel-fps').value;
  const location   = document.getElementById('sel-loc').value;

  try {
    const session = await api('/api/sessions/launch', {
      method: 'POST',
      body: JSON.stringify({ rigId, os, resolution, fps, location }),
    });
    toast(`Rig launched! Session ${session.id.slice(-8)} is starting…`, 'success', '🚀');
    state.sessions.unshift(session);
  } catch (e) {
    toast('Failed to launch session. Check Apollo connection.', 'error', '❌');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg> Launch Cloud Rig';
  }
}

// ─── Load Sessions ────────────────────────────────────
async function loadSessions() {
  try {
    const sessions = await api('/api/sessions');
    state.sessions = sessions;
    renderSessionsTable(sessions);
  } catch (_) { /* silent */ }
}

function renderSessionsTable(sessions) {
  const wrap = document.getElementById('sessions-table-wrap');
  if (!sessions.length) {
    wrap.innerHTML = '<div class="empty-state big">No sessions launched yet.<br>Go to <strong>Apollo Streaming</strong> and launch a rig.</div>';
    return;
  }
  wrap.innerHTML = `
    <table class="sessions-table">
      <thead>
        <tr>
          <th>Session ID</th>
          <th>Rig</th>
          <th>OS</th>
          <th>Resolution / FPS</th>
          <th>Location</th>
          <th>Started</th>
          <th>Status</th>
          <th>Action</th>
        </tr>
      </thead>
    <tbody>
        ${sessions.map((s) => `
          <tr id="tr-${s.id}">
            <td><code style="color:var(--violet);font-size:12px">${s.id.slice(-12)}</code></td>
            <td>${s.rig?.name || '—'}</td>
            <td>${s.os}</td>
            <td>${s.resolution} / ${s.fps}</td>
            <td>${s.location}</td>
            <td>${timeSince(s.startedAt)}</td>
            <td>
              <span class="status-pill ${s.status}">${s.status}</span>
              ${s.status === 'starting' ? `
                <div class="session-log-inline">
                  ${getVirtualLog(s.id).map(l => `<div class="session-log-line"><span>[${l.time}]</span> ${l.msg}</div>`).join('')}
                </div>` : ''}
            </td>
            <td>
              ${s.status !== 'stopped'
                ? `<button class="btn-stop" onclick="stopSession('${s.id}')">Stop</button>`
                : '<span style="color:var(--text-3);font-size:12px">—</span>'}
            </td>
          </tr>`).join('')}
      </tbody>
    </table>`;
}

function getVirtualLog(id) {
  const steps = [
    'Initializing cloud rig hypervisor...',
    'Allocating ' + (Math.random() > 0.5 ? 'RTX Series' : 'GPU') + ' resources...',
    'Booting OS guest kernel...',
    'Waiting for Moonlight/Apollo handshake...',
    'Ready for streaming connection.'
  ];
  // Calculate how many steps to show based on time since start
  const sess = state.sessions.find(s => s.id === id);
  if (!sess) return [];
  const elapsed = (Date.now() - new Date(sess.startedAt)) / 1000;
  const count = Math.min(steps.length, Math.floor(elapsed / 0.5) + 1);
  return steps.slice(0, count).map((msg, i) => ({ 
    time: '+' + (i * 0.4).toFixed(1) + 's',
    msg 
  }));
}

async function stopSession(id) {
  try {
    await api(`/api/sessions/${id}/stop`, { method: 'POST' });
    toast('Session stopped.', 'info', '⏹️');
    loadSessions();
    refreshMetrics();
  } catch (_) {
    toast('Failed to stop session.', 'error', '❌');
  }
}

// ─── Moonlight Deep-link ──────────────────────────────
function openMoonlight() {
  // Attempt the moonlight:// deep link; fallback to a toast
  const a = document.createElement('a');
  a.href = '/connect';
  a.target = '_blank';
  a.click();
  toast('Opening Moonlight client… If nothing happens, ensure Moonlight is installed.', 'info', '🌙');
}

function quickConnectMoonlight() {
  showPage('streaming');
  setTimeout(() => openMoonlight(), 200);
}

// ─── Settings ─────────────────────────────────────────
async function saveSettings() {
  const host      = document.getElementById('set-host').value.trim();
  const httpPort  = document.getElementById('set-port').value;
  const httpsPort = document.getElementById('set-https').value;
  const res       = document.getElementById('settings-result');

  res.className = 'settings-result info';
  res.textContent = '⏳ Updating configuration and testing connection…';
  res.classList.remove('hidden');

  try {
    // 1. Update on backend
    await api('/api/settings/update', { 
      method: 'POST', 
      body: JSON.stringify({ host, httpPort, httpsPort }) 
    });

    // 2. Test status
    const data = await api('/api/apollo/status');
    res.className = 'settings-result ' + (data.connected ? 'success' : 'error');
    res.textContent = data.connected
      ? `✓ Apollo reachable at ${data.host}:${data.port}`
      : '✗ Config saved, but Apollo is not responding — ensure Sunshine/Apollo service is running';
    
    updateApolloIndicators(data.connected, data.message);
    
    if (data.connected) {
      toast('Settings saved and verified!', 'success', '⚙️');
      loadApolloInfo();
    }
  } catch (e) {
    res.className = 'settings-result error';
    res.textContent = '✗ Failed to update settings: ' + (e.error || 'Connection failed');
    toast('Settings update failed.', 'error', '❌');
  }
}

// ─── Spin animation ───────────────────────────────────
const spinStyle = document.createElement('style');
spinStyle.textContent = '@keyframes spin { to { transform: rotate(360deg); } }';
document.head.appendChild(spinStyle);

// ─── Window resize → redraw chart ────────────────────
window.addEventListener('resize', () => { if (state.chartPoints.length) drawChart(); });
