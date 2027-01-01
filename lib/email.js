// Invitation & reminder emails: templates, sending (SMTP) and the reminder schedule.
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const db = require('./db');

const PUB = () => process.env.PUBLICATION_NAME || 'our magazine';

// ---------- Settings & templates ----------
const DEFAULTS = {
  replyTo: '',
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  sendFromHour: 9,
  sendUntilHour: 18,
  autoReminders: true,
  reminderEveryDays: 4,
  reminderMax: 3,
  remindBeforeDeadline: true,
  inviteSubject: 'Your interview for {publication}',
  inviteBody: `Hi {first_name},

Thank you for doing an interview with {publication}! We've put together some questions for you.

You can answer them here:
{link}

Your answers save automatically, so you can come back to the link any time before you submit. You can also upload photos for the article on the same page.

{deadline_line}

If you have any questions, just reply to this email.

Thank you,
{publication}`,
  reminderSubject: 'Reminder: your interview for {publication}',
  reminderBody: `Hi {first_name},

Just a friendly reminder about your interview with {publication}. {progress_line}

Here's your link:
{link}

{deadline_line}

If you have any questions, just reply to this email.

Thank you,
{publication}`,
};

function settings() {
  return { ...DEFAULTS, ...db.getSettings() };
}

const PLACEHOLDERS = {
  '{name}': 'Full name',
  '{first_name}': 'First name',
  '{publication}': 'Magazine name',
  '{link}': 'Their private interview link',
  '{subject}': 'Interview subject',
  '{issue}': 'Magazine issue',
  '{deadline}': 'Deadline date (blank if none)',
  '{deadline_line}': '"Please send your answers by …" (blank if no deadline or it has passed)',
  '{progress_line}': 'How far they’ve got, e.g. "You’ve answered 3 of 8 questions so far."',
};

function longDate(ymd) {
  return new Date(ymd + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}
function deadlinePassed(i) {
  return i.deadline && new Date(i.deadline + 'T23:59:59') < new Date();
}

function values(i, link) {
  const total = i.questions.length;
  const answered = i.questions.filter((q) => (i.answers[q.id] || '').trim()).length;
  let progress;
  if (answered === 0 && !i.photos.length) progress = "We haven't received your answers yet.";
  else if (answered === 0) progress = 'Thanks for the photos! The questions are still waiting for your answers.';
  else
    progress = `You've answered ${answered} of ${total} question${total === 1 ? '' : 's'} so far. When you're finished, press "Submit interview" at the bottom of the page so we know you're done.`;
  return {
    '{name}': i.name,
    '{first_name}': String(i.name || '').trim().split(/\s+/)[0] || 'there',
    '{publication}': PUB(),
    '{link}': link,
    '{subject}': i.subject || '',
    '{issue}': i.issue || '',
    '{deadline}': i.deadline ? longDate(i.deadline) : '',
    '{deadline_line}': i.deadline && !deadlinePassed(i) ? `Please send your answers by ${longDate(i.deadline)}.` : '',
    '{progress_line}': progress,
  };
}
function fill(template, vals) {
  let out = String(template || '').replace(/\r\n?/g, '\n');
  for (const [k, v] of Object.entries(vals)) out = out.split(k).join(v);
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function compose(type, i, link) {
  const s = settings();
  const vals = values(i, link);
  return {
    to: i.email,
    subject: fill(type === 'invite' ? s.inviteSubject : s.reminderSubject, vals),
    body: fill(type === 'invite' ? s.inviteBody : s.reminderBody, vals),
  };
}

// Plain text -> simple HTML email. A line that is just the interview link becomes a button.
function toHtml(text, link) {
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const linkify = (t) => esc(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#d90000">${u}</a>`);
  const blocks = String(text).replace(/\r\n?/g, '\n').split(/\n{2,}/).map((block) => {
    const lines = block.split('\n');
    return lines
      .map((line) =>
        link && line.trim() === link
          ? `</p><p style="margin:22px 0"><a href="${esc(link)}" style="background:#d90000;color:#ffffff;text-decoration:none;padding:14px 24px;font-family:Montserrat,Arial,sans-serif;font-size:15px;font-weight:600;display:inline-block">Open your interview</a></p><p style="margin:0 0 18px;font-size:13px;color:#666666">Or copy this link: ${linkify(link)}`
          : linkify(line)
      )
      .join('<br>');
  });
  // A PNG with its own charcoal background, so it shows in every email app, light or dark
  const site = link && /^https?:\/\/[^/]+/.exec(link);
  const logo = site ? `<p style="margin:0 0 24px"><img src="${esc(site[0])}/static/logo-email.png" width="280" alt="${esc(PUB())}" style="display:block;border:0;width:280px;max-width:100%;height:auto"></p>` : '';
  return `<div style="font-family:'Open Sans',Arial,sans-serif;font-size:16px;line-height:1.55;color:#2f2f2f;max-width:560px">${logo}${blocks
    .map((b) => `<p style="margin:0 0 16px">${b}</p>`)
    .join('')
    .replace(/<p style="margin:0 0 16px"><\/p>/g, '')}</div>`;
}

// ---------- Sending ----------
function configured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}
let transporter;
function transport() {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT || 465);
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      tls: process.env.SMTP_INSECURE_TLS === 'true' ? { rejectUnauthorized: false } : undefined,
    });
  }
  return transporter;
}
function fromAddress() {
  const addr = process.env.MAIL_FROM || process.env.SMTP_USER;
  const name = process.env.MAIL_FROM_NAME || process.env.PUBLICATION_NAME;
  return name ? `"${name.replace(/"/g, '')}" <${addr}>` : addr;
}

async function sendRaw({ to, subject, body, link }) {
  if (!configured()) throw new Error('Email is not set up yet (see Settings).');
  const s = settings();
  return transport().sendMail({
    from: fromAddress(),
    to,
    replyTo: s.replyTo || undefined,
    subject,
    text: body,
    html: toHtml(body, link),
  });
}

// Send + record in the interview's email history. Never throws; returns the log entry.
async function send(interviewId, { type, to, subject, body, link, auto = false, kind }) {
  const rec = db.logEmail(interviewId, { type, to, subject, auto, ...(kind ? { kind } : {}), status: 'sending' });
  try {
    await sendRaw({ to, subject, body, link });
    const patch = { status: 'sent' };
    db.updateEmail(interviewId, rec.id, patch);
    if (type === 'invite') {
      const i = db.get(interviewId);
      if (i && !i.invitedAt) db.update(interviewId, { invitedAt: rec.at });
    }
    return { ...rec, ...patch };
  } catch (err) {
    console.error(`Email to ${to} failed:`, err.message);
    const patch = { status: 'failed', error: String(err.message).slice(0, 300) };
    db.updateEmail(interviewId, rec.id, patch);
    return { ...rec, ...patch };
  }
}

// ---------- Reminder schedule ----------
const DAY = 864e5;
function reminderConfig(i) {
  const s = settings();
  return {
    on: i.autoReminders ?? s.autoReminders,
    every: Math.max(1, Number(i.reminderEveryDays ?? s.reminderEveryDays) || 4),
    max: Math.max(0, Number(i.reminderMax ?? s.reminderMax) || 0),
    beforeDeadline: i.remindBeforeDeadline ?? s.remindBeforeDeadline,
  };
}

// Local hour/minute in the configured time zone
function localParts(date, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(date)
      .map((x) => [x.type, x.value])
  );
  return { hour: Number(p.hour), ymd: `${p.year}-${p.month}-${p.day}` };
}
// Push a time forward into the allowed sending window (checked hour by hour)
function intoWindow(date, s) {
  let d = new Date(date);
  for (let n = 0; n < 48; n++) {
    const { hour } = localParts(d, s.timeZone);
    if (hour >= s.sendFromHour && hour < s.sendUntilHour) return d;
    d = new Date(Math.ceil((d.getTime() + 1) / 36e5) * 36e5); // next full hour
  }
  return d;
}

// When is the next automatic reminder due? Returns { at: Date, kind } or null with a reason.
function nextReminder(i, now = new Date()) {
  const s = settings();
  const c = reminderConfig(i);
  if (i.status === 'submitted') return { none: 'Submitted, no reminders needed' };
  if (i.status === 'draft') return { none: 'Draft: nothing is sent until it is ready' };
  if (!i.email) return { none: 'No email address' };
  if (!c.on) return { none: 'Automatic reminders are off' };
  const sent = (i.emails || []).filter((e) => e.status === 'sent');
  if (!sent.some((e) => e.type === 'invite')) return { none: 'Starts after the invitation is sent' };
  const last = Math.max(...sent.map((e) => Date.parse(e.at)));
  const autoCount = sent.filter((e) => e.type === 'reminder' && e.auto && e.kind !== 'deadline').length;

  const options = [];
  if (autoCount < c.max) options.push({ at: new Date(last + c.every * DAY), kind: 'regular' });
  if (c.beforeDeadline && i.deadline && !deadlinePassed(i) && !sent.some((e) => e.kind === 'deadline')) {
    const twoBefore = Date.parse(i.deadline + 'T12:00:00') - 2 * DAY;
    const at = new Date(Math.max(twoBefore, last + DAY)); // never right after another email
    if (at < new Date(i.deadline + 'T23:59:59')) options.push({ at, kind: 'deadline' });
  }
  if (!options.length) return { none: autoCount >= c.max ? `All ${c.max} reminders sent` : 'No more reminders scheduled' };
  options.sort((a, b) => a.at - b.at);
  const next = options[0];
  // Don't retry a failed send more than every 6 hours
  const lastFail = (i.emails || []).filter((e) => e.status === 'failed' && e.auto).map((e) => Date.parse(e.at));
  if (lastFail.length) next.at = new Date(Math.max(next.at, Math.max(...lastFail) + 6 * 36e5));
  // An overdue reminder still has to wait for the sending window *now*, not just after its due time
  next.at = intoWindow(new Date(Math.max(next.at, now)), s);
  return next;
}

// Send every reminder that is due. Safe to call often and from several app copies at once.
const LOCK = path.join(db.DATA_DIR, '.reminders.lock');
async function runDue(linkFor) {
  if (!configured()) return { sent: 0, skipped: 'email not configured' };
  try {
    fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
  } catch {
    // someone else is running; take over only if their lock is stale (10 min)
    try {
      if (Date.now() - fs.statSync(LOCK).mtimeMs < 10 * 60e3) return { sent: 0, skipped: 'already running' };
      fs.writeFileSync(LOCK, String(process.pid));
    } catch {
      return { sent: 0, skipped: 'lock error' };
    }
  }
  let sent = 0;
  try {
    const now = new Date();
    for (const i of [...db.all()]) {
      const fresh = db.get(i.id);
      if (!fresh) continue;
      const next = nextReminder(fresh, now);
      if (!next.at || next.at > now) continue;
      const link = linkFor(fresh);
      const msg = compose('reminder', fresh, link);
      const r = await send(fresh.id, { type: 'reminder', auto: true, kind: next.kind, ...msg, link });
      if (r.status === 'sent') sent++;
    }
  } finally {
    fs.rmSync(LOCK, { force: true });
  }
  return { sent };
}

module.exports = { DEFAULTS, PLACEHOLDERS, settings, compose, toHtml, configured, send, sendRaw, nextReminder, reminderConfig, runDue, fromAddress };
