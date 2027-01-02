// Interview Intake: editors create interviews with questions, interviewees answer
// and upload photos through a private link, editors review everything on a dashboard.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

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
const db = require('./lib/db');
const V = require('./lib/views');
const mail = require('./lib/email');
const EV = require('./lib/email-views');
const TV = require('./lib/template-views');
const X = require('./lib/exporter');
const WP = require('./lib/wordpress');
const PV = require('./lib/publish-views');
const S = require('./lib/submissions');
const SV = require('./lib/submission-views');
const IW = require('./lib/intro-writer');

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
function wordpressOrigin() {
  try {
    const { protocol, origin } = new URL(WP.config().url);
    return /^https?:$/.test(protocol) ? origin : '';
  } catch {
    return '';
  }
}
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer'); // don't leak private interview links
  // Only the connected WordPress site may show the editor's pages inside its dashboard. Interviewee pages can't be framed at all.
  const host = /^\/(i|cron)(\/|$)/i.test(req.path) ? '' : wordpressOrigin();
  if (host) res.set('Content-Security-Policy', `frame-ancestors ${host}`);
  else res.set('X-Frame-Options', 'DENY');
  next();
});
app.use((req, res, next) => {
  if (!process.env.BASE_URL && req.get('host')) lastBase = `${req.protocol}://${req.get('host')}`;
  if (Date.now() - lastCheck > 15 * 60e3 && !req.path.startsWith('/cron')) {
    lastCheck = Date.now();
    setImmediate(() => checkReminders().catch((e) => console.error('Reminder check failed:', e)));
  }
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
function parseQuestions(json) {
  const list = parseJSON(json, []);
  return (Array.isArray(list) ? list : [])
    .filter((q) => q && String(q.text || '').trim())
    .slice(0, 200)
    .map((q) => ({
      id: /^[a-f0-9]{8,}$/.test(q.id || '') ? q.id : db.newId(4),
      text: String(q.text).trim().slice(0, 2000),
      help: String(q.help || '').trim().slice(0, 1000),
      required: !!q.required,
    }));
}
function parseFields(json) {
  const list = parseJSON(json, []);
  return (Array.isArray(list) ? list : [])
    .filter((f) => f && String(f.label || '').trim())
    .slice(0, 50)
    .map((f) => ({ label: String(f.label).trim().slice(0, 100), value: String(f.value || '').trim().slice(0, 500) }));
}
const parseTags = (s) => uniq(String(s || '').split(',').map((t) => t.trim().slice(0, 50)));
const parseMaxPhotos = (v) => Math.max(0, Math.min(100, Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : 10));
function formToInterview(body, existing) {
  const questions = parseQuestions(body.questionsJson);
  const fields = parseFields(body.fieldsJson);
  const maxPhotos = parseMaxPhotos(body.maxPhotos);
  const out = {
    name: String(body.name || '').trim().slice(0, 200) || 'Untitled',
    email: String(body.email || '').trim().slice(0, 200),
    subject: String(body.subject || '').trim().slice(0, 200),
    issue: String(body.issue || '').trim().slice(0, 200),
    tags: parseTags(body.tags),
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(body.deadline || '') ? body.deadline : '',
    intro: String(body.intro || '').slice(0, 10000),
    photoInstructions: String(body.photoInstructions || '').slice(0, 5000),
    notes: String(body.notes || '').replace(/\r\n/g, '\n').slice(0, 100000), // long enough for a whole submitted story
    maxPhotos,
    questions,
    fields,
    autoReminders: body.autoReminders === '1',
    reminderEveryDays: Math.max(1, Math.min(60, parseInt(body.reminderEveryDays, 10) || 4)),
    reminderMax: Math.max(0, Math.min(20, parseInt(body.reminderMax, 10) || 0)),
    remindBeforeDeadline: body.remindBeforeDeadline === '1',
  };
  if (existing) {
    const keep = new Set(questions.map((q) => q.id));
    // Answered while the edit page was open: the editor couldn't know, so the question stays
    if (typeof body.knownAnswers === 'string') {
      const known = new Set(body.knownAnswers.split(','));
      for (const q of existing.questions) {
        if (keep.has(q.id) || known.has(q.id) || !(existing.answers[q.id] || '').trim()) continue;
        questions.push(q);
        keep.add(q.id);
      }
    }
    // drop answers to questions that were removed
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
// Dashboard filters (also used by exports). '__none__' means "not set".
function readFilters(query) {
  const str = (v) => (typeof v === 'string' ? v : '');
  return {
    q: str(query.q).trim(),
    issue: str(query.issue),
    subject: str(query.subject),
    status: str(query.status),
    tag: str(query.tag),
    group: str(query.group) || 'issue',
    source: ['interviews', 'invited', 'asked', 'stories'].includes(query.source) ? query.source : '',
  };
}
const matches = (value, want) => !want || (want === '__none__' ? !value : value === want);
function filterInterviews(f) {
  const ql = f.q.toLowerCase();
  return db
    .all()
    .filter((i) => f.source !== 'stories' && (f.source !== 'asked' || i.submissionId) && (f.source !== 'invited' || !i.submissionId))
    .filter((i) => matches(i.issue, f.issue))
    .filter((i) => matches(i.subject, f.subject))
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
}
// Submissions to show beside the interviews. One that became an interview is shown as that interview.
function filterSubmissions(all, f) {
  if (['invited', 'interviews'].includes(f.source) || f.issue || f.subject || f.tag) return [];
  const ql = f.q.toLowerCase();
  const started = new Set(db.all().map((i) => i.submissionId));
  return all
    .filter((s) => !started.has(s.id))
    .filter((s) => !f.source || S.isRequest(s) === (f.source === 'asked'))
    .filter((s) => !f.status || s.status === f.status)
    .filter((s) => !ql || [s.title, s.name, s.email, s.type_name].join(' ').toLowerCase().includes(ql));
}
app.get('/', requireAdmin, async (req, res) => {
  const f = readFilters(req.query);
  let subs = [];
  let submissionsError = '';
  if (S.configured()) {
    try {
      subs = await S.list();
    } catch (err) {
      submissionsError = err.message;
    }
  }
  const matching = filterSubmissions(subs, f);
  // Declined ones stay out of the way unless you look for them
  const submissions = f.status || f.q ? matching : matching.filter((s) => s.status !== 'declined');
  const all = db.all();
  const counts = { total: all.length, draft: 0, not_started: 0, opened: 0, in_progress: 0, submitted: 0 };
  all.forEach((i) => (counts[i.status] = (counts[i.status] || 0) + 1));
  res.send(V.dashboard({ interviews: filterInterviews(f), submissions, hiddenDeclined: matching.length - submissions.length, newSubmissions: filterSubmissions(subs, readFilters({ status: 'new' })).length, connected: S.configured(), submissionsError, filters: f, options: options(), counts, linkFor: linkFor(req) }));
});

// Export many interviews (an issue, a subject, or whatever the dashboard filters show)
app.get('/export.zip', requireAdmin, async (req, res) => {
  const f = readFilters(req.query);
  // Same order as in the magazine planning: by name within the selection
  const list = filterInterviews(f).sort((a, b) => a.name.localeCompare(b.name));
  if (!list.length) return res.status(404).send(V.notFound('No interviews match this export.'));
  const none = (v, label) => (v === '__none__' ? label : v);
  const title =
    [none(f.issue, 'No issue'), none(f.subject, 'No subject'), f.tag && `Tag ${f.tag}`, f.status && (V.STATUS[f.status] || [f.status])[0], f.q && `Search "${f.q}"`]
      .filter(Boolean)
      .join(' - ') || 'All interviews';
  await X.collectionZip(res, title, list);
});

app.get('/interviews/new', requireAdmin, async (req, res) => {
  let submission = null;
  const sid = submissionId(req.query.submission);
  if (sid) {
    const started = S.interviewFor(sid);
    if (started) return res.redirect(`/interviews/${started.id}`);
    try {
      submission = await S.get(sid);
    } catch (err) {
      return submissionProblem(res, err);
    }
  }
  const from = submission ? S.prefill(submission) : {};
  const templates = db.templates();
  const q = (k) => (typeof req.query[k] === 'string' ? req.query[k].trim().slice(0, 200) : '');
  let templateId = q('template') || db.defaultTemplateId();
  let t = templateId === 'blank' ? null : db.getTemplate(templateId);
  if (!t && templateId !== 'blank') {
    t = templates[0] || null;
    templateId = t ? t.id : 'blank';
  }
  const blank = {
    name: q('name') || from.name || '',
    email: q('email') || from.email || '',
    issue: q('issue'),
    deadline: /^\d{4}-\d{2}-\d{2}$/.test(q('deadline')) ? q('deadline') : '',
    subject: q('subject') || from.subject || (t && t.subject) || '',
    tags: q('tags') ? parseTags(q('tags')) : [...((t && t.tags) || [])],
    maxPhotos: t ? t.maxPhotos : 10,
    notes: from.notes || '',
    intro: t ? t.intro : '',
    photoInstructions: t ? t.photoInstructions : '',
    questions: t ? t.questions.map((x) => ({ ...x, id: db.newId(4) })) : [],
    fields: [...(from.fields || []), ...(t ? (t.fields || []).map((f) => ({ ...f })) : [])],
  };
  const fromTemplate = {
    subject: !q('subject') && !from.subject && t && t.subject ? t.subject : '',
    tags: !q('tags') && t && (t.tags || []).length ? t.tags.join(', ') : '',
  };
  res.send(V.editForm({ interview: blank, options: options(), isNew: true, templates, templateId, fromTemplate, submission }));
});
// Turn a draft into a live interview (link on), optionally emailing the invitation. Returns the flash code.
async function goLive(req, i, sendInvite) {
  const wasDraft = i.status === 'draft';
  if (wasDraft) i = db.update(i.id, { status: 'not_started' });
  if (sendInvite && i.email && mail.configured()) {
    const link = linkFor(req)(i);
    const r = await mail.send(i.id, { type: 'invite', ...mail.compose('invite', i, link), link });
    return r.status === 'sent' ? 'invite-sent' : 'failed';
  }
  return wasDraft ? 'ready' : '';
}
app.post('/interviews', requireAdmin, async (req, res) => {
  const draft = req.body.ready === '0';
  const sid = submissionId(req.body.submissionId);
  const started = sid && S.interviewFor(sid); // e.g. the form was sent twice
  if (started) return res.redirect(`/interviews/${started.id}`);
  const i = db.create({ ...formToInterview(req.body), ...(draft ? { status: 'draft' } : {}), ...(sid ? { submissionId: sid } : {}) });
  if (sid) {
    // The interview matters more than this label, so a problem here doesn't stop it
    await S.update(sid, { status: 'accepted' }).catch((err) => console.error('Could not mark submission as accepted:', err.message));
  }
  if (draft) return res.redirect(`/interviews/${i.id}?msg=draft-saved`);
  const msg = await goLive(req, i, req.body.sendInvite === '1');
  res.redirect(`/interviews/${i.id}${msg && msg !== 'ready' ? `?msg=${msg}` : ''}`);
});
app.post('/interviews/:id/ready', requireAdmin, adminInterview, async (req, res) => {
  if (req.interview.status !== 'draft') return res.redirect(`/interviews/${req.interview.id}`);
  const msg = await goLive(req, req.interview, req.body.sendInvite === '1');
  res.redirect(`/interviews/${req.interview.id}?msg=${msg}`);
});
app.post('/interviews/:id/to-draft', requireAdmin, adminInterview, (req, res) => {
  // Only before the interviewee has opened the link
  if (req.interview.status === 'not_started' && !req.interview.firstOpenedAt) db.update(req.interview.id, { status: 'draft' });
  res.redirect(`/interviews/${req.interview.id}?msg=${db.get(req.interview.id).status === 'draft' ? 'to-draft' : 'cant-draft'}`);
});
const FLASH = {
  'draft-saved': "Draft saved. The link stays switched off until you click Make ready.",
  ready: 'The interview is ready: the link now works. Send it to the interviewee whenever you like.',
  'to-draft': 'Moved back to drafts. The link is switched off until you make it ready again.',
  'cant-draft': "This interview has already been opened, so it can't go back to being a draft.",
  'invite-sent': 'Invitation sent.',
  'reminder-sent': 'Reminder sent.',
  'reminders-on': 'Automatic reminders turned on.',
  'reminders-off': 'Automatic reminders paused.',
  'wp-sent': 'Draft created in WordPress. Open it from the Publish box to review and publish.',
};
app.get('/interviews/:id', requireAdmin, adminInterview, (req, res) => {
  const i = req.interview;
  let flash = FLASH[req.query.msg] ? { text: FLASH[req.query.msg] } : null;
  if (req.query.msg === 'failed') {
    const last = (i.emails || []).slice(-1)[0];
    flash = { error: true, text: `The email could not be sent: ${last?.error || 'unknown error'}` };
  }
  if (req.query.msg === 'wp-sent' && req.query.warn) flash = { text: `${FLASH['wp-sent']} Note: ${String(req.query.warn).slice(0, 1000)}` };
  res.send(V.detail({ interview: i, link: linkFor(req)(i), flash }));
});

// ----- Email: compose & send invitation / reminder -----
app.get('/interviews/:id/email', requireAdmin, adminInterview, (req, res) => {
  const i = req.interview;
  if (i.status === 'draft') return res.redirect(`/interviews/${i.id}`);
  if (!i.email) return res.redirect(`/interviews/${i.id}/edit`);
  const type = req.query.type === 'reminder' ? 'reminder' : 'invite';
  res.send(EV.compose({ interview: i, type, msg: mail.compose(type, i, linkFor(req)(i)) }));
});
app.post('/interviews/:id/email', requireAdmin, adminInterview, async (req, res) => {
  const i = req.interview;
  if (i.status === 'draft') return res.redirect(`/interviews/${i.id}`);
  const type = req.body.type === 'reminder' ? 'reminder' : 'invite';
  const msg = { subject: String(req.body.subject || '').slice(0, 300), body: String(req.body.body || '').slice(0, 20000) };
  if (!i.email || !msg.subject.trim() || !msg.body.trim()) {
    return res.status(400).send(EV.compose({ interview: i, type, msg, error: 'An email address, subject and message are all needed.' }));
  }
  const link = linkFor(req)(i);
  const r = await mail.send(i.id, { type, to: i.email, ...msg, link });
  if (r.status !== 'sent') return res.status(502).send(EV.compose({ interview: i, type, msg, error: `The email could not be sent: ${r.error}` }));
  res.redirect(`/interviews/${i.id}?msg=${type}-sent`);
});
app.post('/interviews/:id/reminders', requireAdmin, adminInterview, (req, res) => {
  const on = req.body.on === '1';
  db.update(req.interview.id, { autoReminders: on });
  res.redirect(`/interviews/${req.interview.id}?msg=reminders-${on ? 'on' : 'off'}`);
});
app.get('/interviews/:id/edit', requireAdmin, adminInterview, (req, res) => {
  res.send(V.editForm({ interview: req.interview, options: options(), isNew: false, templates: db.templates() }));
});
app.post('/interviews/:id', requireAdmin, adminInterview, async (req, res) => {
  const i = db.update(req.interview.id, formToInterview(req.body, req.interview));
  if (i.status === 'draft') {
    if (req.body.ready !== '1') return res.redirect(`/interviews/${i.id}?msg=draft-saved`);
    const msg = await goLive(req, i, req.body.sendInvite === '1');
    return res.redirect(`/interviews/${i.id}?msg=${msg}`);
  }
  res.redirect(`/interviews/${i.id}`);
});
app.post('/interviews/:id/duplicate', requireAdmin, adminInterview, (req, res) => {
  const s = req.interview;
  const copy = db.create({
    status: 'draft', // no email yet: keep the link off until it's filled in
    name: `${s.name} (copy)`,
    email: '',
    subject: s.subject,
    issue: s.issue,
    tags: [...(s.tags || [])],
    deadline: s.deadline,
    intro: s.intro,
    photoInstructions: s.photoInstructions,
    maxPhotos: s.maxPhotos,
    autoReminders: s.autoReminders,
    reminderEveryDays: s.reminderEveryDays,
    reminderMax: s.reminderMax,
    remindBeforeDeadline: s.remindBeforeDeadline,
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
  if (req.interview.status === 'draft') return res.redirect(`/interviews/${req.interview.id}`);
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

const { photoPath, downloadName, slug } = X;
app.get('/interviews/:id/photos/:pid', requireAdmin, adminInterview, (req, res) => {
  const i = req.interview;
  const idx = i.photos.findIndex((p) => p.id === req.params.pid);
  if (idx === -1) return res.sendStatus(404);
  const ph = i.photos[idx];
  if (req.query.download) res.attachment(downloadName(i, ph, idx + 1));
  res.sendFile(photoPath(i, ph));
});

app.get('/interviews/:id/export.md', requireAdmin, adminInterview, (req, res) => {
  res.attachment(`${slug(req.interview.name)}-interview.md`).type('text/markdown').send(X.toMarkdown(req.interview));
});
app.get('/interviews/:id/download.zip', requireAdmin, adminInterview, (req, res) => X.interviewZip(res, req.interview));

// ---------- Submissions from the contributor site ----------
function submissionId(v) {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
function submissionProblem(res, err) {
  if (!(err instanceof S.SubmissionsError)) console.error('Submission request failed:', err);
  res.status(err.status || 500).send(SV.problem(err instanceof S.SubmissionsError ? err.message : 'Something went wrong. Try again in a few minutes.'));
}
app.get('/submissions/photos/:pid(\\d+)', requireAdmin, async (req, res) => {
  try {
    const query = req.query.preview ? '?preview=1' : req.query.download ? '?download=1' : '';
    const r = await S.photo(req.params.pid, query);
    const type = r.headers.get('content-type') || '';
    if (!/^image\/(jpeg|png|webp)$/.test(type)) return res.sendStatus(502);
    res.set('Content-Type', type);
    for (const h of ['content-length', 'content-disposition']) if (r.headers.get(h)) res.set(h, r.headers.get(h));
    res.set('Cache-Control', 'private, max-age=3600');
    await pipeline(Readable.fromWeb(r.body), res);
  } catch (err) {
    if (res.headersSent) res.destroy();
    else res.sendStatus(err.status || 502);
  }
});
app.get('/submissions/:sid(\\d+)', requireAdmin, async (req, res) => {
  try {
    const s = await S.get(req.params.sid);
    res.send(SV.detail({ s, interview: S.interviewFor(s.id), flash: req.query.msg === 'saved' ? { text: 'Saved.' } : null }));
  } catch (err) {
    submissionProblem(res, err);
  }
});
app.post('/submissions/:sid(\\d+)', requireAdmin, async (req, res) => {
  const { status, destination, notes } = req.body;
  if (!Object.hasOwn(S.STATUS, status) || !Object.hasOwn(S.DESTINATIONS, destination)) return res.status(400).send(SV.problem("That choice isn't available. Nothing was saved."));
  try {
    await S.update(req.params.sid, { status, destination, notes: String(notes || '') });
    res.redirect(`/submissions/${req.params.sid}?msg=saved`);
  } catch (err) {
    submissionProblem(res, err);
  }
});
app.post('/submissions/:sid(\\d+)/delete', requireAdmin, async (req, res) => {
  try {
    await S.remove(req.params.sid);
    res.redirect('/');
  } catch (err) {
    submissionProblem(res, err);
  }
});

// ---------- WordPress ----------
function wpOptions(body) {
  return {
    title: String(body.title || '').trim().slice(0, 300),
    intro: String(body.intro || '').slice(0, 5000),
    categoryId: parseInt(body.categoryId, 10) || '',
    questionStyle: body.questionStyle === 'heading' ? 'heading' : 'bold',
    photos: ['spread', 'end', 'none'].includes(body.photos) ? body.photos : 'spread',
    featured: body.featured === '1',
    useTags: body.useTags === '1',
  };
}
// Preview of the post body, with the photos shown from this app
function wpPreview(i, o) {
  const media = o.photos === 'none' ? [] : i.photos.map((ph) => ({ id: 0, url: `/interviews/${i.id}/photos/${ph.id}`, caption: WP.captionFor(ph) }));
  const body = WP.buildContent(i, { ...o, media: o.featured ? media.slice(1) : media, photoPlacement: o.photos });
  const featured = o.featured && media[0] ? `<p class="muted small">Featured image:</p><figure><img src="${media[0].url}" alt=""></figure><hr>` : '';
  return featured + body.replace(/<!-- \/?wp:[^>]*-->\n?/g, '');
}
async function renderWpPage(req, res, extra = {}) {
  const i = req.interview;
  let cats = null;
  try {
    cats = await WP.categories();
  } catch (err) {
    extra.error = extra.error || `Couldn't load categories from WordPress: ${err.message}`;
  }
  const values = extra.values || {};
  const o = { ...wpOptions({ photos: 'spread', featured: '1', useTags: '1' }), ...values };
  res.send(PV.sendPage({ interview: i, cats, previewHtml: wpPreview(i, o), ...extra }));
}
app.get('/interviews/:id/wordpress', requireAdmin, adminInterview, (req, res) => {
  if (!WP.configured()) return res.redirect('/settings#wordpress');
  renderWpPage(req, res);
});
// Draft the opening paragraph with Hostinger AI. The page starts it, then asks until it's ready.
app.post('/interviews/:id/intro-draft', requireAdmin, adminInterview, (req, res) => {
  if (!WP.configured()) return res.json({ state: 'failed', error: 'Connect WordPress in Settings first.' });
  if (!IW.hasMaterial(req.interview)) return res.json({ state: 'failed', error: 'There are no notes or answers to work from yet.' });
  IW.start(req.interview, String(req.body.tone || ''));
  res.json({ state: 'writing' });
});
app.get('/interviews/:id/intro-draft', requireAdmin, adminInterview, (req, res) => {
  res.set('Cache-Control', 'no-store').json(IW.status(req.interview.id));
});
app.post('/interviews/:id/wordpress', requireAdmin, adminInterview, async (req, res) => {
  if (!WP.configured()) return res.redirect('/settings#wordpress');
  const i = req.interview;
  const o = wpOptions(req.body);
  if (!o.title) return renderWpPage(req, res, { error: 'Please give the post a title.', values: o });
  try {
    const r = await WP.sendInterview(i, o);
    const fresh = db.get(i.id);
    db.update(i.id, { wordpress: [...(fresh.wordpress || []), { ...r.post, at: db.now(), photos: r.photos }] });
    const warn = r.warnings.length ? `&warn=${encodeURIComponent(r.warnings.join(' '))}` : '';
    res.redirect(`/interviews/${i.id}?msg=wp-sent${warn}`);
  } catch (err) {
    console.error('WordPress send failed:', err.message);
    renderWpPage(req, res, { error: err instanceof WP.WPError ? err.message : `Something went wrong: ${err.message}`, values: o });
  }
});

app.post('/interviews/:id/save-template', requireAdmin, adminInterview, (req, res) => {
  const i = req.interview;
  const base = i.subject ? `${i.subject} template` : `Template from ${i.name}`;
  const names = new Set(db.templates().map((t) => t.name));
  let name = base;
  for (let n = 2; names.has(name); n++) name = `${base} (${n})`;
  const t = db.saveTemplate(null, {
    name,
    description: `Made from the interview with ${i.name}.`,
    questions: i.questions.map((q) => ({ ...q, id: db.newId(4) })),
    intro: i.intro || '',
    photoInstructions: i.photoInstructions || '',
    maxPhotos: i.maxPhotos ?? 10,
    subject: i.subject || '',
    tags: [...(i.tags || [])],
    fields: (i.fields || []).map((f) => ({ label: f.label, value: '' })),
  });
  res.redirect(`/templates/${t.id}/edit?msg=from-interview`);
});

// ---------- Question templates ----------
function formToTemplate(b) {
  return {
    name: String(b.tname || '').trim().slice(0, 120) || 'Untitled template',
    description: String(b.description || '').trim().slice(0, 300),
    subject: String(b.subject || '').trim().slice(0, 200),
    tags: parseTags(b.tags),
    fields: parseFields(b.fieldsJson),
    questions: parseQuestions(b.questionsJson),
    intro: String(b.intro || '').slice(0, 10000),
    photoInstructions: String(b.photoInstructions || '').slice(0, 5000),
    maxPhotos: parseMaxPhotos(b.maxPhotos),
  };
}
function setDefault(id, on) {
  if (on) db.saveSettings({ defaultTemplateId: id });
  else if (db.defaultTemplateId() === id) db.saveSettings({ defaultTemplateId: '' });
}
function adminTemplate(req, res, next) {
  const t = db.getTemplate(req.params.tid);
  if (!t) return res.status(404).send(V.notFound('Template not found.'));
  req.template = t;
  next();
}
const TFLASH = {
  saved: 'Template saved.',
  created: 'Template created.',
  deleted: 'Template deleted.',
  copied: 'Template duplicated. Rename it and make your changes.',
  'default': 'Default template updated.',
  'from-interview': "Template created from this interview's questions. Give it a name and adjust it if you like.",
};
app.get('/templates', requireAdmin, (req, res) => {
  res.send(TV.list({ templates: db.templates(), defaultId: db.defaultTemplateId(), flash: TFLASH[req.query.msg] }));
});
app.get('/templates/new', requireAdmin, (req, res) => {
  const t = { name: '', description: '', questions: [], intro: '', photoInstructions: '', maxPhotos: 10, subject: '', tags: [], fields: [] };
  res.send(TV.form({ template: t, isNew: true, options: options(), isDefault: false }));
});
app.post('/templates', requireAdmin, (req, res) => {
  const t = db.saveTemplate(null, formToTemplate(req.body));
  setDefault(t.id, req.body.makeDefault === '1');
  res.redirect('/templates?msg=created');
});
app.get('/templates/:tid/edit', requireAdmin, adminTemplate, (req, res) => {
  const t = req.template;
  res.send(TV.form({ template: t, isNew: false, options: options(), isDefault: db.defaultTemplateId() === t.id, flash: TFLASH[req.query.msg] }));
});
app.post('/templates/:tid', requireAdmin, adminTemplate, (req, res) => {
  db.saveTemplate(req.template.id, formToTemplate(req.body));
  setDefault(req.template.id, req.body.makeDefault === '1');
  res.redirect('/templates?msg=saved');
});
app.post('/templates/:tid/duplicate', requireAdmin, adminTemplate, (req, res) => {
  const s = req.template;
  const t = db.saveTemplate(null, {
    ...JSON.parse(JSON.stringify(s)),
    id: undefined,
    name: `${s.name} (copy)`,
    questions: s.questions.map((q) => ({ ...q, id: db.newId(4) })),
  });
  res.redirect(`/templates/${t.id}/edit?msg=copied`);
});
app.post('/templates/:tid/default', requireAdmin, adminTemplate, (req, res) => {
  setDefault(req.template.id, true);
  res.redirect('/templates?msg=default');
});
app.post('/templates/:tid/delete', requireAdmin, adminTemplate, (req, res) => {
  db.removeTemplate(req.template.id);
  res.redirect('/templates?msg=deleted');
});

// ---------- Settings ----------
const cronUrl = (req) => `${baseUrl(req)}/cron/reminders`;
function renderSettings(req, res, flash) {
  res.send(EV.settingsPage({ s: mail.settings(), flash, cronUrl: cronUrl(req), lastRun: db.getSettings().lastReminderCheck }));
}
app.get('/settings', requireAdmin, (req, res) => {
  const msgs = { saved: { text: 'Settings saved.' }, reset: { text: 'Email wording reset to the original.' }, 'wp-removed': { text: 'WordPress disconnected.' }, 'contrib-removed': { text: 'Contributor site disconnected.' } };
  renderSettings(req, res, msgs[req.query.msg]);
});
app.post('/settings', requireAdmin, (req, res) => {
  const b = req.body;
  let tz = String(b.timeZone || '').trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    return renderSettings(req, res, { error: true, text: `"${tz}" isn't a time zone I recognise. Try one from the list, e.g. America/New_York.` });
  }
  const hour = (v, d) => Math.max(0, Math.min(23, Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d));
  db.saveSettings({
    replyTo: String(b.replyTo || '').trim().slice(0, 200),
    timeZone: tz,
    sendFromHour: hour(b.sendFromHour, 9),
    sendUntilHour: Math.max(hour(b.sendUntilHour, 18), hour(b.sendFromHour, 9) + 1),
    autoReminders: b.autoReminders === '1',
    reminderEveryDays: Math.max(1, Math.min(60, parseInt(b.reminderEveryDays, 10) || 4)),
    reminderMax: Math.max(0, Math.min(20, parseInt(b.reminderMax, 10) || 0)),
    remindBeforeDeadline: b.remindBeforeDeadline === '1',
    inviteSubject: String(b.inviteSubject || '').slice(0, 300) || mail.DEFAULTS.inviteSubject,
    inviteBody: String(b.inviteBody || '').slice(0, 20000) || mail.DEFAULTS.inviteBody,
    reminderSubject: String(b.reminderSubject || '').slice(0, 300) || mail.DEFAULTS.reminderSubject,
    reminderBody: String(b.reminderBody || '').slice(0, 20000) || mail.DEFAULTS.reminderBody,
  });
  res.redirect('/settings?msg=saved');
});
app.post('/settings/wordpress', requireAdmin, async (req, res) => {
  let url = String(req.body.wpUrl || '').trim().replace(/\/+$/, '').replace(/\/wp-admin.*$/, '');
  if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
  const patch = { wpUrl: url.slice(0, 300), wpUser: String(req.body.wpUser || '').trim().slice(0, 200) };
  const pass = String(req.body.wpAppPassword || '').trim();
  if (pass) patch.wpAppPassword = pass.slice(0, 200);
  db.saveSettings(patch);
  try {
    const me = await WP.testConnection();
    renderSettings(req, res, { text: `WordPress connected as ${me.name}${me.roles ? ` (${me.roles})` : ''}. You can now send interviews as draft posts.` });
  } catch (err) {
    renderSettings(req, res, { error: true, text: `Saved, but the connection test failed: ${err.message}` });
  }
});
app.post('/settings/wordpress/remove', requireAdmin, (req, res) => {
  db.saveSettings({ wpUrl: '', wpUser: '', wpAppPassword: '' });
  res.redirect('/settings?msg=wp-removed');
});
app.post('/settings/contributor', requireAdmin, async (req, res) => {
  let url;
  try {
    url = new URL(String(req.body.contribUrl || '').trim());
  } catch {
    return renderSettings(req, res, { error: true, text: "That contributor site address isn't valid. It should look like https://contributor.yourmagazine.com" });
  }
  // The key must not travel unencrypted, except to this same computer when testing
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    return renderSettings(req, res, { error: true, text: 'The contributor site address must start with https://' });
  }
  const key = String(req.body.contribKey || '').trim().slice(0, 200);
  if (!key && url.origin !== S.config().url) {
    return renderSettings(req, res, { error: true, text: 'Paste the connection key as well when you change the address.' });
  }
  db.saveSettings({ contribUrl: url.origin, ...(key ? { contribKey: key } : {}) });
  try {
    const n = (await S.list()).length;
    renderSettings(req, res, { text: `Contributor site connected. It has ${n} submission${n === 1 ? '' : 's'}.` });
  } catch (err) {
    renderSettings(req, res, { error: true, text: `Saved, but the connection test failed: ${err.message}` });
  }
});
app.post('/settings/contributor/remove', requireAdmin, (req, res) => {
  db.saveSettings({ contribUrl: '', contribKey: '' });
  res.redirect('/settings?msg=contrib-removed');
});
app.post('/settings/reset-templates', requireAdmin, (req, res) => {
  const d = mail.DEFAULTS;
  db.saveSettings({ inviteSubject: d.inviteSubject, inviteBody: d.inviteBody, reminderSubject: d.reminderSubject, reminderBody: d.reminderBody });
  res.redirect('/settings?msg=reset');
});
app.post('/settings/test-email', requireAdmin, async (req, res) => {
  const to = String(req.body.to || '').trim();
  try {
    await mail.sendRaw({
      to,
      subject: `Test email from ${process.env.PUBLICATION_NAME || 'Interview Intake'}`,
      body: `This is a test from your interview app.\n\nIf you're reading this, invitations and reminders will send correctly.\n\n${baseUrl(req)}`,
    });
    renderSettings(req, res, { text: `Test email sent to ${to}. Check that inbox (and its spam folder).` });
  } catch (err) {
    renderSettings(req, res, { error: true, text: `The test email failed: ${err.message}` });
  }
});

// ---------- Automatic reminders ----------
// The host puts the app to sleep when idle, so reminders are checked (a) by an hourly
// scheduled job that opens /cron/reminders, and (b) whenever the app is being used.
let lastBase = process.env.BASE_URL || '';
let lastCheck = 0;
let lastCronHit = 0;
async function checkReminders() {
  lastCheck = Date.now();
  if (!lastBase) return { sent: 0, skipped: 'no BASE_URL yet' };
  const base = lastBase.replace(/\/$/, '');
  const r = await mail.runDue((i) => `${base}/i/${i.token}`);
  if (!r.skipped) db.saveSettings({ lastReminderCheck: db.now() });
  if (r.sent) console.log(`Sent ${r.sent} automatic reminder(s)`);
  return r;
}
app.get('/cron/reminders', async (req, res) => {
  if (!process.env.BASE_URL) lastBase = baseUrl(req);
  if (Date.now() - lastCronHit < 10e3) return res.type('text').send('ok (checked recently)');
  lastCronHit = Date.now();
  try {
    await checkReminders();
    res.type('text').send('ok');
  } catch (err) {
    console.error('Reminder check failed:', err);
    res.status(500).type('text').send('error');
  }
});
setInterval(() => checkReminders().catch((e) => console.error('Reminder check failed:', e)), 15 * 60e3).unref();

// ---------- Interviewee routes ----------
function interviewee(req, res, next) {
  const i = db.byToken(req.params.token);
  if (!i) return res.status(404).send(V.notFound());
  if (i.status === 'draft') {
    // Drafts: the editor gets a read-only preview; everyone else is told it isn't ready
    if (req.method === 'GET' && !req.params.pid && isAdmin(req)) {
      res.set('Cache-Control', 'no-store');
      return res.send(V.intervieweePage(i, { preview: true }));
    }
    if (req.method !== 'GET' || req.params.pid) return res.status(409).json({ error: "This interview isn't open yet." });
    return res.status(404).send(V.notFound("This interview isn't ready yet. Please check back later or contact the editor."));
  }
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
