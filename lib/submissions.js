// Reads and updates stories sent through the contributor site, over its private
// connection (contributor site → Admin → Connection). Nothing is copied here: the
// contributor site stays the only place submissions are stored.
const db = require('./db');

const STATUS = {
  new: ['New', 'blue'],
  reading: ['Reading', 'amber'],
  accepted: ['Accepted', 'green'],
  declined: ['Declined', 'grey'],
};
const DESTINATIONS = { '': 'Undecided', blog: 'Blog', magazine: 'Magazine' };

function config() {
  const s = db.getSettings();
  return { url: s.contribUrl || '', key: s.contribKey || '' };
}
const configured = () => {
  const c = config();
  return !!(c.url && c.key);
};

class SubmissionsError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

async function request(method, endpoint, { form, timeout = 8e3 } = {}) {
  const c = config();
  if (!configured()) throw new SubmissionsError("The contributor site isn't connected yet. Add it in Settings.");
  let res;
  try {
    res = await fetch(c.url + endpoint, {
      method,
      headers: { 'X-Inbox-Key': c.key },
      body: form ? new URLSearchParams(form) : undefined,
      signal: AbortSignal.timeout(timeout),
      redirect: 'error', // never pass the key on to another address
    });
  } catch (err) {
    throw new SubmissionsError(`Couldn't reach ${c.url} (${err.name === 'TimeoutError' ? 'timed out' : err.cause?.code || err.message}).`);
  }
  if (res.status === 401) throw new SubmissionsError("The contributor site didn't accept the connection key. Make a new one there and paste it in Settings.");
  if (res.status === 404) throw new SubmissionsError('That submission no longer exists.', 404);
  if (!res.ok) throw new SubmissionsError(`The contributor site had a problem (HTTP ${res.status}). Try again in a few minutes.`);
  return res;
}
async function json(...args) {
  const res = await request(...args);
  try {
    return await res.json();
  } catch {
    throw new SubmissionsError('The contributor site sent an unexpected reply. Check its address in Settings.');
  }
}

const list = async () => (await json('GET', '/api/submissions')).submissions;
const get = async (id) => (await json('GET', `/api/submissions/${id}`)).submission;
const update = (id, patch) => json('POST', `/api/submissions/${id}`, { form: patch });
const remove = (id) => json('POST', `/api/submissions/${id}/delete`, { form: { confirm: '1' } });
const photo = (id, query) => request('GET', `/api/photos/${id}${query}`, { timeout: 60e3 });

// Someone asking to be featured, rather than sending a finished story
const isRequest = (s) => s.type === 'creator';
const interviewFor = (id) => db.all().find((i) => i.submissionId === Number(id));

// Everything they sent, as plain text for the interview's private notes
function asNotes(s) {
  const sent = s.created_at ? `, sent ${require('./views').fmtDate(s.created_at)}` : '';
  const block = (label, value) => (String(value || '').trim() ? `${label}\n${String(value).trim()}` : '');
  return [
    `${s.type_name || 'Submission'} from ${s.name}${sent}`,
    block(isRequest(s) ? 'Name they create under' : 'Headline', s.title),
    ...(s.answers || []).map((a) => block(a.label, a.value)),
    block('Name to print', s.byline),
    block('Site or social handle', s.social),
    block('Bio', s.bio),
    block('Photo credits', s.credits),
    block('Your notes on the submission', s.notes),
  ]
    .filter(Boolean)
    .join('\n\n');
}

// What a new interview starts with when it's made from a submission
function prefill(s) {
  const answer = (label) => (s.answers || []).find((a) => a.label === label)?.value || '';
  const link = (s.answers || []).find((a) => a.type === 'url' && a.value)?.value || '';
  const fields = [];
  if (isRequest(s) && s.name && s.name !== s.title) fields.push({ label: 'Contact name', value: s.name });
  if (link) fields.push({ label: 'Website', value: link.slice(0, 500) });
  return {
    name: isRequest(s) ? s.title : s.name,
    email: s.email,
    subject: isRequest(s) ? answer('What kind of creator are you?') : '',
    fields,
    notes: asNotes(s),
  };
}

module.exports = { STATUS, DESTINATIONS, SubmissionsError, config, configured, list, get, update, remove, photo, isRequest, interviewFor, prefill };
