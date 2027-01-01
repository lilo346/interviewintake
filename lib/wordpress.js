// Send an interview to a WordPress site as a draft post, using the WordPress REST API
// and an Application Password (WordPress → Users → Profile → Application Passwords).
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { photoPath, paragraphs } = require('./exporter');

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif', '.tif': 'image/tiff', '.tiff': 'image/tiff' };

function config() {
  const s = db.getSettings();
  return {
    url: String(process.env.WP_URL || s.wpUrl || '').replace(/\/+$/, ''),
    user: process.env.WP_USER || s.wpUser || '',
    pass: process.env.WP_APP_PASSWORD || s.wpAppPassword || '',
  };
}
const configured = () => {
  const c = config();
  return !!(c.url && c.user && c.pass);
};

class WPError extends Error {}

// "Caption (Photo: Credit)", or just one of them
function captionFor(ph) {
  const cap = String(ph.caption || '').trim();
  const credit = String(ph.credit || '').trim();
  if (cap && credit) return `${cap} (Photo: ${credit})`;
  return cap || (credit ? `Photo: ${credit}` : '');
}

async function wp(method, endpoint, { json, body, headers = {}, timeout = 60e3 } = {}) {
  const c = config();
  const url = endpoint.startsWith('http') ? endpoint : `${c.url}/wp-json/wp/v2${endpoint}`;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: 'Basic ' + Buffer.from(`${c.user}:${c.pass}`).toString('base64'),
        Accept: 'application/json',
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: json ? JSON.stringify(json) : body,
      signal: AbortSignal.timeout(timeout),
      redirect: 'follow',
    });
  } catch (err) {
    throw new WPError(`Couldn't reach ${c.url} (${err.name === 'TimeoutError' ? 'timed out' : err.cause?.code || err.message}).`);
  }
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!res.ok || data === null) {
    const code = data && data.code;
    const fail = (message) => Object.assign(new WPError(message), { status: res.status, code });
    if (res.status === 401 || code === 'invalid_username' || code === 'incorrect_password' || code === 'rest_not_logged_in')
      throw fail('WordPress rejected the username or application password.');
    if (res.status === 403 || code === 'rest_cannot_create' || code === 'rest_cannot_edit')
      throw fail("This WordPress user isn't allowed to do that. It needs the Author, Editor or Administrator role.");
    if (res.status === 404 && !data) throw fail(`No WordPress REST API found at ${c.url}. Check the site address.`);
    if (data === null) throw fail(`WordPress sent an unexpected reply (HTTP ${res.status}). A security plugin may be blocking the REST API.`);
    throw fail(`WordPress said: ${String(data.message || code || res.status).replace(/<[^>]+>/g, '')}`);
  }
  return data;
}

async function testConnection() {
  const me = await wp('GET', '/users/me?context=edit');
  const caps = me.capabilities || {};
  const roles = (me.roles || []).join(', ');
  if (!caps.edit_posts && !caps.publish_posts && !(me.roles || []).some((r) => ['administrator', 'editor', 'author'].includes(r)))
    throw new WPError(`Connected as ${me.name}, but this user (${roles || 'no role'}) can't create posts.`);
  return { name: me.name, roles };
}

async function categories() {
  const list = await wp('GET', '/categories?per_page=100&orderby=name&order=asc&_fields=id,name,parent');
  return list.map((c) => ({ id: c.id, name: c.name, parent: c.parent }));
}

async function tagIds(names) {
  const ids = [];
  for (const name of names) {
    const found = await wp('GET', `/tags?search=${encodeURIComponent(name)}&per_page=100&_fields=id,name`);
    const exact = found.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (exact) ids.push(exact.id);
    else {
      try {
        ids.push((await wp('POST', '/tags', { json: { name } })).id);
      } catch {
        /* user may not be allowed to create tags: skip */
      }
    }
  }
  return ids;
}

async function uploadPhoto(i, ph, index) {
  const file = photoPath(i, ph);
  const ext = path.extname(ph.filename).toLowerCase();
  const name = `${String(i.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'interview'}-${index + 1}${ext}`;
  const media = await wp('POST', '/media', {
    body: fs.readFileSync(file),
    headers: { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"` },
    timeout: 180e3,
  });
  const caption = captionFor(ph);
  if (caption || ph.caption) {
    await wp('POST', `/media/${media.id}`, { json: { caption, alt_text: ph.caption || `Photo of ${i.name}` } }).catch(() => {});
  }
  const sizes = media.media_details?.sizes || {};
  return { id: media.id, url: (sizes.large || sizes.full || {}).source_url || media.source_url, caption };
}

// ----- Block markup -----
const e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pBlock = (html) => `<!-- wp:paragraph -->\n<p>${html}</p>\n<!-- /wp:paragraph -->`;
const hBlock = (text) => `<!-- wp:heading {"level":3} -->\n<h3 class="wp-block-heading">${e(text)}</h3>\n<!-- /wp:heading -->`;
const imgBlock = (m) =>
  `<!-- wp:image {"id":${m.id},"sizeSlug":"large","linkDestination":"none"} -->\n<figure class="wp-block-image size-large"><img src="${e(m.url)}" alt="" class="wp-image-${m.id}"/>${m.caption ? `<figcaption class="wp-element-caption">${e(m.caption)}</figcaption>` : ''}</figure>\n<!-- /wp:image -->`;

function buildContent(i, { questionStyle, intro, media, photoPlacement }) {
  const blocks = [];
  paragraphs(intro).forEach((p) => blocks.push(pBlock(e(p).replace(/\n/g, '<br>'))));
  const answered = i.questions.filter((q) => (i.answers[q.id] || '').trim());
  // Where photos go: spread evenly between answers, or all at the end
  const after = new Map();
  if (photoPlacement === 'spread' && answered.length) {
    media.forEach((m, k) => {
      const slot = Math.min(answered.length - 1, Math.round(((k + 1) * answered.length) / (media.length + 1)) - 1);
      const at = Math.max(0, slot);
      after.set(at, [...(after.get(at) || []), m]);
    });
  }
  answered.forEach((q, n) => {
    blocks.push(questionStyle === 'heading' ? hBlock(q.text) : pBlock(`<strong>${e(q.text)}</strong>`));
    paragraphs(i.answers[q.id]).forEach((p) => blocks.push(pBlock(e(p).replace(/\n/g, '<br>'))));
    (after.get(n) || []).forEach((m) => blocks.push(imgBlock(m)));
  });
  if (photoPlacement !== 'spread' || !answered.length) media.forEach((m) => blocks.push(imgBlock(m)));
  return blocks.join('\n\n');
}

// Upload photos and create the draft. Returns { post, warnings }.
async function sendInterview(i, opts) {
  const warnings = [];
  const uploaded = [];
  if (opts.photos !== 'none') {
    for (const [n, ph] of i.photos.entries()) {
      if (!fs.existsSync(photoPath(i, ph))) continue;
      try {
        uploaded.push(await uploadPhoto(i, ph, n));
      } catch (err) {
        warnings.push(`Photo "${ph.original}" wasn't uploaded: ${err.message}`);
      }
    }
  }
  const featured = opts.featured && uploaded.length ? uploaded[0] : null;
  const inBody = featured ? uploaded.slice(1) : uploaded;
  const post = {
    title: opts.title,
    status: 'draft',
    content: buildContent(i, { questionStyle: opts.questionStyle, intro: opts.intro, media: inBody, photoPlacement: opts.photos }),
  };
  if (featured) post.featured_media = featured.id;
  if (opts.categoryId) post.categories = [opts.categoryId];
  if (opts.useTags && (i.tags || []).length) {
    const ids = await tagIds(i.tags).catch(() => []);
    if (ids.length) post.tags = ids;
  }
  const created = await wp('POST', '/posts', { json: post });
  return {
    post: { id: created.id, link: created.link, editLink: `${config().url}/wp-admin/post.php?post=${created.id}&action=edit`, title: opts.title },
    warnings,
    photos: uploaded.length,
  };
}

module.exports = { config, wp, configured, testConnection, categories, sendInterview, buildContent, captionFor, WPError };
