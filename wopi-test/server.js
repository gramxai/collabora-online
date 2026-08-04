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
const COLLABORA_PUBLIC = process.env.COLLABORA_PUBLIC || 'http://localhost:9980';
// How coolwsd (inside Docker) reaches THIS server. Inside the container
// "localhost" is the container itself, so Docker Desktop's host alias is used.
const WOPI_PUBLIC = process.env.WOPI_PUBLIC || `http://host.docker.internal:${PORT}`;

const send = (res, code, body, headers = {}) => {
  res.writeHead(code, { 'Cache-Control': 'no-store', ...headers });
  res.end(body);
};
const sendJson = (res, code, obj) =>
  send(res, code, JSON.stringify(obj, null, 2), { 'Content-Type': 'application/json' });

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
          return `<li><a href="/edit/${encodeURIComponent(f)}">${f}</a> <small>${size} bytes</small></li>`;
        })
        .join('\n')
    : '<li><em>No files. Drop documents into wopi-test/files/ and reload.</em></li>';

  return `<!doctype html><meta charset="utf-8"><title>WOPI test host</title>
<style>
 body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:3rem auto;padding:0 1rem}
 li{margin:.4rem 0} small{color:#666} code{background:#f4f4f4;padding:.1rem .3rem;border-radius:3px}
</style>
<h1>WOPI test host</h1>
<p>Collabora: <code>${COLLABORA_PUBLIC}</code><br>
   This host, as coolwsd sees it: <code>${WOPI_PUBLIC}</code></p>
<h2>Documents</h2>
<ul>${rows}</ul>`;
}

function editorPage(name) {
  const wopiSrc = `${WOPI_PUBLIC}/wopi/files/${encodeURIComponent(name)}`;
  const src =
    `${COLLABORA_PUBLIC}/browser/dist/cool.html` +
    `?WOPISrc=${encodeURIComponent(wopiSrc)}&access_token=test-token&lang=en-US`;
  return `<!doctype html><meta charset="utf-8"><title>${name}</title>
<style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style>
<iframe src="${src}" allow="clipboard-read *; clipboard-write *"></iframe>`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = decodeURIComponent(url.pathname);

  if (p === '/' || p === '/index.html') {
    return send(res, 200, indexPage(), { 'Content-Type': 'text/html; charset=utf-8' });
  }

  if (p.startsWith('/edit/')) {
    const name = p.slice('/edit/'.length);
    if (!resolveFile(name) || !fs.existsSync(resolveFile(name))) return send(res, 404, 'no such file');
    return send(res, 200, editorPage(name), { 'Content-Type': 'text/html; charset=utf-8' });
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
        PostMessageOrigin: COLLABORA_PUBLIC,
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
});
