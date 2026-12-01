// Interview Intake: editors create interviews with questions, interviewees answer
// and upload photos through a private link, editors review everything on a dashboard.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Minimal .env loader (no extra dependency)
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
}

const express = require('express');
const multer = require('multer');
const archiver = require('archiver');
const db = require('./lib/db');
const V = require('./lib/views');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const MAX_PHOTO_MB = Number(process.env.MAX_PHOTO_MB || 25);
if (!ADMIN_PASSWORD) {
  console.error('ADMIN_PASSWORD is not set. Copy .env.example to .env and set a password.');
  process.exit(1);
}
const SECRET = db.secret();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer'); // don't leak private interview links
  res.set('X-Frame-Options', 'DENY');
  next();
});
app.use(express.urlencoded({ extended: false, limit: '2mb' }));
app.use(express.json({ limit: '2mb' }));
app.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

// ---------- Auth (signed cookie) ----------
const SESSION_DAYS = 30;
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
function readCookie(req, name) {
  const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
function isAdmin(req) {
  const c = readCookie(req, 'ii_session');
  if (!c) return false;
  const [exp, sig] = c.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign('admin.' + exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
function requireAdmin(req, res, next) {
  if (isAdmin(req)) return next();
  res.redirect('/login');
}

const attempts = new Map(); // ip -> {n, until}
app.get('/login', (req, res) => (isAdmin(req) ? res.redirect('/') : res.send(V.login())));
app.post('/login', (req, res) => {
  const ip = req.ip;
  const a = attempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).send(V.login('Too many attempts. Try again in a few minutes.'));
  const given = Buffer.from(String(req.body.password || ''));
  const want = Buffer.from(ADMIN_PASSWORD);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    a.n += 1;
    if (a.n >= 5) Object.assign(a, { n: 0, until: Date.now() + 5 * 60 * 1000 });
    attempts.set(ip, a);
    return res.status(401).send(V.login('Wrong password.'));
  }
  attempts.delete(ip);
  const exp = String(Date.now() + SESSION_DAYS * 864e5);
  const secure = req.secure ? '; Secure' : '';
  res.set('Set-Cookie', `ii_session=${exp}.${sign('admin.' + exp)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`);
  res.redirect('/');
});
app.post('/logout', (req, res) => {
  res.set('Set-Cookie', 'ii_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.redirect('/login');
});

// ---------- Helpers ----------
const baseUrl = (req) => (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
const linkFor = (req) => (i) => `${baseUrl(req)}/i/${i.token}`;
const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
function options() {
  const all = db.all();
  return {
    issues: uniq(all.map((i) => i.issue)),
    subjects: uniq(all.map((i) => i.subject)),
    tags: uniq(all.flatMap((i) => i.tags || [])),
  };
}
function parseJSON(s, fallback) {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
}
function formToInterview(body, existing) {
  const questions = parseJSON(body.questionsJson, [])
    .filter((q) => q && String(q.text || '').trim())
    .map((q) => ({
      id: /^[a-f0-9]{8,}$/.test(q.id || '') ? q.id : db.newId(4),
      text: String(q.text).trim().slice(0, 2000),
      help: String(q.help || '').trim().slice(0, 1000),
      required: !!q.required,
    }));
  const fields = parseJSON(body.fieldsJson, [])
    .filter((f) => f && String(f.label || '').trim())
    .map((f) => ({ label: String(f.label).trim().slice(0, 100), value: String(f.value || '').trim().slice(0, 500) }));
  const maxPhotos = Math.max(0, Math.min(100, parseInt(body.maxPhotos, 10) || 0));
  const out = {
    name: String(body.name || '').trim().slice(0, 200) || 'Untitled',
    email: String(body.email || '').trim().slice(0, 200),
    subject: String(body.subject || '').trim().slice(0, 200),
    issue: String(body.issue || '').trim().slice(0, 200),
    tags: uniq(String(body.tags || '').split(',').map((t) => t.trim().slice(0, 50))),
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(body.deadline || '') ? body.deadline : '',
    intro: String(body.intro || '').slice(0, 10000),
    photoInstructions: String(body.photoInstructions || '').slice(0, 5000),
    notes: String(body.notes || '').slice(0, 10000),
    maxPhotos,
    questions,
    fields,
  };
  if (existing) {
    // drop answers to questions that were removed
    const keep = new Set(questions.map((q) => q.id));
    out.answers = Object.fromEntries(Object.entries(existing.answers).filter(([k]) => keep.has(k)));
  }
  return out;
}
function adminInterview(req, res, next) {
  const i = db.get(req.params.id);
  if (!i) return res.status(404).send(V.notFound('Interview not found.'));
  req.interview = i;
  next();
}

// ---------- Admin routes ----------
app.get('/', requireAdmin, (req, res) => {
  const f = {
    q: String(req.query.q || '').trim(),
    issue: req.query.issue || '',
    subject: req.query.subject || '',
    status: req.query.status || '',
    tag: req.query.tag || '',
    group: req.query.group || 'issue',
  };
  const all = db.all();
  const counts = { total: all.length, not_started: 0, opened: 0, in_progress: 0, submitted: 0 };
  all.forEach((i) => (counts[i.status] = (counts[i.status] || 0) + 1));
  const ql = f.q.toLowerCase();
  const list = all
    .filter((i) => !f.issue || i.issue === f.issue)
    .filter((i) => !f.subject || i.subject === f.subject)
    .filter((i) => !f.status || i.status === f.status)
    .filter((i) => !f.tag || (i.tags || []).includes(f.tag))
    .filter((i) => {
      if (!ql) return true;
      const hay = [i.name, i.email, i.subject, i.issue, ...(i.tags || []), ...(i.fields || []).map((x) => `${x.label} ${x.value}`), ...Object.values(i.answers), i.notes]
        .join(' ')
        .toLowerCase();
      return hay.includes(ql);
    })
    .sort((a, b) => (b.lastActivityAt || b.updatedAt).localeCompare(a.lastActivityAt || a.updatedAt));
  res.send(V.dashboard({ interviews: list, filters: f, options: options(), counts, linkFor: linkFor(req) }));
});

const DEFAULT_QUESTIONS = [
  'Tell us a little about yourself and what you do.',
  'How did you get started?',
  'What are you working on right now that excites you?',
  'What has been the biggest challenge along the way, and how did you handle it?',
  'What would you like our readers to know or take away?',
  'Where can readers find you or learn more?',
];
app.get('/interviews/new', requireAdmin, (req, res) => {
  const blank = {
    maxPhotos: 10,
    questions: DEFAULT_QUESTIONS.map((text) => ({ id: db.newId(4), text, help: '', required: false })),
    fields: [],
    tags: [],
  };
  res.send(V.editForm({ interview: blank, options: options(), isNew: true }));
});
app.post('/interviews', requireAdmin, (req, res) => {
  const i = db.create(formToInterview(req.body));
  res.redirect(`/interviews/${i.id}`);
});
app.get('/interviews/:id', requireAdmin, adminInterview, (req, res) => {
  res.send(V.detail({ interview: req.interview, link: linkFor(req)(req.interview) }));
});
app.get('/interviews/:id/edit', requireAdmin, adminInterview, (req, res) => {
  res.send(V.editForm({ interview: req.interview, options: options(), isNew: false }));
});
app.post('/interviews/:id', requireAdmin, adminInterview, (req, res) => {
  db.update(req.interview.id, formToInterview(req.body, req.interview));
  res.redirect(`/interviews/${req.interview.id}`);
});
app.post('/interviews/:id/duplicate', requireAdmin, adminInterview, (req, res) => {
  const s = req.interview;
  const copy = db.create({
    name: `${s.name} (copy)`,
    email: '',
    subject: s.subject,
    issue: s.issue,
    tags: [...(s.tags || [])],
    deadline: s.deadline,
    intro: s.intro,
    photoInstructions: s.photoInstructions,
    maxPhotos: s.maxPhotos,
    notes: '',
    fields: (s.fields || []).map((f) => ({ ...f })),
    questions: s.questions.map((q) => ({ ...q, id: db.newId(4) })),
  });
  res.redirect(`/interviews/${copy.id}/edit`);
});
app.post('/interviews/:id/reopen', requireAdmin, adminInterview, (req, res) => {
  db.update(req.interview.id, { status: 'in_progress', submittedAt: null });
  res.redirect(`/interviews/${req.interview.id}`);
});
app.post('/interviews/:id/mark-submitted', requireAdmin, adminInterview, (req, res) => {
  db.update(req.interview.id, { status: 'submitted', submittedAt: db.now() });
  res.redirect(`/interviews/${req.interview.id}`);
});
app.post('/interviews/:id/new-link', requireAdmin, adminInterview, (req, res) => {
  db.update(req.interview.id, { token: crypto.randomBytes(18).toString('base64url') });
  res.redirect(`/interviews/${req.interview.id}`);
});
app.post('/interviews/:id/delete', requireAdmin, adminInterview, (req, res) => {
  db.remove(req.interview.id);
  res.redirect('/');
});

function photoPath(i, ph) {
  return path.join(db.UPLOAD_DIR, i.id, ph.filename);
}
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'interview';
function downloadName(i, ph, n) {
  return `${String(n).padStart(2, '0')}-${slug(i.name)}${path.extname(ph.filename)}`;
}
app.get('/interviews/:id/photos/:pid', requireAdmin, adminInterview, (req, res) => {
  const i = req.interview;
  const idx = i.photos.findIndex((p) => p.id === req.params.pid);
  if (idx === -1) return res.sendStatus(404);
  const ph = i.photos[idx];
  if (req.query.download) res.attachment(downloadName(i, ph, idx + 1));
  res.sendFile(photoPath(i, ph));
});

function toMarkdown(i) {
  const lines = [`# Interview with ${i.name}`, ''];
  const meta = [
    ['Subject', i.subject],
    ['Issue', i.issue],
    ['Email', i.email],
    ['Tags', (i.tags || []).join(', ')],
    ...(i.fields || []).map((f) => [f.label, f.value]),
    ['Status', (V.STATUS[i.status] || [i.status])[0]],
    ['Submitted', i.submittedAt ? V.fmtDate(i.submittedAt, true) : ''],
  ].filter(([, v]) => v);
  meta.forEach(([k, v]) => lines.push(`- **${k}:** ${v}`));
  lines.push('');
  i.questions.forEach((q, n) => {
    lines.push(`## ${n + 1}. ${q.text}`, '', (i.answers[q.id] || '').trim() || '_No answer_', '');
  });
  if (i.photos.length) {
    lines.push('## Photos', '');
    i.photos.forEach((ph, n) => {
      lines.push(`${n + 1}. **${downloadName(i, ph, n + 1)}**${ph.caption ? ` — ${ph.caption}` : ''}${ph.credit ? ` (Photo: ${ph.credit})` : ''}`);
    });
    lines.push('');
  }
  return lines.join('\n');
}
app.get('/interviews/:id/export.md', requireAdmin, adminInterview, (req, res) => {
  res.attachment(`${slug(req.interview.name)}-interview.md`).type('text/markdown').send(toMarkdown(req.interview));
});
app.get('/interviews/:id/download.zip', requireAdmin, adminInterview, (req, res) => {
  const i = req.interview;
  res.attachment(`${slug(i.name)}-interview.zip`);
  const zip = archiver('zip', { zlib: { level: 1 } });
  zip.on('error', (err) => {
    console.error(err);
    res.end();
  });
  zip.pipe(res);
  zip.append(toMarkdown(i), { name: 'interview.md' });
  i.photos.forEach((ph, n) => {
    const p = photoPath(i, ph);
    if (fs.existsSync(p)) zip.file(p, { name: `photos/${downloadName(i, ph, n + 1)}` });
  });
  zip.finalize();
});

// ---------- Interviewee routes ----------
function interviewee(req, res, next) {
  const i = db.byToken(req.params.token);
  if (!i) return res.status(404).send(V.notFound());
  req.interview = i;
  next();
}
function editable(req, res, next) {
  if (req.interview.status === 'submitted') return res.status(409).json({ error: 'This interview has already been submitted.' });
  next();
}
function touch(i, patch = {}) {
  const hasContent = Object.values(i.answers).some((a) => a && a.trim()) || i.photos.length > 0;
  db.update(i.id, {
    lastActivityAt: db.now(),
    status: hasContent ? 'in_progress' : 'opened',
    ...patch,
  });
}

app.get('/i/:token', interviewee, (req, res) => {
  const i = req.interview;
  if (!i.firstOpenedAt && !isAdmin(req)) db.update(i.id, { firstOpenedAt: db.now(), status: i.status === 'not_started' ? 'opened' : i.status });
  res.set('Cache-Control', 'no-store');
  res.send(V.intervieweePage(i));
});

app.post('/i/:token/save', interviewee, editable, (req, res) => {
  const i = req.interview;
  const incoming = req.body.answers || {};
  const valid = new Set(i.questions.map((q) => q.id));
  for (const [k, v] of Object.entries(incoming)) {
    if (valid.has(k) && typeof v === 'string') i.answers[k] = v.slice(0, 50000);
  }
  touch(i);
  res.json({ ok: true });
});

const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.heif', '.tif', '.tiff']);
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(db.UPLOAD_DIR, req.interview.id);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => {
      let ext = path.extname(file.originalname).toLowerCase();
      if (ext === '.jpeg') ext = '.jpg';
      cb(null, `${Date.now()}-${db.newId(4)}${ext}`);
    },
  }),
  limits: { fileSize: MAX_PHOTO_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) return cb(new Error('Please upload an image file (JPG, PNG, HEIC, WebP, GIF or TIFF).'));
    if (req.interview.photos.length >= (req.interview.maxPhotos || 0)) return cb(new Error(`You can upload up to ${req.interview.maxPhotos} photos.`));
    cb(null, true);
  },
});
app.post('/i/:token/photos', interviewee, editable, (req, res) => {
  upload.single('photo')(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `That photo is larger than ${MAX_PHOTO_MB} MB.` : err.message;
      return res.status(400).json({ error: msg });
    }
    if (!req.file) return res.status(400).json({ error: 'No file received.' });
    // The upload can take a while: re-read the interview so we don't save over newer changes.
    const i = db.get(req.interview.id);
    if (!i || i.status === 'submitted' || i.photos.length >= (i.maxPhotos || 0)) {
      fs.rmSync(req.file.path, { force: true });
      return res.status(400).json({ error: !i || i.status === 'submitted' ? 'This interview has already been submitted.' : `You can upload up to ${i.maxPhotos} photos.` });
    }
    const ph = {
      id: db.newId(4),
      filename: req.file.filename,
      original: path.basename(req.file.originalname).slice(0, 200),
      size: req.file.size,
      caption: '',
      credit: '',
      uploadedAt: db.now(),
    };
    i.photos.push(ph);
    touch(i);
    res.json({ ok: true, html: V.photoCard(i, ph, false) });
  });
});
app.get('/i/:token/photos/:pid', interviewee, (req, res) => {
  const ph = req.interview.photos.find((p) => p.id === req.params.pid);
  if (!ph) return res.sendStatus(404);
  res.sendFile(photoPath(req.interview, ph));
});
app.post('/i/:token/photos/:pid', interviewee, editable, (req, res) => {
  const ph = req.interview.photos.find((p) => p.id === req.params.pid);
  if (!ph) return res.sendStatus(404);
  if (typeof req.body.caption === 'string') ph.caption = req.body.caption.slice(0, 2000);
  if (typeof req.body.credit === 'string') ph.credit = req.body.credit.slice(0, 300);
  touch(req.interview);
  res.json({ ok: true });
});
app.post('/i/:token/photos/:pid/delete', interviewee, editable, (req, res) => {
  const i = req.interview;
  const idx = i.photos.findIndex((p) => p.id === req.params.pid);
  if (idx === -1) return res.sendStatus(404);
  const [ph] = i.photos.splice(idx, 1);
  fs.rmSync(photoPath(i, ph), { force: true });
  touch(i);
  res.json({ ok: true });
});
app.post('/i/:token/submit', interviewee, editable, (req, res) => {
  const i = req.interview;
  const missing = i.questions.filter((q) => q.required && !(i.answers[q.id] || '').trim());
  if (missing.length) return res.status(400).json({ error: 'Please answer all required questions.', missing: missing.map((q) => q.id) });
  touch(i, { status: 'submitted', submittedAt: db.now() });
  res.json({ ok: true });
});

app.use((req, res) => res.status(404).send(V.notFound('Page not found.')));

app.listen(PORT, () => {
  console.log(`Interview Intake running at http://localhost:${PORT}`);
  console.log(`Data stored in ${db.DATA_DIR}`);
});
