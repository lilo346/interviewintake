// Pages for stories and requests sent through the contributor site.
const V = require('./views');
const S = require('./submissions');
const { esc, layout, fmtDate } = V;

const badge = (s) => {
  const [label, color] = S.STATUS[s] || [s, 'grey'];
  return `<span class="badge badge-${color}">${esc(label)}</span>`;
};
const para = (text) =>
  String(text || '')
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('');
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const words = (t) => (String(t).trim().match(/\S+/g) || []).length;

// One dashboard row, in the same columns as an interview
function row(s) {
  return `<tr>
      <td><a class="strong" href="/submissions/${s.id}">${esc(s.title)}</a>
        <div class="small muted">${S.isRequest(s) ? '' : 'by '}${esc(s.name)}</div></td>
      <td>${esc(s.type_name)}</td>
      <td>${S.isRequest(s) ? 'Creator Request Inbox' : 'Story Request Inbox'}</td>
      <td>${s.destination ? esc(S.DESTINATIONS[s.destination]) : '<span class="muted">—</span>'}</td>
      <td>${badge(s.status)}</td>
      <td class="muted">${plural(s.photo_count, 'photo')}</td>
      <td class="muted">—</td>
      <td class="muted">${fmtDate(s.created_at)}</td>
      <td class="right"><a class="btn btn-ghost btn-small" href="/submissions/${s.id}">Open</a></td>
    </tr>`;
}

function answer(a) {
  if (!a.value) return '';
  let body;
  if (a.type === 'url' && /^https?:\/\//i.test(a.value)) body = `<p><a href="${esc(a.value)}" target="_blank" rel="noopener noreferrer">${esc(a.value)}</a></p>`;
  else if (a.type === 'date') body = `<p>${fmtDate(a.value)}</p>`;
  else body = para(a.value);
  return `<section class="sub-answer">
    <div class="row-between"><h3>${esc(a.label)}</h3>${
      a.type === 'article' ? `<span class="small muted nowrap">${plural(words(a.value), 'word')} · <button type="button" class="linkish" data-copy="${esc(a.value)}">Copy text</button></span>` : ''
    }</div>
    <div class="answer">${body}</div></section>`;
}

function detail({ s, interview, flash }) {
  const asked = S.isRequest(s);
  const options = (list, sel) => Object.entries(list).map(([k, v]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(Array.isArray(v) ? v[0] : v)}</option>`).join('');
  return layout(
    s.title,
    `<div class="page-head">
      <div><a class="muted small" href="/">← Dashboard</a>
        <h1>${esc(s.title)} ${badge(s.status)}</h1>
        <p class="muted">${asked ? 'Asked to be featured' : `${esc(s.type_name)} by ${esc(s.byline || s.name)}`}, sent ${fmtDate(s.created_at, true)}</p>
      </div>
      ${interview ? '' : `<a class="btn ${asked ? '' : 'btn-ghost'}" href="/interviews/new?submission=${s.id}">Start interview</a>`}
    </div>
    ${flash ? `<p class="notice ${flash.error ? 'error' : 'ok'}">${esc(flash.text)}</p>` : ''}
    ${interview ? `<p class="notice">You started an interview from this. <a href="/interviews/${interview.id}">Open the interview with ${esc(interview.name)}</a></p>` : ''}
    <div class="layout-2">
      <div class="stack">
        <div class="card">${(s.answers || []).map(answer).join('')}</div>
        <div class="card">
          <div class="row-between"><h2>Photos</h2><span class="muted">${s.photos.length}</span></div>
          ${
            s.photos.length
              ? `<div class="photo-grid">${s.photos
                  .map(
                    (p) => `<figure class="photo">
              <a href="/submissions/photos/${p.id}" target="_blank"><img loading="lazy" src="/submissions/photos/${p.id}?preview=1" alt="${esc(p.original)}"></a>
              <figcaption><p class="small muted">${esc(p.original)} · ${p.width} × ${p.height} · ${size(p.bytes)}</p>
                <a class="small" href="/submissions/photos/${p.id}?download=1">Download</a></figcaption></figure>`
                  )
                  .join('')}</div>`
              : '<p class="muted">None sent.</p>'
          }
          ${s.credits ? `<h3 style="margin-top:16px">Credits</h3>${para(s.credits)}` : ''}
        </div>
      </div>
      <aside class="stack">
        <form class="card" method="post" action="/submissions/${s.id}">
          <h2>Your decision</h2>
          <label>Status<select name="status">${options(S.STATUS, s.status)}</select></label>
          <label>Going to<select name="destination">${options(S.DESTINATIONS, s.destination)}</select></label>
          <label>Private notes<textarea name="notes" rows="5" maxlength="10000">\n${esc(s.notes)}</textarea></label>
          <button class="btn btn-small full">Save</button>
        </form>
        <div class="card">
          <h2>From</h2>
          <p><strong>${esc(s.name)}</strong><br><a href="mailto:${esc(encodeURIComponent(s.email).replace('%40', '@'))}">${esc(s.email)}</a>${s.social ? `<br>${esc(s.social)}` : ''}</p>
          ${s.bio ? para(s.bio) : ''}
        </div>
        <form method="post" action="/submissions/${s.id}/delete" onsubmit="return confirm('Delete this submission and its photos for good? This cannot be undone.')">
          <button class="btn btn-danger btn-small full">Delete submission</button></form>
      </aside>
    </div>
    <script src="/static/admin.js?v=${V.ASSET_V}"></script>`,
    { admin: true }
  );
}

const problem = (msg) =>
  layout('Submission unavailable', `<div class="card empty"><h1>Submission unavailable</h1><p>${esc(msg)}</p><a class="btn btn-ghost" href="/">Back to the dashboard</a></div>`, { admin: true });

function settingsCard() {
  const c = S.config();
  return `<div class="card" id="contributor">
    <h2>Contributor submissions</h2>
    <p class="muted small">Shows stories and feature requests from your contributor site on the dashboard. They stay stored on that site.</p>
    <form method="post" action="/settings/contributor" class="stack-sm">
      <div class="grid2">
        <label>Contributor site address<input type="url" name="contribUrl" placeholder="https://contributor.yourmagazine.com" value="${esc(c.url)}" required></label>
        <label>Connection key ${c.key ? '<span class="muted">(saved; leave blank to keep it)</span>' : ''}<input type="password" name="contribKey" autocomplete="new-password" ${c.key ? '' : 'required'}></label>
      </div>
      <p class="muted small">To get a key, sign in to the contributor site's admin, open <strong>Connection</strong> and press <strong>Make a key</strong>.</p>
      <div class="row gap wrap"><button class="btn btn-small">Save & test connection</button></div>
    </form>
    ${c.key ? `<form method="post" action="/settings/contributor/remove" onsubmit="return confirm('Disconnect the contributor site? Submissions stay there.')" style="margin-top:10px"><button class="linkish small">Disconnect the contributor site</button></form>` : ''}
  </div>`;
}

module.exports = { row, detail, problem, settingsCard };
