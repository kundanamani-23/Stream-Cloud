require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');
const { exec } = require('child_process');

const { createProxyMiddleware } = require('http-proxy-middleware');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// ─── APOLLO ADMIN PROXY (Declared early to avoid body parsing issues) ─────────
const apolloProxy = createProxyMiddleware({
  target: `https://127.0.0.1:${process.env.APOLLO_HTTPS_PORT || 47984}`,
  secure: false,
  changeOrigin: true,
  pathRewrite: { '^/apollo-admin': '' },
  selfHandleResponse: true,
  on: {
    proxyRes: (proxyRes, req, res) => {
      delete proxyRes.headers['x-frame-options'];
      delete proxyRes.headers['content-security-policy'];
      if (proxyRes.headers.location) {
        let loc = proxyRes.headers.location;
        if (loc.startsWith('/')) {
          proxyRes.headers.location = '/apollo-admin' + loc;
        } else {
          const targetBase = `https://127.0.0.1:${process.env.APOLLO_HTTPS_PORT || 47984}`;
          if (loc.startsWith(targetBase)) proxyRes.headers.location = loc.replace(targetBase, '/apollo-admin');
        }
      }
      const contentType = proxyRes.headers['content-type'] || '';
      if (contentType.includes('text/html') || contentType.includes('application/javascript')) {
        let bodyBuffer = [];
        proxyRes.on('data', chunk => bodyBuffer.push(chunk));
        proxyRes.on('end', () => {
          let content = Buffer.concat(bodyBuffer).toString('utf8');
          const apolloPrefix = '/apollo-admin';
          const targets = ['/static/', '/api/config', '/api/docs', '/api/v1/', '/login'];
          targets.forEach(t => {
            const regex = new RegExp(`(?<=["'])${t.replace(/\//g, '\\/')}`, 'g');
            content = content.replace(regex, `${apolloPrefix}${t}`);
          });
          res.setHeader('Content-Type', contentType);
          res.removeHeader('Content-Length');
          res.end(content);
        });
      } else {
        proxyRes.pipe(res);
      }
    },
    proxyReq: (proxyReq, req, res) => {
      proxyReq.setHeader('Accept-Encoding', 'identity');
      proxyReq.setHeader('Referer', `https://127.0.0.1:${process.env.APOLLO_HTTPS_PORT || 47984}/`);
      proxyReq.setHeader('Origin', `https://127.0.0.1:${process.env.APOLLO_HTTPS_PORT || 47984}`);
    },
    error: (err, req, res) => {
      res.status(502).json({ error: 'Apollo Admin unreachable.', details: err.message });
    }
  }
});

// Proxy routes MUST come before body parsers
app.use('/apollo-admin', apolloProxy);

app.use(cors());
app.use(express.json());

// ─── State ────────────────────────────────────────────────────────────────────
const apolloState = {
  host: process.env.APOLLO_HOST || 'localhost',
  httpsPort: parseInt(process.env.APOLLO_HTTPS_PORT) || 47984,
  httpPort: parseInt(process.env.APOLLO_PORT) || 47989,
  adminUrl: `https://${process.env.APOLLO_HOST || 'localhost'}:${process.env.APOLLO_HTTPS_PORT || 47984}`,
  connected: false,
  info: null,
  streamSessions: [],
};
let sessionStore = {};

app.use(express.static(path.join(__dirname, '../public')));

// ─── WebSocket ────────────────────────────────────────────────────────────────

// ─── WebSocket ────────────────────────────────────────────────────────────────
function broadcast(data) {
  wss.clients.forEach((c) => {
    if (c.readyState === WebSocket.OPEN) c.send(JSON.stringify(data));
  });
}
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'welcome' }));
  if (apolloState.info) {
    ws.send(JSON.stringify({ type: 'apollo_info', info: apolloState.info, connected: apolloState.connected }));
  }
});

// ─── Apollo XML parser ────────────────────────────────────────────────────────
function parseXmlField(xml, tag) {
  const m = xml.match(new RegExp('<' + tag + '[^>]*>([^<]*)<\\/' + tag + '>'));
  return m ? m[1].trim() : null;
}

async function fetchApolloInfo() {
  return new Promise((resolve) => {
    const req = http.get(
      { host: apolloState.host, port: apolloState.httpPort, path: '/serverinfo', timeout: 4000 },
      (res) => {
        let raw = '';
        res.on('data', (d) => (raw += d));
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve({ ok: false });
          const info = {
            hostname:    parseXmlField(raw, 'hostname')    || 'Unknown Host',
            localIp:     parseXmlField(raw, 'LocalIP')     || apolloState.host,
            uniqueId:    parseXmlField(raw, 'uniqueid')    || '—',
            mac:         parseXmlField(raw, 'mac')         || '—',
            appVersion:  parseXmlField(raw, 'appversion')  || '—',
            gfeVersion:  parseXmlField(raw, 'GfeVersion')  || parseXmlField(raw, 'appversion') || '—',
            gpuModel:    parseXmlField(raw, 'gpu')         || parseXmlField(raw, 'GpuType') || 'Not reported',
            currentGame: parseXmlField(raw, 'currentgame') || '0',
            pairStatus:  parseXmlField(raw, 'PairStatus')  || '0',
            state:       parseXmlField(raw, 'state')       || 'SUNSHINE_SERVER_FREE',
            apiPort:     apolloState.httpPort,
            host:        apolloState.host,
            fetchedAt:   new Date().toISOString(),
          };
          resolve({ ok: true, info });
        });
      }
    );
    req.on('error', () => resolve({ ok: false }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
  });
}

async function pollApollo() {
  const result = await fetchApolloInfo();
  const wasConnected = apolloState.connected;
  apolloState.connected = result.ok;
  if (result.ok) {
    apolloState.info = result.info;
    broadcast({ type: 'apollo_info', info: apolloState.info, connected: true });
  } else if (wasConnected !== apolloState.connected) {
    broadcast({ type: 'apollo_status', connected: false });
  }
}
pollApollo();
setInterval(pollApollo, 8000);

// ─── Auth ─────────────────────────────────────────────────────────────────────
const USERS = {
  admin: { password: 'admin123', role: 'DevOps Engineer', avatar: 'AD' },
  user:  { password: 'user123',  role: 'Gamer',           avatar: 'US' },
};

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  const user = USERS[username];
  if (!user || user.password !== password)
    return res.status(401).json({ error: 'Invalid credentials' });
  const token = Buffer.from(username + ':' + Date.now()).toString('base64');
  sessionStore[token] = { username, role: user.role, avatar: user.avatar };
  res.json({ token, username, role: user.role, avatar: user.avatar });
});

app.post('/api/auth/logout', (req, res) => {
  delete sessionStore[req.headers['x-auth-token']];
  res.json({ ok: true });
});

function auth(req, res, next) {
  const token = req.headers['x-auth-token'];
  if (!token || !sessionStore[token]) return res.status(401).json({ error: 'Unauthorized' });
  req.user = sessionStore[token];
  next();
}

// ─── Apollo APIs ──────────────────────────────────────────────────────────────
app.get('/api/apollo/status', auth, (req, res) => {
  res.json({
    connected: apolloState.connected,
    host: apolloState.host,
    port: apolloState.httpPort,
    message: apolloState.connected
      ? 'Apollo reachable at ' + apolloState.host + ':' + apolloState.httpPort
      : 'Apollo not responding',
  });
});

app.get('/api/apollo/info', auth, async (req, res) => {
  const result = await fetchApolloInfo();
  if (!result.ok) return res.status(503).json({ connected: false, error: 'Apollo not reachable' });
  apolloState.connected = true;
  apolloState.info = result.info;
  res.json({ connected: true, info: result.info });
});

// ─── Streaming Sessions ───────────────────────────────────────────────────────
const RIGS = [
  { id: 'rig-1', name: 'RTX 4090 Rig',      gpu: 'RTX 4090', cpu: '16 vCPU', ram: '32 GiB', rate: '$1.20/hr' },
  { id: 'rig-2', name: 'RTX 3080 Platform', gpu: 'RTX 3080', cpu: '8 vCPU',  ram: '16 GiB', rate: '$0.85/hr' },
  { id: 'rig-3', name: 'GTX 1660 Lite',     gpu: 'GTX 1660', cpu: '4 vCPU',  ram: '8 GiB',  rate: '$0.40/hr' },
];
app.get('/api/rigs', auth, (req, res) => res.json(RIGS));

app.post('/api/sessions/launch', auth, (req, res) => {
  const { rigId, os, resolution, fps, location } = req.body;
  const rig = RIGS.find((r) => r.id === rigId) || RIGS[1];
  const session = {
    id: 'sess-' + Date.now(),
    rig, os: os || 'Windows 11 Pro',
    resolution: resolution || '1920x1080',
    fps: fps || 60, location: location || 'Local',
    status: 'starting', startedAt: new Date().toISOString(),
    user: req.user.username,
    moonlightDeepLink: 'moonlight://stream/' + apolloState.host,
    adminUrl: 'https://localhost',
  };
  apolloState.streamSessions.unshift(session);
  setTimeout(() => {
    const s = apolloState.streamSessions.find((x) => x.id === session.id);
    if (s) { s.status = 'active'; broadcast({ type: 'session_update', session: s }); }
  }, 2000);
  broadcast({ type: 'session_launched', session });
  res.json(session);
});

app.post('/api/sessions/:id/stop', auth, (req, res) => {
  const s = apolloState.streamSessions.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Not found' });
  s.status = 'stopped'; s.endedAt = new Date().toISOString();
  broadcast({ type: 'session_update', session: s });
  res.json(s);
});
app.get('/api/sessions', auth, (req, res) => res.json(apolloState.streamSessions));

// ─── Metrics ──────────────────────────────────────────────────────────────────
app.get('/api/metrics', auth, (req, res) => {
  const active = apolloState.streamSessions.filter((s) => s.status === 'active').length;
  // Create consistent but slightly changing metrics
  const pts = [];
  let base = 800 + (active > 0 ? 1200 : 0) + Math.random() * 500;
  for (let i = 0; i < 20; i++) { 
    base += (Math.random() - 0.48) * 300; 
    base = Math.max(0, Math.min(3600, base)); 
    pts.push(Math.round(base)); 
  }
  
  res.json({
    activeStreams: active, 
    totalSessions: apolloState.streamSessions.length,
    bitrate: active > 0 ? (35 + Math.random() * 15).toFixed(1) + ' Mbps' : '0.0 Mbps',
    latency: active > 0 ? (3 + Math.random() * 4).toFixed(0) + ' ms' : '--',
    apolloOnline: apolloState.connected, 
    uptime: Math.floor(process.uptime()), 
    networkPoints: pts,
  });
});

// ─── Settings API ───────────────────────────────────────────────────────────
app.post('/api/settings/update', auth, (req, res) => {
  const { host, httpPort, httpsPort } = req.body;
  if (host) apolloState.host = host;
  if (httpPort) apolloState.httpPort = parseInt(httpPort);
  if (httpsPort) apolloState.httpsPort = parseInt(httpsPort);
  
  console.log(`[Config] Apollo Host updated to: ${apolloState.host}:${apolloState.httpPort}`);
  // Force immediate re-poll
  pollApollo();
  res.json({ ok: true, host: apolloState.host, httpPort: apolloState.httpPort });
});

// ─── Launch Apollo App ──────────────────────────────────────────────────────
app.post('/api/apollo/launch', auth, (req, res) => {
  const apolloStartPath = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Apollo';
  
  // Attempt to use 'start' command on Windows to run the folder or shortcut
  // We check for exact folder or a .lnk file.
  const command = `start "" "${apolloStartPath}"`;
  
  console.log(`[Apollo] Attempting to launch application: ${apolloStartPath}`);
  
  exec(command, (err) => {
    if (err) {
      console.error(`[Error] Failed to launch Apollo: ${err.message}`);
      return res.status(500).json({ error: 'Failed to launch Apollo. Path might be incorrect or access denied.' });
    }
    console.log('[Apollo] Launch command executed.');
    res.json({ ok: true, message: 'Launch command sent successfully.' });
  });
});

// ─── Moonlight deep-link ──────────────────────────────────────────────────────
app.get('/connect', (req, res) => res.redirect('moonlight://stream/localhost'));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '../public/index.html')));

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('\n\uD83C\uDF19  Moonlight Apollo Portal \u2192 http://localhost:' + PORT);
  console.log('\uD83D\uDCE1  Probing Apollo at ' + apolloState.host + ':' + apolloState.httpPort + '\n');
});
