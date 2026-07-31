import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3200);
const COLLABORA_PUBLIC_URL = (process.env.COLLABORA_PUBLIC_URL || 'http://localhost:19980').replace(
  /\/$/,
  '',
);
const COLLABORA_INTERNAL_URL = (
  process.env.COLLABORA_INTERNAL_URL || 'http://collabora:9980'
).replace(/\/$/, '');
const WOPI_HOST_URL = (process.env.WOPI_HOST_URL || `http://wopi-demo:${PORT}`).replace(/\/$/, '');
const WOPI_PUBLIC_URL = (process.env.WOPI_PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

const AI_API_URL = (process.env.AI_API_URL || '').replace(/\/$/, '');
const AI_API_KEY = process.env.AI_API_KEY || '';
const AI_MODEL = process.env.AI_MODEL || 'gpt-4o-mini';

// Drop files here on the host (docker volume) — no rebuild needed.
const DOCS_DIR = process.env.WOPI_DOCS_DIR || path.join(__dirname, '..', 'test-docs');
const SAMPLES_DIR = path.join(__dirname, 'samples');
const DEFAULT_FILE = process.env.WOPI_SAMPLE || 'lease-agreement.docx';
const USER_COUNT = Math.min(20, Math.max(1, Number(process.env.WOPI_USER_COUNT || 10)));

const DOCX_RE = /\.docx$/i;

/** Fixed POC users for multi-user / RAM testing (Collabora CheckFileInfo identity). */
function listUsers() {
  const colors = [
    '#1a73e8', '#188038', '#c5221f', '#f9ab00', '#9334e6',
    '#007b83', '#e37400', '#d93025', '#1967d2', '#137333',
  ];
  const out = [];
  for (let i = 1; i <= USER_COUNT; i++) {
    const id = `user-${String(i).padStart(2, '0')}`;
    out.push({
      id,
      name: `Test User ${String(i).padStart(2, '0')}`,
      shortName: `U${String(i).padStart(2, '0')}`,
      accessToken: `poc-${id}`,
      color: colors[(i - 1) % colors.length],
    });
  }
  return out;
}

function resolveUser(raw) {
  const users = listUsers();
  const s = String(raw || '').trim();
  if (!s) return users[0];
  // access_token form: poc-user-03
  const fromToken = s.match(/^poc-(user-\d+)$/i);
  const key = (fromToken ? fromToken[1] : s).toLowerCase();
  return (
    users.find((u) => u.id === key || u.accessToken === s || u.shortName.toLowerCase() === key) ||
    users[0]
  );
}

const app = express();
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

function safeName(name) {
  const base = path.basename(String(name || ''));
  if (!base || base !== name || base.includes('..') || !DOCX_RE.test(base)) return null;
  return base;
}

function resolveDoc(fileName) {
  const name = safeName(fileName);
  if (!name) return null;
  const candidates = [path.join(DOCS_DIR, name), path.join(SAMPLES_DIR, name)];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) {
        return { name, path: p, source: p.startsWith(DOCS_DIR) ? 'test-docs' : 'samples' };
      }
    } catch {
      /* skip */
    }
  }
  return null;
}

function listDocs() {
  const seen = new Set();
  const out = [];
  for (const [dir, source] of [
    [DOCS_DIR, 'test-docs'],
    [SAMPLES_DIR, 'samples'],
  ]) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        if (!DOCX_RE.test(name) || seen.has(name)) continue;
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        if (!st.isFile()) continue;
        seen.add(name);
        out.push({
          id: name,
          name,
          source,
          sizeBytes: st.size,
          sizeLabel:
            st.size >= 1024 * 1024
              ? `${(st.size / 1024 / 1024).toFixed(1)} MB`
              : `${Math.max(1, Math.round(st.size / 1024))} KB`,
          mtimeMs: st.mtimeMs,
        });
      }
    } catch {
      /* skip */
    }
  }
  out.sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
  return out;
}

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(AI_API_URL),
    docsDir: DOCS_DIR,
    docCount: listDocs().length,
    userCount: USER_COUNT,
  });
});

/** List drop-in test docs + baked samples (no rebuild to add files). */
app.get('/api/docs', (_req, res) => {
  res.json({
    docsDir: DOCS_DIR,
    defaultFile: DEFAULT_FILE,
    files: listDocs(),
    users: listUsers(),
    userCount: USER_COUNT,
    hint: 'Copy .docx into test-docs/. Use ?file=&user=user-01 and Open N tabs for load tests.',
  });
});

app.get('/api/users', (_req, res) => {
  res.json({ users: listUsers(), userCount: USER_COUNT });
});

app.get('/api/config', async (req, res) => {
  try {
    const requested = safeName(req.query.file) || DEFAULT_FILE;
    const doc = resolveDoc(requested) || resolveDoc(DEFAULT_FILE);
    if (!doc) {
      res.status(404).json({
        error: `document not found: ${requested}`,
        available: listDocs().map((f) => f.name),
        hint: 'Put .docx files in test-docs/ (mounted at /docs).',
      });
      return;
    }

    const user = resolveUser(req.query.user || req.query.access_token);

    const discoveryUrl = `${COLLABORA_INTERNAL_URL}/hosting/discovery`;
    const r = await fetch(discoveryUrl);
    const xml = await r.text();
    if (!r.ok) {
      res.status(502).json({ error: `discovery failed: ${r.status}`, discoveryUrl });
      return;
    }
    const actionMatch =
      xml.match(/<action[^>]*ext="docx"[^>]*name="edit"[^>]*urlsrc="([^"]+)"/i) ||
      xml.match(/<action[^>]*name="edit"[^>]*ext="docx"[^>]*urlsrc="([^"]+)"/i);
    if (!actionMatch) {
      res.status(502).json({ error: 'no docx edit urlsrc in discovery', discoveryUrl });
      return;
    }
    let urlsrc = actionMatch[1];
    try {
      const u = new URL(urlsrc);
      const pub = new URL(COLLABORA_PUBLIC_URL);
      u.protocol = pub.protocol;
      u.host = pub.host;
      urlsrc = u.toString();
    } catch {
      /* keep */
    }

    const fileId = encodeURIComponent(doc.name);
    const wopiSrc = `${WOPI_HOST_URL}/wopi/files/${fileId}`;
    const accessToken = user.accessToken;
    const cacheBust = process.env.BRANDING_CACHE_BUST || 'poc45';
    const editorBase = urlsrc.replace(/\?$/, '');
    const editorUrl =
      `${editorBase}?WOPISrc=${encodeURIComponent(wopiSrc)}` +
      `&gx=${encodeURIComponent(cacheBust)}`;

    res.json({
      productName: 'GramX Docs POC',
      collaboraPublicUrl: COLLABORA_PUBLIC_URL,
      wopiHostUrl: WOPI_HOST_URL,
      wopiPublicUrl: WOPI_PUBLIC_URL,
      urlsrc,
      wopiSrc,
      accessToken,
      cacheBust,
      editorUrl,
      fileId: doc.name,
      fileName: doc.name,
      fileSource: doc.source,
      fileSizeBytes: fs.statSync(doc.path).size,
      user,
      users: listUsers(),
      aiConfigured: Boolean(AI_API_URL),
      aiModel: AI_API_URL ? AI_MODEL : 'poc-local',
      files: listDocs(),
    });
  } catch (err) {
    res.status(500).json({ error: String(err?.message || err) });
  }
});

app.post('/api/ai/complete', async (req, res) => {
  try {
    const prompt = String(req.body?.prompt || '').trim();
    const context = String(req.body?.context || '').trim();
    const mode = String(req.body?.mode || 'rewrite').trim();
    if (!prompt && !context) {
      res.status(400).json({ error: 'prompt or context required' });
      return;
    }

    if (AI_API_URL) {
      const system =
        mode === 'explain'
          ? 'You are a legal document review assistant. Explain the tracked change briefly and clearly for an editor. Return plain text only.'
          : mode === 'suggest'
            ? 'You are a legal document review assistant. Suggest a clearer alternative for the tracked change. Return only the replacement text, no quotes or preamble.'
            : 'You are a writing assistant for a commercial lease agreement. Improve clarity while keeping legal meaning. Return only the replacement text.';

      const user = [
        context ? `Tracked change / selection:\n${context}` : '',
        prompt ? `Instruction:\n${prompt}` : 'Improve this text.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const endpoint = AI_API_URL.endsWith('/chat/completions')
        ? AI_API_URL
        : `${AI_API_URL}/chat/completions`;
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(AI_API_KEY ? { Authorization: `Bearer ${AI_API_KEY}` } : {}),
        },
        body: JSON.stringify({
          model: AI_MODEL,
          temperature: 0.3,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        res.status(502).json({
          error: data?.error?.message || `AI provider HTTP ${r.status}`,
        });
        return;
      }
      const text =
        data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || '';
      res.json({
        text: String(text).trim(),
        provider: 'remote',
        model: AI_MODEL,
      });
      return;
    }

    const src = context || prompt;
    let text = src;
    if (mode === 'explain') {
      text =
        `This tracked change updates: “${src.slice(0, 180)}${src.length > 180 ? '…' : ''}”. ` +
        'Review whether the wording remains consistent with the rest of the lease before accepting.';
    } else if (mode === 'suggest' || mode === 'rewrite') {
      text = src
        .replace(/\s+/g, ' ')
        .replace(/\bshall\b/gi, 'must')
        .replace(/\bhereinafter\b/gi, 'in this agreement')
        .trim();
      if (text === src.trim()) text = `${src.trim()} (clarified)`;
    }
    res.json({ text, provider: 'poc-local', model: 'poc-local' });
  } catch (err) {
    res.status(500).json({ error: String(err?.message || err) });
  }
});

function fileStats(doc, user) {
  const st = fs.statSync(doc.path);
  const u = user || listUsers()[0];
  return {
    BaseFileName: doc.name,
    Size: st.size,
    Version: String(Math.floor(st.mtimeMs)),
    OwnerId: 'poc-owner',
    UserId: u.id,
    UserFriendlyName: u.name,
    UserCanWrite: true,
    UserCanNotWriteRelative: true,
    HideChangeTrackingControls: false,
    EnableRemoteAIContent: true,
    DisableAISettings: false,
    SupportsLocks: false,
    SupportsUpdate: true,
    SupportsGetLock: false,
    SupportsExtendedLockLength: false,
  };
}

function wopiDoc(req) {
  let id = req.params.id || '';
  try {
    id = decodeURIComponent(id);
  } catch {
    /* keep */
  }
  return resolveDoc(id);
}

function wopiUser(req) {
  // Collabora sends access_token as query param on WOPI calls
  return resolveUser(req.query.access_token || req.query.user);
}

app.get('/wopi/files/:id', (req, res) => {
  const doc = wopiDoc(req);
  if (!doc) {
    res.status(404).json({ error: 'not found' });
    return;
  }
  res.json(fileStats(doc, wopiUser(req)));
});

app.get('/wopi/files/:id/contents', (req, res) => {
  const doc = wopiDoc(req);
  if (!doc) {
    res.status(404).end();
    return;
  }
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  );
  fs.createReadStream(doc.path).pipe(res);
});

app.post(
  '/wopi/files/:id/contents',
  express.raw({ type: '*/*', limit: '100mb' }),
  (req, res) => {
    const doc = wopiDoc(req);
    if (!doc) {
      res.status(404).end();
      return;
    }
    fs.writeFileSync(doc.path, req.body);
    res.json({ LastModifiedTime: new Date().toISOString() });
  },
);

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[wopi-demo] http://0.0.0.0:${PORT}`);
  console.log(`[wopi-demo] Collabora public: ${COLLABORA_PUBLIC_URL}`);
  console.log(`[wopi-demo] WOPI public: ${WOPI_PUBLIC_URL}`);
  console.log(`[wopi-demo] WOPI (from Collabora): ${WOPI_HOST_URL}`);
  console.log(`[wopi-demo] docs dir: ${DOCS_DIR}`);
  console.log(`[wopi-demo] users: ${USER_COUNT}`);
  console.log(`[wopi-demo] files: ${listDocs().map((f) => f.name).join(', ') || '(none)'}`);
  console.log(
    `[wopi-demo] AI Assistant: ${AI_API_URL ? `remote ${AI_MODEL}` : 'poc-local fallback'}`,
  );
});
