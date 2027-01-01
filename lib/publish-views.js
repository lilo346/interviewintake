// Screens for publishing: WordPress settings card, the send-to-WordPress page, and the interview's Publish card.
const { ASSET_V, esc, layout, fmtDate, para } = require('./views');
const wp = require('./wordpress');
const IW = require('./intro-writer');

function settingsCard() {
  const c = wp.config();
  const fromEnv = !!(process.env.WP_URL || process.env.WP_USER || process.env.WP_APP_PASSWORD);
  return `<div class="card" id="wordpress">
    <h2>WordPress</h2>
    <p class="muted small">Send finished interviews to your WordPress blog as <strong>draft posts</strong>, with photos, captions and credits. Nothing is published until you press Publish in WordPress.</p>
    ${
      fromEnv
        ? `<p class="small">Connection is set by environment variables on the server (<code>WP_URL</code>, <code>WP_USER</code>, <code>WP_APP_PASSWORD</code>).</p>`
        : `<form method="post" action="/settings/wordpress" class="stack-sm">
      <div class="grid2">
        <label>Blog address<input type="url" name="wpUrl" placeholder="https://yourmagazine.com" value="${esc(c.url)}" required></label>
        <label>WordPress username<input name="wpUser" value="${esc(c.user)}" autocomplete="off" required></label>
      </div>
      <label>Application password ${c.pass ? '<span class="muted">(saved; leave blank to keep it)</span>' : ''}
        <input type="password" name="wpAppPassword" autocomplete="new-password" placeholder="${c.pass ? '•••• •••• •••• ••••' : 'xxxx xxxx xxxx xxxx xxxx xxxx'}" ${c.pass ? '' : 'required'}></label>
      <details class="small"><summary>How to get an application password</summary>
        <ol>
          <li>Log in to WordPress and go to <strong>Users → Profile</strong> (use an account with the Author, Editor or Administrator role).</li>
          <li>Scroll to <strong>Application Passwords</strong>, type a name such as <em>Interview app</em> and click <strong>Add New Application Password</strong>.</li>
          <li>Copy the password it shows (it is only shown once) and paste it here. It isn't your normal login password, and you can revoke it there at any time.</li>
        </ol>
      </details>
      <div class="row gap wrap"><button class="btn btn-small">Save & test connection</button></div>
    </form>
    ${c.url ? `<form method="post" action="/settings/wordpress/remove" onsubmit="return confirm('Disconnect WordPress? Existing posts are not affected.')" style="margin-top:10px"><button class="linkish small">Disconnect WordPress</button></form>` : ''}`
    }
  </div>`;
}

function publishCard(i) {
  const posts = i.wordpress || [];
  const last = posts[posts.length - 1];
  return `<div class="card">
    <h2>Publish</h2>
    ${
      last
        ? `<p class="small">Sent to WordPress ${fmtDate(last.at, true)} as a draft.<br><a href="${esc(last.editLink)}" target="_blank" rel="noopener">Open the draft in WordPress ↗</a></p>`
        : ''
    }
    <div class="stack-sm">
      ${
        wp.configured()
          ? `<a class="btn btn-small full ${last ? 'btn-ghost' : ''}" href="/interviews/${i.id}/wordpress">${last ? 'Send again as a new draft' : 'Send to WordPress'}</a>`
          : `<p class="muted small">Connect your WordPress blog in <a href="/settings#wordpress">Settings</a> to send interviews there as draft posts.</p>`
      }
      <a class="btn btn-ghost btn-small full" href="/interviews/${i.id}/download.zip">Download text & photos (.zip)</a>
    </div>
  </div>`;
}

function sendPage({ interview: i, cats, error, values = {}, previewHtml }) {
  const v = {
    title: `Interview: ${i.name}`,
    questionStyle: 'bold',
    photos: 'spread',
    featured: true,
    useTags: true,
    intro: '',
    categoryId: '',
    ...values,
  };
  const answered = i.questions.filter((q) => (i.answers[q.id] || '').trim()).length;
  const sel = (a, b) => (String(a) === String(b) ? 'selected' : '');
  return layout(
    `Send to WordPress: ${i.name}`,
    `<div class="page-head"><div><a class="muted small" href="/interviews/${i.id}">← ${esc(i.name)}</a><h1>Send to WordPress</h1></div></div>
    ${error ? `<p class="notice error">${esc(error)}</p>` : ''}
    ${i.status !== 'submitted' ? `<p class="notice">${esc(i.name)} hasn't submitted yet (${answered} of ${i.questions.length} questions answered). You can still send what's there.</p>` : ''}
    <form method="post" action="/interviews/${i.id}/wordpress" class="stack" id="wp-form">
      <div class="card">
        <p class="muted small" style="margin-top:0">Creates a <strong>draft</strong> on <strong>${esc(wp.config().url)}</strong>. Unanswered questions are left out. You can edit everything in WordPress before publishing.</p>
        <label>Post title<input name="title" required value="${esc(v.title)}"></label>
        ${i.notes ? `<details class="notes-help"><summary>Your private notes on ${esc(i.name)} <span class="muted">(for writing the intro; not sent to WordPress)</span></summary><div class="notes-box" tabindex="0" role="region" aria-label="Private notes">${para(i.notes)}</div></details>` : ''}
        <label>Opening paragraph <span class="muted">(optional, appears before the Q&A)</span><textarea name="intro" rows="3" placeholder="We sat down with ${esc(i.name)} to talk about…">${esc(v.intro)}</textarea></label>
        ${
          IW.hasMaterial(i)
            ? `<div class="intro-writer" id="intro-writer" data-url="/interviews/${i.id}/intro-draft">
          <label>Tone<select id="intro-tone">${Object.entries(IW.TONES).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
          <button type="button" class="btn btn-ghost btn-small" id="intro-draft">Draft intro</button>
          <p class="muted small">Sends your private notes and their answers to Hostinger AI on your WordPress site. Check the draft before you use it: it can get details wrong.</p>
          <p class="notice" id="intro-status" role="status" hidden></p>
        </div>`
            : '<p class="muted small">Draft intro appears here once there are notes or answers to work from.</p>'
        }
        <div class="grid2">
          <label>Category${
            cats
              ? `<select name="categoryId"><option value="">(WordPress default)</option>${cats.map((c) => `<option value="${c.id}" ${sel(c.id, v.categoryId)}>${c.parent ? '— ' : ''}${esc(c.name)}</option>`).join('')}</select>`
              : `<select name="categoryId" disabled><option>Couldn't load categories</option></select>`
          }</label>
          <label>Question style<select name="questionStyle">
            <option value="bold" ${sel('bold', v.questionStyle)}>Bold question, answer below</option>
            <option value="heading" ${sel('heading', v.questionStyle)}>Questions as headings</option>
          </select></label>
          <label>Photos${i.photos.length ? ` <span class="muted">(${i.photos.length})</span>` : ''}<select name="photos" ${i.photos.length ? '' : 'disabled'}>
            <option value="spread" ${sel('spread', v.photos)}>Spread through the article</option>
            <option value="end" ${sel('end', v.photos)}>All at the end</option>
            <option value="none" ${sel('none', v.photos)}>Don't include photos</option>
          </select></label>
        </div>
        <label class="check"><input type="checkbox" name="featured" value="1" ${v.featured ? 'checked' : ''} ${i.photos.length ? '' : 'disabled'}> Use the first photo as the featured image</label><br>
        <label class="check"><input type="checkbox" name="useTags" value="1" ${v.useTags ? 'checked' : ''} ${(i.tags || []).length ? '' : 'disabled'}> Add the interview's tags${(i.tags || []).length ? ` (${esc(i.tags.join(', '))})` : ' (none)'}</label>
      </div>
      <div class="row gap"><button class="btn" id="wp-send">Create WordPress draft</button><a class="btn btn-ghost" href="/interviews/${i.id}">Cancel</a>
        <span class="muted small" id="wp-wait" hidden>Uploading photos and creating the draft… this can take a minute.</span></div>
    </form>
    ${previewHtml ? `<div class="card" style="margin-top:18px"><h2>Preview of the post text</h2><div class="wp-preview">${previewHtml}</div></div>` : ''}
    <script>document.getElementById('wp-form').addEventListener('submit',function(){var b=document.getElementById('wp-send');b.disabled=true;b.textContent='Sending…';document.getElementById('wp-wait').hidden=false;});</script>
    <script src="/static/intro-writer.js?v=${ASSET_V}"></script>`,
    { admin: true }
  );
}

module.exports = { settingsCard, publishCard, sendPage };
