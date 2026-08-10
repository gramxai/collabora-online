#!/usr/bin/env node
// Minimal WOPI host for testing Collabora Online locally.
//
// NOT for production: there is no authentication -- any access_token is
// accepted, and every file in ./files is served to anyone who can reach the
// port. It exists so you can open a real document against a local coolwsd
// without standing up Nextcloud or oCIS first.
//
//   node server.js            # serves ./files on :8000
//   PORT=8001 node server.js
//
// Then open http://localhost:8000/ and pick a document.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 8000);
const FILES_DIR = path.join(__dirname, 'files');

// Where the browser reaches Collabora. Used to build the iframe URL.
// Online UI (:9980) vs root from-packages A/B (:9981).
const COLLABORA_PUBLIC = process.env.COLLABORA_PUBLIC || 'http://localhost:9980';
const COLLABORA_PACKAGES_PUBLIC =
  process.env.COLLABORA_PACKAGES_PUBLIC || 'http://localhost:9981';
const COLLABORA_SRC_PUBLIC = process.env.COLLABORA_SRC_PUBLIC || COLLABORA_PUBLIC;
// How coolwsd (inside Docker) reaches THIS server. Inside the container
// "localhost" is the container itself, so Docker Desktop's host alias is used.
const WOPI_PUBLIC = process.env.WOPI_PUBLIC || `http://host.docker.internal:${PORT}`;

// OpenAI-compatible Ask AI proxy (used by branding.js via postMessage bridge).
const GRAMX_AI_BASE_URL = (
  process.env.GRAMX_AI_BASE_URL || 'https://api.openai.com/v1'
).replace(/\/$/, '');
const GRAMX_AI_API_KEY = process.env.GRAMX_AI_API_KEY || '';
const GRAMX_AI_MODEL = process.env.GRAMX_AI_MODEL || 'gpt-4o-mini';

const send = (res, code, body, headers = {}) => {
  res.writeHead(code, { 'Cache-Control': 'no-store', ...headers });
  res.end(body);
};
const sendJson = (res, code, obj) =>
  send(res, code, JSON.stringify(obj, null, 2), { 'Content-Type': 'application/json' });

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

async function proxyChatCompletions(body) {
  if (!GRAMX_AI_API_KEY) {
    const err = new Error(
      'Set GRAMX_AI_API_KEY in the environment (see .env.example) and restart WOPI'
    );
    err.status = 503;
    throw err;
  }
  const model = GRAMX_AI_MODEL;
  const selection = String((body && body.selection) || '').trim();
  const prompt = String((body && body.prompt) || '').trim();
  const userContent = selection
    ? `${prompt || 'Review this selection.'}\n\n---\nSelected text:\n${selection}`
    : prompt || 'Hello';

  const upstream = await fetch(`${GRAMX_AI_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${GRAMX_AI_API_KEY}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: 'system',
          content:
            'You help reviewers comment on document selections. Reply with plain text only — no markdown fences.',
        },
        { role: 'user', content: userContent },
      ],
      temperature: 0.3,
    }),
  });

  const raw = await upstream.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }
  if (!upstream.ok) {
    const msg =
      (data && data.error && data.error.message) ||
      raw.slice(0, 400) ||
      `Upstream HTTP ${upstream.status}`;
    const err = new Error(msg);
    err.status = upstream.status;
    throw err;
  }
  const text =
    data &&
    data.choices &&
    data.choices[0] &&
    data.choices[0].message &&
    data.choices[0].message.content;
  if (!text) {
    const err = new Error('Empty model response');
    err.status = 502;
    throw err;
  }
  return { text: String(text).trim(), model };
}

// Reject anything that escapes FILES_DIR (path traversal via ../ or absolute).
function resolveFile(name) {
  const full = path.resolve(FILES_DIR, name);
  if (full !== FILES_DIR && !full.startsWith(FILES_DIR + path.sep)) return null;
  return full;
}

function listFiles() {
  try {
    return fs.readdirSync(FILES_DIR).filter((f) => !f.startsWith('.'));
  } catch {
    return [];
  }
}

function indexPage() {
  const files = listFiles();
  const rows = files.length
    ? files
        .map((f) => {
          const size = fs.statSync(path.join(FILES_DIR, f)).size;
          const enc = encodeURIComponent(f);
          return `<li><strong>${f}</strong> <small>${size} bytes</small><br>
            <a href="/edit/${enc}">online :9980</a>
            · <a href="/edit-packages/${enc}">packages :9981</a></li>`;
        })
        .join('\n')
    : '<li><em>No files. Drop documents into wopi-test/files/ and reload.</em></li>';

  return `<!doctype html><meta charset="utf-8"><title>WOPI test host</title>
<style>
 body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:3rem auto;padding:0 1rem}
 li{margin:.4rem 0} small{color:#666} code{background:#f4f4f4;padding:.1rem .3rem;border-radius:3px}
</style>
<h1>WOPI test host</h1>
<p>Online (from-source UI): <code>${COLLABORA_PUBLIC}</code><br>
   Packages (root branding): <code>${COLLABORA_PACKAGES_PUBLIC}</code><br>
   This host, as coolwsd sees it: <code>${WOPI_PUBLIC}</code></p>
<p>Ask AI proxy: model <code>${GRAMX_AI_MODEL}</code> via <code>${GRAMX_AI_BASE_URL}</code>
   ${GRAMX_AI_API_KEY ? '(key set)' : '(set <code>GRAMX_AI_API_KEY</code>)'}</p>
<h2>Documents</h2>
<ul>${rows}</ul>`;
}

function editorPage(name, collaboraUrl) {
  const wopiSrc = `${WOPI_PUBLIC}/wopi/files/${encodeURIComponent(name)}`;
  const src =
    `${collaboraUrl}/browser/dist/cool.html` +
    `?WOPISrc=${encodeURIComponent(wopiSrc)}&access_token=test-token&lang=en-US`;
  return `<!doctype html><meta charset="utf-8"><title>${name}</title>
<style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style>
<iframe id="collabora" src="${src}" allow="clipboard-read *; clipboard-write *"></iframe>
<script>
(function () {
  window.addEventListener('message', async function (ev) {
    var data = ev && ev.data;
    if (!data || data.source !== 'gramx-branding' || data.type !== 'gramx-ai-request') return;
    var frame = document.getElementById('collabora');
    var reply = function (payload) {
      if (frame && frame.contentWindow) frame.contentWindow.postMessage(payload, '*');
    };
    try {
      var res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data.payload || {}),
      });
      var json = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        reply({
          source: 'gramx-wopi',
          type: 'gramx-ai-response',
          id: data.id,
          ok: false,
          error: (json && json.error) || ('HTTP ' + res.status),
        });
        return;
      }
      reply({
        source: 'gramx-wopi',
        type: 'gramx-ai-response',
        id: data.id,
        ok: true,
        text: json.text || '',
        model: json.model || '',
      });
    } catch (err) {
      reply({
        source: 'gramx-wopi',
        type: 'gramx-ai-response',
        id: data.id,
        ok: false,
        error: (err && err.message) || String(err),
      });
    }
  });
})();
</script>`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = decodeURIComponent(url.pathname);

  if (p === '/' || p === '/index.html') {
    return send(res, 200, indexPage(), { 'Content-Type': 'text/html; charset=utf-8' });
  }

  if (p === '/api/ai/chat' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const out = await proxyChatCompletions(body);
      return sendJson(res, 200, out);
    } catch (e) {
      const status = e.status || 500;
      return sendJson(res, status, { error: e.message || String(e) });
    }
  }

  if (p === '/api/ai/chat' && req.method === 'OPTIONS') {
    return send(res, 204, '', {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
  }

  if (p.startsWith('/edit-src/')) {
    const name = p.slice('/edit-src/'.length);
    if (!resolveFile(name) || !fs.existsSync(resolveFile(name))) return send(res, 404, 'no such file');
    return send(res, 200, editorPage(name, COLLABORA_SRC_PUBLIC), {
      'Content-Type': 'text/html; charset=utf-8',
    });
  }

  if (p.startsWith('/edit-packages/')) {
    const name = p.slice('/edit-packages/'.length);
    if (!resolveFile(name) || !fs.existsSync(resolveFile(name))) return send(res, 404, 'no such file');
    return send(res, 200, editorPage(name, COLLABORA_PACKAGES_PUBLIC), {
      'Content-Type': 'text/html; charset=utf-8',
    });
  }

  if (p.startsWith('/edit/')) {
    const name = p.slice('/edit/'.length);
    if (!resolveFile(name) || !fs.existsSync(resolveFile(name))) return send(res, 404, 'no such file');
    return send(res, 200, editorPage(name, COLLABORA_PUBLIC), {
      'Content-Type': 'text/html; charset=utf-8',
    });
  }

  // ---- WOPI protocol ----
  // GET  /wopi/files/<id>           CheckFileInfo  -> metadata
  // GET  /wopi/files/<id>/contents  GetFile        -> bytes
  // POST /wopi/files/<id>/contents  PutFile        <- bytes
  const m = p.match(/^\/wopi\/files\/([^/]+)(\/contents)?$/);
  if (m) {
    const name = m[1];
    const isContents = Boolean(m[2]);
    const file = resolveFile(name);
    if (!file) return send(res, 400, 'bad name');

    if (!isContents && req.method === 'GET') {
      let st;
      try {
        st = fs.statSync(file);
      } catch {
        return send(res, 404, 'not found');
      }
      return sendJson(res, 200, {
        BaseFileName: name,
        Size: st.size,
        Version: String(st.mtimeMs),
        OwnerId: 'local',
        UserId: 'tester',
        UserFriendlyName: 'Local Tester',
        UserCanWrite: true,
        UserCanNotWriteRelative: true,
        SupportsUpdate: true,
        SupportsLocks: false,
        PostMessageOrigin: '*',
      });
    }

    if (isContents && req.method === 'GET') {
      try {
        return send(res, 200, fs.readFileSync(file), {
          'Content-Type': 'application/octet-stream',
        });
      } catch {
        return send(res, 404, 'not found');
      }
    }

    if (isContents && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const buf = Buffer.concat(chunks);
        fs.writeFileSync(file, buf);
        console.log(`[PutFile] saved ${name} (${buf.length} bytes)`);
        return sendJson(res, 200, { LastModifiedTime: new Date().toISOString() });
      });
      return;
    }
  }

  send(res, 404, 'not found');
});

fs.mkdirSync(FILES_DIR, { recursive: true });
server.listen(PORT, () => {
  console.log(`WOPI test host on http://localhost:${PORT}`);
  console.log(`  serving:        ${FILES_DIR}`);
  console.log(`  coolwsd sees:   ${WOPI_PUBLIC}`);
  console.log(`  collabora at:   ${COLLABORA_PUBLIC}`);
  console.log(
    `  Ask AI:         ${GRAMX_AI_BASE_URL} model=${GRAMX_AI_MODEL} key=${
      GRAMX_AI_API_KEY ? 'set' : 'MISSING'
    }`
  );
});
