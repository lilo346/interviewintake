// Tiny JSON-file datastore. Plenty for a magazine's interview volume,
// no database server or native modules needed (easy to host anywhere).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// The host may run more than one copy of the app at once, so always re-read the
// file when another process has changed it, instead of trusting memory.
let state = { interviews: [] };
let loadedSig = null;
const sig = (st) => `${st.mtimeMs}:${st.size}:${st.ino}`;
function load() {
  let st;
  try {
    st = fs.statSync(DB_FILE);
  } catch {
    return; // no file yet
  }
  if (sig(st) === loadedSig) return;
  state = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  loadedSig = sig(st);
}
load();

function persist() {
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, DB_FILE);
  loadedSig = sig(fs.statSync(DB_FILE));
}

const newId = (bytes = 6) => crypto.randomBytes(bytes).toString('hex');
const newToken = () => crypto.randomBytes(18).toString('base64url');
const now = () => new Date().toISOString();

function all() {
  load();
  return state.interviews;
}
function get(id) {
  load();
  return state.interviews.find((i) => i.id === id);
}
function byToken(token) {
  load();
  return state.interviews.find((i) => i.token === token);
}

function create(data) {
  load();
  const interview = {
    id: newId(),
    token: newToken(),
    status: 'not_started',
    answers: {},
    photos: [],
    createdAt: now(),
    updatedAt: now(),
    firstOpenedAt: null,
    lastActivityAt: null,
    submittedAt: null,
    ...data,
  };
  state.interviews.push(interview);
  persist();
  return interview;
}

function update(id, patch) {
  const i = get(id); // get() reloads first
  if (!i) return null;
  Object.assign(i, patch, { updatedAt: now() });
  persist();
  return i;
}

function remove(id) {
  load();
  const idx = state.interviews.findIndex((i) => i.id === id);
  if (idx === -1) return;
  state.interviews.splice(idx, 1);
  persist();
  fs.rmSync(path.join(UPLOAD_DIR, id), { recursive: true, force: true });
}

function getSettings() {
  load();
  return state.settings || {};
}
function saveSettings(patch) {
  load();
  state.settings = { ...(state.settings || {}), ...patch };
  persist();
  return state.settings;
}

// Append to an interview's email log (re-reading first so nothing is lost)
// ----- Question templates -----
const STANDARD_QUESTIONS = [
  'Tell us a little about yourself and what you do.',
  'How did you get started?',
  'What are you working on right now that excites you?',
  'What has been the biggest challenge along the way, and how did you handle it?',
  'What would you like our readers to know or take away?',
  'Where can readers find you or learn more?',
];
// The first time templates are used, the questions every interview used to start with become "Standard interview".
function ensureTemplates() {
  load();
  if (Array.isArray(state.templates)) return;
  state.templates = [
    {
      id: 'standard',
      name: 'Standard interview',
      description: 'General questions that work for most people.',
      questions: STANDARD_QUESTIONS.map((text) => ({ id: newId(4), text, help: '', required: false })),
      intro: '',
      photoInstructions: '',
      maxPhotos: 10,
      subject: '',
      tags: [],
      fields: [],
      createdAt: now(),
      updatedAt: now(),
    },
  ];
  state.settings = { ...(state.settings || {}), defaultTemplateId: 'standard' };
  persist();
}
function templates() {
  ensureTemplates();
  return [...state.templates].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}
function getTemplate(id) {
  ensureTemplates();
  return state.templates.find((t) => t.id === id);
}
function saveTemplate(id, data) {
  ensureTemplates();
  let t = id && state.templates.find((x) => x.id === id);
  if (t) Object.assign(t, data, { updatedAt: now() });
  else {
    t = { ...data, id: newId(), createdAt: now(), updatedAt: now() };
    state.templates.push(t);
  }
  persist();
  return t;
}
function removeTemplate(id) {
  ensureTemplates();
  state.templates = state.templates.filter((t) => t.id !== id);
  if ((state.settings || {}).defaultTemplateId === id) state.settings.defaultTemplateId = '';
  persist();
}
function defaultTemplateId() {
  ensureTemplates();
  return (state.settings || {}).defaultTemplateId || '';
}

function logEmail(id, entry) {
  const i = get(id);
  if (!i) return null;
  i.emails = i.emails || [];
  const rec = { id: newId(4), at: now(), ...entry };
  i.emails.push(rec);
  persist();
  return rec;
}
function updateEmail(id, emailId, patch) {
  const i = get(id);
  const rec = i && (i.emails || []).find((e) => e.id === emailId);
  if (!rec) return null;
  Object.assign(rec, patch);
  persist();
  return rec;
}

function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(DATA_DIR, '.session-secret');
  // 'wx' = only create if missing, so copies starting together all end up with the same key
  try {
    fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  let key = '';
  for (let n = 0; n < 50 && key.length < 64; n++) key = fs.readFileSync(f, 'utf8').trim(); // other copy may be mid-write
  return key;
}

module.exports = { DATA_DIR, UPLOAD_DIR, all, get, byToken, create, update, remove, persist, newId, now, secret, getSettings, saveSettings, logEmail, updateEmail, templates, getTemplate, saveTemplate, removeTemplate, defaultTemplateId };
