// Screens for email: compose (invite/reminder), the interview's email card, and Settings.
const { esc, layout, fmtDate } = require('./views');
const mail = require('./email');

const HOURS = Array.from({ length: 24 }, (_, h) => [h, new Date(2000, 0, 1, h).toLocaleTimeString('en-US', { hour: 'numeric' })]);
const COMMON_ZONES = [
  ['America/New_York', 'Eastern Time (New York)'],
  ['America/Chicago', 'Central Time (Chicago)'],
  ['America/Denver', 'Mountain Time (Denver)'],
  ['America/Phoenix', 'Mountain Time, no DST (Phoenix)'],
  ['America/Los_Angeles', 'Pacific Time (Los Angeles)'],
  ['America/Anchorage', 'Alaska Time (Anchorage)'],
  ['Pacific/Honolulu', 'Hawaii Time (Honolulu)'],
  ['Europe/London', 'UK (London)'],
  ['Asia/Tokyo', 'Japan (Tokyo)'],
];
let ALL_ZONES;
try {
  ALL_ZONES = Intl.supportedValuesOf('timeZone');
} catch {
  ALL_ZONES = COMMON_ZONES.map(([z]) => z).concat('UTC');
}
function zoneSelect(current) {
  const opt = (z, label) => `<option value="${esc(z)}" ${z === current ? 'selected' : ''}>${esc(label || z.replace(/_/g, ' '))}</option>`;
  const common = new Set(COMMON_ZONES.map(([z]) => z));
  const rest = ALL_ZONES.filter((z) => !common.has(z));
  if (current && !common.has(current) && !rest.includes(current)) rest.unshift(current);
  return `<select name="timeZone" required>
    <optgroup label="Common">${COMMON_ZONES.map(([z, l]) => opt(z, l)).join('')}</optgroup>
    <optgroup label="All time zones">${rest.map((z) => opt(z)).join('')}</optgroup>
  </select>`;
}

function setupHelp() {
  return `<div class="notice">
    <strong>Email isn't set up yet.</strong> In Hostinger, add these environment variables to the app and redeploy:
    <table class="kv small">
      <tr><td><code>SMTP_HOST</code></td><td><code>smtp.hostinger.com</code></td></tr>
      <tr><td><code>SMTP_PORT</code></td><td><code>465</code></td></tr>
      <tr><td><code>SMTP_USER</code></td><td>the mailbox address, e.g. <code>interviews@yourdomain.com</code></td></tr>
      <tr><td><code>SMTP_PASS</code></td><td>that mailbox's password</td></tr>
      <tr><td><code>MAIL_FROM_NAME</code></td><td>optional: the sender name (defaults to your magazine name)</td></tr>
    </table>
  </div>`;
}

// Sidebar card on the interview page
function emailCard(i) {
  const configured = mail.configured();
  const emails = i.emails || [];
  const sent = emails.filter((e) => e.status === 'sent');
  const invited = sent.some((e) => e.type === 'invite');
  const reminders = sent.filter((e) => e.type === 'reminder').length;
  const cfg = mail.reminderConfig(i);
  const next = mail.nextReminder(i);
  const open = i.status !== 'submitted';
  if (i.status === 'draft') {
    return `<div class="card"><h2>Email</h2><p class="muted small">${i.email ? `The invitation to ${esc(i.email)} can go out when you make this interview ready.` : 'Add an email address (<a href="/interviews/' + i.id + '/edit">Edit</a>) to send the invitation once this interview is ready.'} Drafts never get reminders.</p></div>`;
  }
  if (!i.email) {
    return `<div class="card"><h2>Email</h2><p class="muted small">Add an email address (<a href="/interviews/${i.id}/edit">Edit</a>) to send the invitation and reminders.</p></div>`;
  }
  const label = { invite: 'Invitation', reminder: 'Reminder' };
  return `<div class="card">
    <h2>Email</h2>
    ${!configured ? `<p class="small error">Email isn't set up yet. See <a href="/settings">Settings</a>.</p>` : ''}
    <dl class="meta">
      <dt>To</dt><dd>${esc(i.email)}</dd>
      <dt>Invitation</dt><dd>${invited ? `Sent ${fmtDate(sent.find((e) => e.type === 'invite').at, true)}` : '<strong>Not sent yet</strong>'}</dd>
      <dt>Reminders</dt><dd>${reminders} sent${open ? ` · auto ${cfg.on ? `every ${cfg.every} day${cfg.every === 1 ? '' : 's'}, up to ${cfg.max}` : 'off'}` : ''}</dd>
      ${open ? `<dt>Next</dt><dd>${next.at ? (next.at <= new Date() ? 'Due now (goes out within the hour)' : fmtDate(next.at.toISOString(), true)) : esc(next.none)}</dd>` : ''}
    </dl>
    <div class="stack-sm" style="margin-top:14px">
      ${open || !invited ? `<a class="btn btn-small full ${invited ? 'btn-ghost' : ''}" href="/interviews/${i.id}/email?type=invite">${invited ? 'Resend invitation' : 'Send invitation'}</a>` : ''}
      ${invited && open ? `<a class="btn btn-small full" href="/interviews/${i.id}/email?type=reminder">Send reminder now</a>` : ''}
      ${open ? `<form method="post" action="/interviews/${i.id}/reminders"><input type="hidden" name="on" value="${cfg.on ? '0' : '1'}"><button class="btn btn-ghost btn-small full">${cfg.on ? 'Pause automatic reminders' : 'Turn on automatic reminders'}</button></form>` : ''}
    </div>
    ${
      emails.length
        ? `<details class="small email-log"><summary class="muted">Email history (${emails.length})</summary><ul>${[...emails]
            .reverse()
            .map(
              (e) => `<li><strong>${label[e.type] || esc(e.type)}</strong>${e.auto ? ' <span class="muted">(automatic)</span>' : ''} · ${fmtDate(e.at, true)}
              ${e.status === 'sent' ? '' : e.status === 'failed' ? `<div class="error">Failed: ${esc(e.error)}</div>` : `<div class="muted">${esc(e.status)}</div>`}
              <div class="muted">${esc(e.subject)}</div></li>`
            )
            .join('')}</ul></details>`
        : ''
    }
  </div>`;
}

function compose({ interview: i, type, msg, error }) {
  const configured = mail.configured();
  const title = type === 'invite' ? 'Send invitation' : 'Send reminder';
  return layout(
    `${title}: ${i.name}`,
    `<div class="page-head"><div><a class="muted small" href="/interviews/${i.id}">← ${esc(i.name)}</a><h1>${title}</h1></div></div>
    ${!configured ? setupHelp() : ''}
    ${error ? `<p class="notice error">${esc(error)}</p>` : ''}
    <form method="post" action="/interviews/${i.id}/email" class="card compose">
      <input type="hidden" name="type" value="${esc(type)}">
      <label>To<input value="${esc(i.email)}" disabled></label>
      <label>Subject<input name="subject" required value="${esc(msg.subject)}"></label>
      <label>Message<textarea name="body" rows="18" required>${esc(msg.body)}</textarea></label>
      <p class="muted small">This was filled in from your template in <a href="/settings">Settings</a>. Changes here only affect this email. Keep the link in the message: in the email it becomes an "Open your interview" button.</p>
      <div class="row gap"><button class="btn" ${configured ? '' : 'disabled'}>Send email</button><a class="btn btn-ghost" href="/interviews/${i.id}">Cancel</a></div>
    </form>`,
    { admin: true }
  );
}

function settingsPage({ s, flash, cronUrl, lastRun }) {
  const configured = mail.configured();
  const hourOpts = (sel) => HOURS.map(([h, l]) => `<option value="${h}" ${h === Number(sel) ? 'selected' : ''}>${l}</option>`).join('');
  return layout(
    'Settings',
    `<div class="page-head"><h1>Settings</h1></div>
    ${flash ? `<p class="notice ${flash.error ? 'error' : 'ok'}">${esc(flash.text)}</p>` : ''}
    <div class="stack">
      <div class="card">
        <h2>Email sending</h2>
        ${
          configured
            ? `<p>Emails are sent from <strong>${esc(mail.fromAddress())}</strong> through <code>${esc(process.env.SMTP_HOST)}</code>.</p>
            <form method="post" action="/settings/test-email" class="row gap wrap">
              <input type="email" name="to" required placeholder="Send a test email to…" style="max-width:320px" value="${esc(s.replyTo)}">
              <button class="btn btn-ghost btn-small">Send test email</button>
            </form>`
            : setupHelp()
        }
        <p class="muted small" style="margin-top:14px">Automatic reminders are checked whenever the app is in use, and every hour by a scheduled job that opens
        <code>${esc(cronUrl)}</code>. ${lastRun ? `Last check: ${fmtDate(lastRun, true)}.` : 'No check has run yet.'}</p>
      </div>

      <form method="post" action="/settings" class="stack">
        <div class="card">
          <h2>Sender & schedule</h2>
          <div class="grid2">
            <label>Reply-to address <span class="muted">(where interviewees' replies go: your own email)</span><input type="email" name="replyTo" value="${esc(s.replyTo)}"></label>
            <label>Your time zone${zoneSelect(s.timeZone)}</label>
            <label>Only send reminders from<select name="sendFromHour">${hourOpts(s.sendFromHour)}</select></label>
            <label>…until<select name="sendUntilHour">${hourOpts(s.sendUntilHour)}</select></label>
          </div>
          <h3>Defaults for new interviews</h3>
          <label class="check"><input type="checkbox" name="autoReminders" value="1" ${s.autoReminders ? 'checked' : ''}> Send automatic reminders until they submit</label>
          <div class="grid2" style="margin-top:10px">
            <label>Remind every (days)<input type="number" min="1" max="60" name="reminderEveryDays" value="${esc(s.reminderEveryDays)}"></label>
            <label>Maximum reminders<input type="number" min="0" max="20" name="reminderMax" value="${esc(s.reminderMax)}"></label>
          </div>
          <label class="check"><input type="checkbox" name="remindBeforeDeadline" value="1" ${s.remindBeforeDeadline ? 'checked' : ''}> Also remind 2 days before the deadline</label>
        </div>

        <div class="card">
          <h2>Invitation email</h2>
          <label>Subject<input name="inviteSubject" required value="${esc(s.inviteSubject)}"></label>
          <label>Message<textarea name="inviteBody" rows="14" required>${esc(s.inviteBody)}</textarea></label>
        </div>
        <div class="card">
          <h2>Reminder email</h2>
          <label>Subject<input name="reminderSubject" required value="${esc(s.reminderSubject)}"></label>
          <label>Message<textarea name="reminderBody" rows="14" required>${esc(s.reminderBody)}</textarea></label>
        </div>
        <div class="card">
          <h3>Placeholders you can use</h3>
          <table class="kv small">${Object.entries(mail.PLACEHOLDERS)
            .map(([k, v]) => `<tr><td><code>${k}</code></td><td>${esc(v)}</td></tr>`)
            .join('')}</table>
        </div>
        <div class="row gap"><button class="btn">Save settings</button></div>
      </form>
      <form method="post" action="/settings/reset-templates" onsubmit="return confirm('Replace both email templates with the original wording?')">
        <button class="linkish small">Reset email wording to the original</button>
      </form>
      ${require('./submission-views').settingsCard()}
      ${require('./publish-views').settingsCard()}
    </div>`,
    { admin: true }
  );
}

// Small status line under the badge on the dashboard
function dashboardLine(i) {
  if (i.status === 'draft') return '<div class="small muted">Link off until ready</div>';
  if (!i.email) return '<div class="small muted">No email</div>';
  const emails = i.emails || [];
  const last = emails[emails.length - 1];
  if (last && last.status === 'failed') return '<div class="small error">Email failed</div>';
  const sent = emails.filter((e) => e.status === 'sent');
  const inv = sent.find((e) => e.type === 'invite');
  if (!inv) return i.status === 'submitted' ? '' : '<div class="small muted">Not invited yet</div>';
  const r = sent.filter((e) => e.type === 'reminder').length;
  return `<div class="small muted">Invited ${fmtDate(inv.at)}${r ? ` · ${r} reminder${r === 1 ? '' : 's'}` : ''}</div>`;
}

module.exports = { emailCard, compose, settingsPage, dashboardLine };
