// Drafts an interview's opening paragraphs with Hostinger AI, the plugin on the connected WordPress site.
// The plugin made this address for its own screens, so an update to it could change how this works.
const { config, wp, WPError } = require('./wordpress');
const { paragraphs } = require('./exporter');

const TONES = { friendly: 'Friendly', neutral: 'Neutral', formal: 'Formal', trustworthy: 'Trustworthy', witty: 'Witty' };
const MAX = 10000; // the plugin cuts off anything longer
const NOTES_MAX = 4000;

// The plugin drops anything that looks like a tag, and line breaks
const clean = (s) => String(s || '').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length <= n ? s : `${s.slice(0, Math.max(0, n - 1)).replace(/\s+\S*$/, '')}…`);

const answeredQuestions = (i) => i.questions.filter((q) => (i.answers[q.id] || '').trim());
const hasMaterial = (i) => !!((i.notes || '').trim() || answeredQuestions(i).length);

function brief(i) {
  const head =
    `Write only a short introduction, one or two paragraphs and about 80 to 120 words, for a magazine interview with ${cut(clean(i.name), 200)}. ` +
    'It appears directly above the questions and answers. Introduce who they are and why readers will be interested, and lead into the interview. ' +
    'Use only the facts given here and do not invent any. No headings, no lists, no conclusion, and do not repeat the questions.' +
    (i.subject ? ` Subject: ${cut(clean(i.subject), 200)}.` : '');
  const notes = cut(clean(i.notes), NOTES_MAX);
  let text = head + (notes ? ` BACKGROUND NOTES: ${notes}` : '');
  const qa = answeredQuestions(i).map((q) => [cut(clean(q.text), 300), clean(i.answers[q.id])]);
  if (qa.length) {
    text += ' INTERVIEW:';
    // Share the space that's left, so a long first answer doesn't crowd out the rest
    let left = MAX - text.length;
    const order = qa.map((_, n) => n).sort((a, b) => qa[a][1].length - qa[b][1].length);
    const parts = [];
    order.forEach((n, k) => {
      const share = Math.floor(left / (order.length - k));
      const part = cut(` Q: ${qa[n][0]} A: ${qa[n][1]}`, share);
      parts[n] = part;
      left -= part.length;
    });
    text += parts.join('');
  }
  return text.slice(0, MAX);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

// It writes a small blog post: keep the paragraphs as plain text and leave out its headings
function toIntro(content) {
  const body = String(content || '').replace(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/gi, '\n\n');
  const text = decode(body.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|li|ul|ol|div|blockquote)>/gi, '\n\n').replace(/<[^>]+>/g, ''));
  return paragraphs(text).map((p) => p.trim()).filter(Boolean).slice(0, 4).join('\n\n').slice(0, 5000);
}

async function draft(i, tone) {
  let reply;
  try {
    reply = await wp('POST', `${config().url}/wp-json/hostinger-ai-assistant/v1/content-writer/generate`, {
      json: { description: brief(i), post_type: 'post', voice_tones: [Object.hasOwn(TONES, tone) ? tone : 'friendly'], content_length: 'short' },
      timeout: 200e3,
    });
  } catch (err) {
    if (err.code === 'rest_no_route') throw new WPError("Hostinger AI isn't available on your WordPress site. Check that the plugin is installed and active.");
    if (err.status === 403) throw new WPError('Hostinger AI needs the WordPress connection to use an Editor or Administrator account.');
    if (err.status >= 500) throw new WPError("Hostinger AI couldn't write a draft just now. Try again in a few minutes.");
    throw err;
  }
  const text = toIntro(reply?.data?.content);
  if (!text) throw new WPError('Hostinger AI sent back an empty draft. Try again.');
  return text;
}

// A draft can take longer than a web page may wait, so it runs in the background and the page asks for it
const jobs = new Map(); // interview id -> { state, text, error }
function start(i, tone) {
  if (jobs.get(i.id)?.state === 'writing') return;
  const job = { state: 'writing' };
  jobs.set(i.id, job);
  draft(i, tone)
    .then((text) => Object.assign(job, { state: 'done', text }))
    .catch((err) => {
      if (!(err instanceof WPError)) console.error('Intro draft failed:', err);
      Object.assign(job, { state: 'failed', error: err instanceof WPError ? err.message : 'Something went wrong. Try again.' });
    })
    .finally(() => setTimeout(() => jobs.get(i.id) === job && jobs.delete(i.id), 10 * 60e3).unref());
}
const status = (id) => jobs.get(id) || { state: 'failed', error: 'The draft was interrupted. Try again.' };

module.exports = { TONES, MAX, hasMaterial, brief, toIntro, start, status };
