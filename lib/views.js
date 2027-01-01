// Server-rendered HTML templates.
const PUB = () => process.env.PUBLICATION_NAME || 'Interview Intake';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
// Plain text -> paragraphs with line breaks
function para(text) {
  return String(text || '')
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}
function fmtDate(iso, withTime = false) {
  if (!iso) return '';
  const dateOnly = iso.length === 10;
  const d = new Date(dateOnly ? iso + 'T12:00:00' : iso);
  const opts = { month: 'short', day: 'numeric', year: 'numeric' };
  if (withTime) Object.assign(opts, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  // Real timestamps are shown in the magazine's time zone (Settings), not the server's.
  // Plain dates (like deadlines) are calendar days and stay as typed.
  if (!dateOnly) {
    try {
      opts.timeZone = require('./email').settings().timeZone;
      new Intl.DateTimeFormat('en-US', { timeZone: opts.timeZone });
    } catch {
      delete opts.timeZone;
    }
  }
  return d.toLocaleString('en-US', opts);
}

const STATUS = {
  draft: ['Draft', 'draft'],
  not_started: ['Not opened', 'grey'],
  opened: ['Opened', 'blue'],
  in_progress: ['In progress', 'amber'],
  submitted: ['Submitted', 'green'],
};
const badge = (s) => {
  const [label, color] = STATUS[s] || [s, 'grey'];
  return `<span class="badge badge-${color}">${label}</span>`;
};

function progress(i) {
  const total = i.questions.length;
  const answered = i.questions.filter((q) => (i.answers[q.id] || '').trim()).length;
  return { answered, total, photos: i.photos.length };
}

// Changes whenever the static files change, so browsers fetch new versions after a deploy
const ASSET_V = (() => {
  const h = require('crypto').createHash('sha1');
  for (const f of ['style.css', 'public.css', 'theme.js', 'admin.js', 'interview.js']) {
    try {
      h.update(require('fs').readFileSync(require('path').join(__dirname, '..', 'public', f)));
    } catch {}
  }
  return h.digest('hex').slice(0, 10);
})();

const THEME_BTN = (cls) =>
  `<button type="button" class="theme-toggle ${cls}" aria-label="Switch theme"><span class="icon-moon" aria-hidden="true">☾</span><span class="icon-sun" aria-hidden="true">☀</span></button>`;

// Extra head and theme button for the pages interviewees see
const PUBLIC_HEAD = `
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@600&family=Open+Sans:wdth,wght@75..100,400..800&display=swap">
<link rel="stylesheet" href="/static/public.css?v=${ASSET_V}">
<link rel="icon" type="image/svg+xml" href="/static/icon.svg">`;
const lineIcon = (cls, d) =>
  `<svg class="${cls}" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const PUBLIC_THEME_BTN = `<button type="button" class="theme-toggle floating" aria-label="Switch theme">${lineIcon('icon-moon', 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z')}${lineIcon('icon-sun', 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41')}</button>`;
const pubLogo = () => `<div class="pub" role="img" aria-label="${esc(PUB())}"></div>`;

function layout(title, body, { admin = false, bodyClass = '' } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)}</title>
<script src="/static/theme.js?v=${ASSET_V}"></script>
<link rel="stylesheet" href="/static/style.css?v=${ASSET_V}">${bodyClass === 'public' ? PUBLIC_HEAD : ''}
</head>
<body class="${bodyClass}">
${
  admin
    ? `<header class="topbar"><a class="brand" href="/">${esc(PUB())} <span>Interviews</span></a>
  <nav><a href="/">Dashboard</a><a href="/templates">Templates</a><a href="/settings">Settings</a><a class="btn btn-small" href="/interviews/new">+ New interview</a>
  ${THEME_BTN('')}<form method="post" action="/logout"><button class="linkish">Log out</button></form></nav></header>`
    : ''
}
<main class="${admin ? 'container' : 'container narrow'}">${body}</main>
${admin ? '' : bodyClass === 'public' ? PUBLIC_THEME_BTN : THEME_BTN('floating')}
</body>
</html>`;
}

function login(error) {
  return layout(
    'Log in',
    `<div class="card login">
      <h1>${esc(PUB())}</h1>
      <p class="muted">Interview intake: editor login</p>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      <form method="post" action="/login">
        <label>Password<input type="password" name="password" autofocus required></label>
        <button class="btn">Log in</button>
      </form>
    </div>`
  );
}

// ---------- Dashboard ----------
function dashboard({ interviews, submissions = [], hiddenDeclined = 0, newSubmissions = 0, connected = false, submissionsError = '', filters, options, counts, linkFor }) {
  const SUB = require('./submissions');
  const subRow = require('./submission-views').row;
  const opt = (list, sel) =>
    list.map((v) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const groupKey = filters.group || 'issue';
  // Build export links that keep the current filters
  const exportQs = (extra) => {
    const q = {};
    for (const k of ['q', 'issue', 'subject', 'status', 'tag', 'source']) if (filters[k]) q[k] = filters[k];
    return new URLSearchParams({ ...q, ...extra }).toString();
  };
  const groupParam = (i) =>
    groupKey === 'issue' ? { issue: i.issue || '__none__' } : groupKey === 'subject' ? { subject: i.subject || '__none__' } : groupKey === 'status' ? { status: i.status } : {};
  const groups = new Map();
  for (const i of interviews) {
    let k;
    if (groupKey === 'issue') k = i.issue || 'No issue assigned';
    else if (groupKey === 'subject') k = i.subject || 'No subject';
    else if (groupKey === 'status') k = (STATUS[i.status] || [i.status])[0];
    else k = 'All interviews';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  const sortedGroups = [...groups.entries()].sort(([a], [b]) => {
    if (a.startsWith('No ')) return 1;
    if (b.startsWith('No ')) return -1;
    return a.localeCompare(b, undefined, { numeric: true });
  });

  const row = (i) => {
    const p = progress(i);
    const overdue = i.deadline && i.status !== 'submitted' && new Date(i.deadline + 'T23:59:59') < new Date();
    return `<tr>
      <td><a class="strong" href="/interviews/${i.id}">${esc(i.name)}</a>
        ${i.tags?.length ? `<div class="tags">${i.tags.map((t) => `<a class="tag" href="/?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join('')}</div>` : ''}</td>
      <td>${esc(i.subject)}</td>
      <td>${i.submissionId ? 'Creator Request Inbox' : 'Sent Request'}</td>
      <td>${esc(i.issue)}</td>
      <td>${badge(i.status)}${require('./email-views').dashboardLine(i)}</td>
      <td><span class="muted">${p.answered}/${p.total} answers · ${p.photos} photo${p.photos === 1 ? '' : 's'}</span>
        <div class="bar"><span style="width:${p.total ? Math.round((p.answered / p.total) * 100) : 0}%"></span></div></td>
      <td class="${overdue ? 'overdue' : ''}">${i.deadline ? fmtDate(i.deadline) : '<span class="muted">—</span>'}</td>
      <td class="muted">${fmtDate(i.lastActivityAt || i.updatedAt)}</td>
      <td class="right"><button class="btn btn-ghost btn-small" data-copy="${esc(linkFor(i))}">Copy link</button></td>
    </tr>`;
  };

  // Submissions get their own groups, above the interviews
  const subGroups = new Map();
  for (const s of submissions) {
    const k = groupKey === 'subject' ? s.type_name : groupKey === 'status' ? SUB.STATUS[s.status][0] : 'Sent in to you';
    if (!subGroups.has(k)) subGroups.set(k, []);
    subGroups.get(k).push(s);
  }
  const table = (rows) => `<div class="table-wrap"><table>
          <thead><tr><th>Name</th><th>Subject</th><th>From</th><th>Issue</th><th>Status</th><th>Progress</th><th>Deadline</th><th>Last activity</th><th></th></tr></thead>
          <tbody>${rows.join('')}</tbody>
        </table></div>`;
  // "No grouping" is one list of everything, newest activity first
  const merged = [
    ...interviews.map((i) => [i.lastActivityAt || i.updatedAt, row(i)]),
    ...submissions.map((s) => [s.created_at, subRow(s)]),
  ].sort(([a], [b]) => b.localeCompare(a));
  const sources = connected
    ? `<nav class="tabs" aria-label="Where it came from">${[
        ['', 'Everything'],
        ['invited', 'Sent Request'],
        ['asked', 'Creator Request Inbox'],
        ['stories', 'Story Request Inbox'],
      ]
        .map(([k, l]) => `<a href="/?${esc(new URLSearchParams({ ...(k ? { source: k } : {}), ...(filters.group ? { group: filters.group } : {}) }))}"${k === filters.source ? ' aria-current="page"' : ''}>${l}</a>`)
        .join('')}</nav>`
    : '';

  const anyFilter = filters.source || filters.q || filters.issue || filters.subject || filters.status || filters.tag;

  return layout(
    'Dashboard',
    `<div class="page-head"><h1>${connected ? 'Inbox' : 'Interviews'}</h1></div>
    ${submissionsError ? `<p class="notice error">Submissions can't be shown right now. ${esc(submissionsError)} Your interviews below aren't affected.</p>` : ''}
    <div class="stats${connected ? ' stats-7' : ''}">
      ${connected ? `<a href="/?status=new" class="stat stat-new"><b>${submissionsError ? '–' : newSubmissions}</b><span>New from others</span></a>` : ''}
      <a href="/${connected ? '?source=interviews' : ''}" class="stat"><b>${counts.total}</b><span>${connected ? 'Interviews' : 'Total'}</span></a>
      <a href="/?status=draft" class="stat"><b>${counts.draft || 0}</b><span>Drafts</span></a>
      <a href="/?status=not_started" class="stat"><b>${counts.not_started}</b><span>Not opened</span></a>
      <a href="/?status=opened" class="stat"><b>${counts.opened}</b><span>Opened</span></a>
      <a href="/?status=in_progress" class="stat"><b>${counts.in_progress}</b><span>In progress</span></a>
      <a href="/?status=submitted" class="stat stat-green"><b>${counts.submitted}</b><span>Submitted</span></a>
    </div>
    ${sources}
    <form class="filters" method="get" action="/">
      ${filters.source ? `<input type="hidden" name="source" value="${esc(filters.source)}">` : ''}
      <input type="search" name="q" placeholder="Search names, subjects, answers…" value="${esc(filters.q)}">
      <select name="issue"><option value="">All issues</option>${opt(options.issues, filters.issue)}</select>
      <select name="subject"><option value="">All subjects</option>${opt(options.subjects, filters.subject)}</select>
      <select name="tag"><option value="">All tags</option>${opt(options.tags, filters.tag)}</select>
      <select name="status"><option value="">Any status</option>${Object.entries(STATUS)
        .concat(connected ? Object.entries(SUB.STATUS) : [])
        .map(([k, [l]]) => `<option value="${k}" ${k === filters.status ? 'selected' : ''}>${l}</option>`)
        .join('')}</select>
      <select name="group">${[
        ['issue', 'Group by issue'],
        ['subject', 'Group by subject'],
        ['status', 'Group by status'],
        ['none', 'No grouping'],
      ]
        .map(([k, l]) => `<option value="${k}" ${k === groupKey ? 'selected' : ''}>${l}</option>`)
        .join('')}</select>
      <button class="btn btn-small">Filter</button>
      ${anyFilter ? '<a class="btn btn-ghost btn-small" href="/">Clear</a>' : ''}
      ${interviews.length ? `<a class="btn btn-ghost btn-small" href="/export.zip?${exportQs({})}" title="Download every interview shown below">Export ${anyFilter ? 'these' : 'all'} (.zip)</a>` : ''}
    </form>
    ${
      interviews.length + submissions.length === 0
        ? `<div class="card empty"><p>${anyFilter ? 'Nothing matches these filters.' : 'No interviews yet.'}</p>
           <a class="btn" href="/interviews/new">Create your first interview</a></div>`
        : groupKey === 'none'
        ? `<section class="group">${table(merged.map(([, r]) => r))}</section>`
        : [...subGroups.entries()].map(([g, list]) => `<section class="group">
        <div class="group-head"><h2>${esc(g)} <span class="muted">(${list.length})</span></h2></div>
        ${table(list.map(subRow))}</section>`).join('') +
          sortedGroups
            .map(
              ([g, list]) => `<section class="group">
        <div class="group-head"><h2>${esc(g)} <span class="muted">(${list.length})</span></h2>
            <a class="btn btn-ghost btn-small" href="/export.zip?${exportQs(groupParam(list[0]))}">${groupKey === 'issue' && list[0].issue ? 'Export issue' : 'Export'} (.zip)</a></div>
        ${table(list.map(row))}</section>`
            )
            .join('')
    }
    ${hiddenDeclined ? `<p class="small muted">${hiddenDeclined} declined ${hiddenDeclined === 1 ? 'submission is' : 'submissions are'} hidden. <a href="/?status=declined">Show declined</a></p>` : ''}
    <script src="/static/admin.js?v=${ASSET_V}"></script>`,
    { admin: true }
  );
}

// ---------- Create / edit form ----------
// ----- Form sections shared by the interview form and the template editor -----
const datalist = (id, list) => `<datalist id="${id}">${list.map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;
function fieldsSection(fields, hint) {
  return `<h3>Custom fields <span class="muted">(${hint})</span></h3>
        <div id="fields"></div>
        <button type="button" class="btn btn-ghost btn-small" id="add-field">+ Add field</button>
        <input type="hidden" name="fieldsJson" id="fieldsJson" value="${esc(JSON.stringify(fields || []))}">`;
}
function introCard(intro) {
  return `<div class="card">
        <h2>Message to the interviewee</h2>
        <label>Intro shown at the top of their page<textarea name="intro" rows="4" placeholder="Thanks so much for taking part! Answer as fully as you like…">${esc(intro)}</textarea></label>
      </div>`;
}
function questionsCard(questions) {
  return `<div class="card">
        <div class="row-between"><h2>Questions</h2><span class="muted" id="q-count"></span></div>
        <p class="muted small">Drag the <span aria-hidden="true">⋮⋮</span> handle to change the order.</p>
        <div id="questions"></div>
        <div class="row gap">
          <button type="button" class="btn btn-ghost btn-small" id="add-question">+ Add question</button>
          <button type="button" class="btn btn-ghost btn-small" id="bulk-toggle">Paste a list of questions</button>
        </div>
        <div id="bulk" hidden class="bulk">
          <label>One question per line<textarea id="bulk-text" rows="6"></textarea></label>
          <button type="button" class="btn btn-small" id="bulk-add">Add these questions</button>
        </div>
        <input type="hidden" name="questionsJson" id="questionsJson" value="${esc(JSON.stringify(questions || []))}">
      </div>`;
}
function photosCard(maxPhotos, photoInstructions) {
  return `<div class="card">
        <h2>Photos</h2>
        <div class="grid2">
          <label>Maximum number of photos <span class="muted">(0 turns off photo uploads)</span><input type="number" min="0" max="100" name="maxPhotos" value="${esc(maxPhotos ?? 10)}"></label>
        </div>
        <label>Photo instructions<textarea name="photoInstructions" rows="3" placeholder="High-resolution images please: a headshot plus 2–3 photos of your work. Include who took each photo so we can credit them.">${esc(photoInstructions)}</textarea></label>
      </div>`;
}

// Template picker at the top of the new-interview form
function templatePicker(templates, current) {
  const opts = templates.map((t) => `<option value="${esc(t.id)}" ${t.id === current ? 'selected' : ''}>${esc(t.name)} (${t.questions.length} question${t.questions.length === 1 ? '' : 's'})</option>`).join('');
  const chosen = templates.find((t) => t.id === current);
  return `<div class="card template-pick">
        <div class="row gap wrap" style="align-items:flex-end">
          <label style="flex:1;min-width:240px;margin:0">Start from template
            <select id="template-select">${opts}<option value="blank" ${current === 'blank' ? 'selected' : ''}>Blank (no questions)</option></select></label>
          <a class="btn btn-ghost btn-small" href="/templates">Manage templates</a>
        </div>
        ${chosen && chosen.description ? `<p class="muted small" style="margin:8px 0 0">${esc(chosen.description)}</p>` : ''}
        <p class="muted small" style="margin:6px 0 0">Changing this replaces the questions below. Everything stays editable for this interview only.</p>
      </div>`;
}

const answeredIds = (i) => i.questions.filter((q) => (i.answers[q.id] || '').trim()).map((q) => q.id);

// Apply a template to an interview that already exists. admin.js does the work in the page; nothing is saved until the form is.
function templateApply(templates, i) {
  const data = {
    templates: templates.map((t) => ({
      id: t.id,
      name: t.name,
      subject: t.subject || '',
      tags: (t.tags || []).join(', '),
      intro: t.intro || '',
      photoInstructions: t.photoInstructions || '',
      fields: t.fields || [],
      questions: t.questions.map(({ text, help, required }) => ({ text, help, required })),
    })),
    answered: answeredIds(i),
  };
  const opts = templates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (${t.questions.length} question${t.questions.length === 1 ? '' : 's'})</option>`).join('');
  return `<div class="card template-pick" id="template-apply" data-templates="${esc(JSON.stringify(data))}">
        <div class="row gap wrap" style="align-items:flex-end">
          <label style="flex:1;min-width:240px;margin:0">Apply a template
            <select id="apply-select"><option value="">Choose a template…</option>${opts}</select></label>
          <button type="button" class="btn btn-small" id="apply-replace" disabled>Replace questions</button>
          <button type="button" class="btn btn-ghost btn-small" id="apply-add" disabled>Add to questions</button>
        </div>
        <p class="muted small" style="margin:8px 0 0">Questions that already have an answer are always kept. Subject, tags, intro and photo instructions are filled in only if they're empty. Nothing changes for the interviewee until you save.</p>
        <p class="notice ok" id="apply-status" role="status" style="margin:10px 0 0" hidden><span></span> <button type="button" class="btn btn-ghost btn-small" id="apply-undo">Undo</button></p>
      </div>`;
}

function editForm({ interview, options, isNew, templates, templateId, fromTemplate = {}, submission }) {
  const mailer = require('./email');
  const d = mailer.settings();
  const pick = (k) => interview[k] ?? d[k];
  const i = interview;
  return layout(
    isNew ? 'New interview' : `Edit: ${i.name}`,
    `<div class="page-head"><h1>${isNew ? 'New interview' : `Edit interview: ${esc(i.name)}`}</h1>
      ${!isNew ? `<a class="btn btn-ghost" href="/interviews/${i.id}">Cancel</a>` : ''}</div>
    ${!isNew && !['not_started', 'draft'].includes(i.status) ? `<p class="notice">This interviewee has already opened the link. Changes to the questions show up for them right away, and answers to questions you keep are preserved.</p>` : ''}
    <form method="post" action="${isNew ? '/interviews' : `/interviews/${i.id}`}" id="interview-form" data-editor="interview" class="stack">
      ${submission ? `<input type="hidden" name="submissionId" value="${submission.id}"><p class="notice">Starting from <a href="/submissions/${submission.id}" target="_blank">what ${esc(submission.name)} sent you</a>. Creating this interview marks it as accepted.</p>` : ''}
      ${isNew && templates ? templatePicker(templates, templateId) : ''}
      ${!isNew ? `<input type="hidden" name="knownAnswers" value="${esc(answeredIds(i).join(','))}">` : ''}
      ${!isNew && templates && templates.length ? templateApply(templates, i) : ''}
      <div class="card">
        <h2>Who and where</h2>
        <div class="grid2">
          <label>Interviewee name *<input name="name" required value="${esc(i.name)}"></label>
          <label>Email <span class="muted">(invitation & reminders go here)</span><input type="email" name="email" value="${esc(i.email)}"></label>
          <label>Subject / topic<input name="subject" list="subjects" value="${esc(i.subject)}" placeholder="e.g. Chef profile"${fromTemplate.subject ? ` data-from-template="${esc(fromTemplate.subject)}"` : ''}>${datalist('subjects', options.subjects)}</label>
          <label>Magazine issue<input name="issue" list="issues" value="${esc(i.issue)}" placeholder="e.g. Spring 2027">${datalist('issues', options.issues)}</label>
          <label>Tags <span class="muted">(comma separated)</span><input name="tags" value="${esc((i.tags || []).join(', '))}" placeholder="feature, food, cover story"${fromTemplate.tags ? ` data-from-template="${esc(fromTemplate.tags)}"` : ''}></label>
          <label>Deadline<input type="date" name="deadline" value="${esc(i.deadline)}"></label>
        </div>
        ${fieldsSection(i.fields, 'anything else you want to track: section, writer, photographer, word count…')}
      </div>

      ${introCard(i.intro)}
      ${questionsCard(i.questions)}
      ${photosCard(i.maxPhotos, i.photoInstructions)}

      <div class="card">
        <h2>Email & reminders</h2>
        ${
          isNew || i.status === 'draft'
            ? mailer.configured()
              ? `<p><label class="check"><input type="checkbox" name="sendInvite" value="1" checked> Email the invitation as soon as ${isNew ? 'I create this interview' : 'it is ready'}</label> <span class="muted small">(needs an email address above; you can also send it later. Not sent for drafts.)</span></p>`
              : `<p class="muted small">Email isn't set up yet, so the invitation can't be sent automatically. See <a href="/settings">Settings</a>.</p>`
            : ''
        }
        <label class="check"><input type="checkbox" name="autoReminders" value="1" ${pick('autoReminders') ? 'checked' : ''}> Send automatic reminders until they submit</label>
        <div class="grid2" style="margin-top:10px">
          <label>Remind every (days)<input type="number" min="1" max="60" name="reminderEveryDays" value="${esc(pick('reminderEveryDays'))}"></label>
          <label>Maximum reminders<input type="number" min="0" max="20" name="reminderMax" value="${esc(pick('reminderMax'))}"></label>
        </div>
        <label class="check"><input type="checkbox" name="remindBeforeDeadline" value="1" ${pick('remindBeforeDeadline') ? 'checked' : ''}> Also remind 2 days before the deadline</label>
        <p class="muted small" style="margin-top:10px">Reminders start after the invitation is sent, go out only during the hours set in Settings, and stop as soon as they submit.</p>
      </div>

      <div class="card">
        <h2>Private notes <span class="muted">(only you see these)</span></h2>
        ${submission ? `<p class="muted small">Filled in with everything ${esc(submission.name)} sent you, so it's here when you write the intro. Edit it however you like.</p>` : ''}
        <textarea name="notes" rows="${i.notes ? 12 : 3}" aria-label="Private notes">\n${esc(i.notes)}</textarea>
      </div>

      ${
        isNew || i.status === 'draft'
          ? `<div class="row gap wrap form-actions">
        <button class="btn" name="ready" value="1">${isNew ? 'Create interview & get link' : 'Save & make ready'}</button>
        <button class="btn btn-ghost" name="ready" value="0" formnovalidate>${isNew ? 'Save as draft' : 'Save draft'}</button>
        <span class="muted small">A draft keeps the link switched off and sends no emails until you make it ready.</span>
      </div>`
          : `<div class="row gap"><button class="btn">Save changes</button></div>`
      }
    </form>
    <script src="/static/admin.js?v=${ASSET_V}"></script>`,
    { admin: true }
  );
}

// ---------- Admin interview detail ----------
function photoUrlAdmin(i, p) {
  return `/interviews/${i.id}/photos/${p.id}`;
}

function detail({ interview: i, link, flash }) {
  const p = progress(i);
  const meta = [
    ['Came from', i.submissionId ? `<a href="/submissions/${i.submissionId}">Their submission</a>` : '', true],
    ['Subject', i.subject],
    ['Issue', i.issue],
    ['Email', i.email ? `<a href="mailto:${esc(i.email)}">${esc(i.email)}</a>` : '', true],
    ['Deadline', i.deadline ? fmtDate(i.deadline) : ''],
    ...(i.fields || []).map((f) => [f.label, f.value]),
    ['Created', fmtDate(i.createdAt, true)],
    ['First opened', i.firstOpenedAt ? fmtDate(i.firstOpenedAt, true) : 'Not yet'],
    ['Submitted', i.submittedAt ? fmtDate(i.submittedAt, true) : ''],
  ].filter(([, v]) => v);

  return layout(
    i.name,
    `<div class="page-head">
      <div><a class="muted small" href="/">← Dashboard</a>
        <h1>${esc(i.name)} ${badge(i.status)}</h1>
        ${i.tags?.length ? `<div class="tags">${i.tags.map((t) => `<a class="tag" href="/?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join('')}</div>` : ''}
      </div>
      <div class="row gap wrap">
        <a class="btn btn-ghost btn-small" href="/interviews/${i.id}/edit">Edit</a>
        <a class="btn btn-ghost btn-small" href="/interviews/${i.id}/export.md">Download text (.md)</a>
        <a class="btn btn-ghost btn-small" href="/interviews/${i.id}/download.zip">Download all (.zip)</a>
        ${require('./wordpress').configured() ? `<a class="btn btn-ghost btn-small" href="/interviews/${i.id}/wordpress">Send to WordPress</a>` : ''}
        <form method="post" action="/interviews/${i.id}/duplicate"><button class="btn btn-ghost btn-small" title="Same questions, new interviewee">Duplicate</button></form>
      </div>
    </div>

    ${flash ? `<p class="notice ${flash.error ? 'error' : 'ok'}">${esc(flash.text)}</p>` : ''}
    ${
      i.status === 'draft'
        ? `<div class="card linkbox draft-box">
      <div><strong>Draft: the link is switched off</strong><p class="muted small">${esc(i.name)} can't open it yet, and no invitation or reminders go out. ${i.email ? '' : 'Add an email address if you want to send the invitation from here.'}</p></div>
      <form method="post" action="/interviews/${i.id}/ready" class="row gap wrap" style="justify-content:flex-end">
        ${i.email && require('./email').configured() ? `<label class="check small" style="margin:0"><input type="checkbox" name="sendInvite" value="1" checked> Email the invitation to ${esc(i.email)}</label>` : ''}
        <a class="btn btn-ghost btn-small" href="${esc(link)}" target="_blank" rel="noopener">Preview</a>
        <button class="btn btn-small">Make ready</button>
      </form>
    </div>`
        : `<div class="card linkbox">
      <div><strong>Interviewee link</strong><p class="muted small">Anyone with this link can view and answer this interview. Send it only to ${esc(i.name)}.</p></div>
      <div class="row gap"><input readonly value="${esc(link)}" onclick="this.select()"><button class="btn btn-small" data-copy="${esc(link)}">Copy</button>
      <a class="btn btn-ghost btn-small" href="${esc(link)}" target="_blank" rel="noopener">Open</a></div>
    </div>`
    }

    <div class="layout-2">
      <div class="stack">
        <div class="card">
          <div class="row-between"><h2>Answers</h2><span class="muted">${p.answered} of ${p.total} answered</span></div>
          ${i.intro ? `<details class="small"><summary class="muted">Intro message they saw</summary>${para(i.intro)}</details>` : ''}
          <ol class="qa">
            ${i.questions
              .map(
                (q) => `<li><h3>${esc(q.text)}${q.required ? ' <span class="muted small">(required)</span>' : ''}</h3>
                ${(i.answers[q.id] || '').trim() ? `<div class="answer">${para(i.answers[q.id])}</div>` : '<p class="muted"><em>No answer yet</em></p>'}</li>`
              )
              .join('')}
          </ol>
        </div>

        <div class="card">
          <div class="row-between"><h2>Photos</h2><span class="muted">${i.photos.length}${i.maxPhotos ? ` of up to ${i.maxPhotos}` : ''}</span></div>
          ${
            i.photos.length
              ? `<div class="photo-grid">${i.photos
                  .map(
                    (ph) => `<figure class="photo">
              <a href="${photoUrlAdmin(i, ph)}" target="_blank"><img loading="lazy" src="${photoUrlAdmin(i, ph)}" alt="${esc(ph.caption || ph.original)}" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'noprev',textContent:'No preview (open to view)'}))"></a>
              <figcaption>
                ${ph.caption ? `<p>${esc(ph.caption)}</p>` : '<p class="muted"><em>No caption</em></p>'}
                ${ph.credit ? `<p class="small">Photo: ${esc(ph.credit)}</p>` : ''}
                <p class="small muted">${esc(ph.original)} · ${ph.size >= 1048576 ? (ph.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(ph.size / 1024)) + ' KB'}</p>
                <a class="small" href="${photoUrlAdmin(i, ph)}?download=1">Download</a>
              </figcaption></figure>`
                  )
                  .join('')}</div>`
              : '<p class="muted"><em>No photos uploaded yet.</em></p>'
          }
        </div>
      </div>

      <aside class="stack">
        ${require('./email-views').emailCard(i)}
        ${require('./publish-views').publishCard(i)}
        <div class="card">
          <h2>Details</h2>
          <dl class="meta">${meta.map(([k, v, raw]) => `<dt>${esc(k)}</dt><dd>${raw ? v : esc(v)}</dd>`).join('')}</dl>
        </div>
        ${i.notes ? `<div class="card"><h2>Private notes</h2><div class="notes-box" tabindex="0" role="region" aria-label="Private notes">${para(i.notes)}</div></div>` : ''}
        <div class="card">
          <h2>Actions</h2>
          <div class="stack-sm">
          ${
            i.status === 'draft'
              ? ''
              : i.status === 'submitted'
              ? `<form method="post" action="/interviews/${i.id}/reopen"><button class="btn btn-ghost btn-small full">Reopen so they can edit</button></form>`
              : `<form method="post" action="/interviews/${i.id}/mark-submitted"><button class="btn btn-ghost btn-small full">Mark as submitted (lock)</button></form>`
          }
          <form method="post" action="/interviews/${i.id}/save-template"><button class="btn btn-ghost btn-small full" title="Reuse these questions for future interviews">Save questions as a template</button></form>
          ${i.status === 'not_started' ? `<form method="post" action="/interviews/${i.id}/to-draft"><button class="btn btn-ghost btn-small full" title="Switch the link off again until you're ready">Move back to drafts</button></form>` : ''}
          <form method="post" action="/interviews/${i.id}/new-link" onsubmit="return confirm('The old link will stop working. Continue?')"><button class="btn btn-ghost btn-small full">Generate a new link</button></form>
          <form method="post" action="/interviews/${i.id}/delete" onsubmit="return confirm('Delete this interview and all its answers and photos? This cannot be undone.')"><button class="btn btn-danger btn-small full">Delete interview</button></form>
          </div>
        </div>
      </aside>
    </div>
    <script src="/static/admin.js?v=${ASSET_V}"></script>`,
    { admin: true }
  );
}

// ---------- Interviewee page ----------
function photoCard(i, ph, locked) {
  const src = `/i/${i.token}/photos/${ph.id}`;
  return `<div class="photo-card" data-pid="${ph.id}">
    <img src="${src}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'noprev',textContent:'Preview not available in this browser (file uploaded)'}))">
    <div class="photo-fields">
      ${
        locked
          ? `${ph.caption ? `<p>${esc(ph.caption)}</p>` : ''}${ph.credit ? `<p class="small muted">Photo: ${esc(ph.credit)}</p>` : ''}`
          : `<label>Caption / description<input data-field="caption" value="${esc(ph.caption)}" placeholder="Who or what is in this photo?"></label>
      <label>Photo credit<input data-field="credit" value="${esc(ph.credit)}" placeholder="Who took it?"></label>
      <button type="button" class="linkish danger small" data-delete>Remove photo</button>`
      }
    </div>
  </div>`;
}

function intervieweePage(i, { preview = false } = {}) {
  const locked = i.status === 'submitted';
  const live = !locked && !preview;
  const allowPhotos = (i.maxPhotos ?? 0) > 0;
  return layout(
    `Interview: ${i.name}`,
    `<header class="pub-head">${pubLogo()}
      <h1>Interview with <span class="hl">${esc(i.name)}</span></h1>
      <p class="muted">${[i.subject, i.issue].filter(Boolean).map(esc).join(' · ')}${i.deadline && !locked ? `${i.subject || i.issue ? ' · ' : ''}Please respond by <strong>${fmtDate(i.deadline)}</strong>` : ''}</p>
    </header>
    ${preview ? `<div class="notice preview-note"><strong>Preview.</strong> This is what ${esc(i.name)} will see once the interview is ready. Nothing typed here is saved.</div>` : ''}
    ${
      locked
        ? `<div class="card thanks"><h2>Thank you! Your answers were submitted.</h2><p>Submitted ${fmtDate(i.submittedAt, true)}. If you need to change something, please contact the editor.</p></div>`
        : ''
    }
    ${i.intro ? `<div class="intro">${para(i.intro)}</div>` : ''}
    ${live ? `<p class="muted small">Your answers save automatically as you type, so you can close this page and come back to it later with the same link.</p>` : ''}

    <form id="interview" data-token="${esc(i.token)}" data-max="${i.maxPhotos ?? 0}" class="stack" onsubmit="return false">
      <section class="stack">
        ${i.questions
          .map(
            (q, n) => `<div class="card question">
            <label for="q-${q.id}"><span class="qnum">${n + 1}</span> ${esc(q.text)}${q.required ? ' <span class="req" title="Required">*</span>' : ''}</label>
            ${q.help ? `<p class="muted small">${esc(q.help)}</p>` : ''}
            ${
              locked
                ? `<div class="answer">${para(i.answers[q.id]) || '<p class="muted"><em>No answer</em></p>'}</div>`
                : `<textarea id="q-${q.id}" data-qid="${q.id}" ${q.required ? 'data-required' : ''} rows="5">${esc(i.answers[q.id])}</textarea>`
            }
          </div>`
          )
          .join('')}
      </section>

      ${
        allowPhotos
          ? `<section class="card">
        <h2>Photos</h2>
        ${i.photoInstructions ? para(i.photoInstructions) : '<p>Share photos we can use with the article.</p>'}
        ${
          !locked
            ? `<label class="dropzone" id="dropzone">
            <input type="file" id="photo-input" accept="image/*,.heic,.heif" multiple hidden>
            <strong>Click to choose photos</strong> or drag them here
            <span class="muted small">Up to ${i.maxPhotos} photos · max ${process.env.MAX_PHOTO_MB || 25} MB each · original quality is best</span>
          </label>
          <div id="upload-progress"></div>`
            : ''
        }
        <div id="photos" class="photo-list">${i.photos.map((ph) => photoCard(i, ph, locked)).join('')}</div>
      </section>`
          : ''
      }

      ${
        live
          ? `<div class="submit-bar">
        <span id="save-status" class="muted small">All changes saved</span>
        <button type="button" class="btn btn-large" id="submit-btn">Submit interview</button>
      </div>`
          : ''
      }
    </form>
    ${live ? `<script src="/static/interview.js?v=${ASSET_V}"></script>` : ''}`,
    { bodyClass: 'public' }
  );
}

function notFound(msg = 'This link is not valid. It may have been replaced or removed. Please contact the editor.') {
  return layout('Not found', `<header class="pub-head">${pubLogo()}<h1>Link not <span class="hl">found</span></h1></header><div class="card empty"><p>${esc(msg)}</p></div>`, { bodyClass: 'public' });
}

module.exports = { ASSET_V, datalist, fieldsSection, introCard, questionsCard, photosCard, esc, para, layout, login, dashboard, editForm, detail, intervieweePage, photoCard, notFound, progress, fmtDate, STATUS };
