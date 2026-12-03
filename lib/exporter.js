// Exports: Markdown, a print/Word-friendly HTML document, a CSV summary, and zip downloads.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const { esc, fmtDate, STATUS, progress } = require('./views');

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'interview';
// Safe folder/file name that keeps spaces and capitals ("Issue 12", "Kenji Tanaka")
const niceName = (s) => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled';

function photoPath(i, ph) {
  return path.join(db.UPLOAD_DIR, i.id, ph.filename);
}
function downloadName(i, ph, n) {
  return `${String(n).padStart(2, '0')}-${slug(i.name)}${path.extname(ph.filename)}`;
}
const statusLabel = (i) => (STATUS[i.status] || [i.status])[0];
const paragraphs = (text) =>
  String(text || '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean);

function metaRows(i) {
  return [
    ['Subject', i.subject],
    ['Issue', i.issue],
    ['Email', i.email],
    ['Tags', (i.tags || []).join(', ')],
    ...(i.fields || []).map((f) => [f.label, f.value]),
    ['Status', statusLabel(i)],
    ['Submitted', i.submittedAt ? fmtDate(i.submittedAt, true) : ''],
  ].filter(([, v]) => v);
}

function toMarkdown(i) {
  const lines = [`# Interview with ${i.name}`, ''];
  metaRows(i).forEach(([k, v]) => lines.push(`- **${k}:** ${v}`));
  lines.push('');
  i.questions.forEach((q, n) => {
    lines.push(`## ${n + 1}. ${q.text}`, '', (i.answers[q.id] || '').trim() || '_No answer_', '');
  });
  if (i.photos.length) {
    lines.push('## Photos', '');
    i.photos.forEach((ph, n) => {
      lines.push(`${n + 1}. **${downloadName(i, ph, n + 1)}**${ph.caption ? ` — ${ph.caption}` : ''}${ph.credit ? ` (Photo: ${ph.credit})` : ''}`);
    });
    lines.push('');
  }
  return lines.join('\n');
}

// One interview as an HTML section. photoDir = relative folder holding its photos.
function htmlSection(i, photoDir) {
  return `<section class="interview">
  <h1>Interview with ${esc(i.name)}</h1>
  <table class="meta">${metaRows(i)
    .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`)
    .join('')}</table>
  ${i.questions
    .map((q) => {
      const a = paragraphs(i.answers[q.id]);
      return `<h2>${esc(q.text)}</h2>${a.length ? a.map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('') : '<p class="none">No answer</p>'}`;
    })
    .join('\n')}
  ${
    i.photos.length
      ? `<h2>Photos</h2>${i.photos
          .map((ph, n) => {
            const file = downloadName(i, ph, n + 1);
            const web = /\.(jpe?g|png|gif|webp)$/i.test(file);
            return `<figure>${web ? `<img src="${esc(photoDir + '/' + file)}" alt="">` : ''}<figcaption><strong>${esc(file)}</strong>${ph.caption ? ` — ${esc(ph.caption)}` : ''}${ph.credit ? ` <em>(Photo: ${esc(ph.credit)})</em>` : ''}</figcaption></figure>`;
          })
          .join('')}`
      : ''
  }
</section>`;
}

function htmlDocument(title, sections) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>
  body { font-family: Georgia, 'Times New Roman', serif; font-size: 12pt; line-height: 1.5; color: #1d1c1a; max-width: 760px; margin: 40px auto; padding: 0 20px; }
  h1 { font-size: 22pt; margin: 0 0 10px; }
  h2 { font-size: 13pt; margin: 22px 0 6px; }
  .meta { border-collapse: collapse; font-family: Arial, sans-serif; font-size: 9.5pt; margin-bottom: 18px; }
  .meta th { text-align: left; color: #6f6a62; font-weight: normal; padding: 2px 14px 2px 0; vertical-align: top; }
  .none { color: #8a857c; font-style: italic; }
  figure { margin: 14px 0; page-break-inside: avoid; }
  figure img { max-width: 100%; max-height: 420px; display: block; margin-bottom: 4px; }
  figcaption { font-family: Arial, sans-serif; font-size: 9.5pt; color: #444; }
  .interview + .interview { page-break-before: always; border-top: 2px solid #1d1c1a; margin-top: 48px; padding-top: 24px; }
  .cover { margin-bottom: 36px; }
  .cover ol { font-family: Arial, sans-serif; font-size: 10.5pt; }
</style></head>
<body>${sections}</body></html>`;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function summaryCsv(list) {
  const fieldNames = [...new Set(list.flatMap((i) => (i.fields || []).map((f) => f.label)))];
  const head = ['Name', 'Email', 'Subject', 'Issue', 'Tags', 'Status', 'Questions answered', 'Questions', 'Photos', 'Deadline', 'Submitted', ...fieldNames];
  const rows = list.map((i) => {
    const p = progress(i);
    const f = Object.fromEntries((i.fields || []).map((x) => [x.label, x.value]));
    return [i.name, i.email, i.subject, i.issue, (i.tags || []).join(', '), statusLabel(i), p.answered, p.total, p.photos, i.deadline, i.submittedAt ? fmtDate(i.submittedAt, true) : '', ...fieldNames.map((n) => f[n] || '')];
  });
  return '﻿' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'; // BOM so Excel reads accents
}

// Add one interview (text, document and photos) to a zip under `folder` ('' = root)
function addInterview(zip, i, folder) {
  const pre = folder ? folder + '/' : '';
  zip.append(toMarkdown(i), { name: `${pre}interview.md` });
  zip.append(htmlDocument(`Interview with ${i.name}`, htmlSection(i, 'photos')), { name: `${pre}interview.html` });
  i.photos.forEach((ph, n) => {
    const p = photoPath(i, ph);
    if (fs.existsSync(p)) zip.file(p, { name: `${pre}photos/${downloadName(i, ph, n + 1)}` });
  });
}

async function sendZip(res, filename, build) {
  const { ZipArchive } = await import('archiver'); // archiver 8+ is an ES module
  res.attachment(filename);
  const zip = new ZipArchive({ zlib: { level: 1 } });
  zip.on('error', (err) => {
    console.error(err);
    res.end();
  });
  zip.pipe(res);
  build(zip);
  await zip.finalize();
}

function interviewZip(res, i) {
  return sendZip(res, `${slug(i.name)}-interview.zip`, (zip) => addInterview(zip, i, ''));
}

// Many interviews (e.g. one issue): combined document + CSV + one folder per interview
function collectionZip(res, title, list) {
  const name = niceName(title);
  const base = `${name} - interviews`;
  return sendZip(res, `${slug(title)}-interviews.zip`, (zip) => {
    const folders = list.map((i, n) => `${String(n + 1).padStart(2, '0')} ${niceName(i.name)}`);
    const cover = `<section class="cover"><h1>${esc(title)}</h1><p>${list.length} interview${list.length === 1 ? '' : 's'} · exported ${esc(fmtDate(new Date().toISOString(), true))}</p>
      <ol>${list.map((i) => `<li>${esc(i.name)}${i.subject ? ` — ${esc(i.subject)}` : ''} <em>(${esc(statusLabel(i))})</em></li>`).join('')}</ol></section>`;
    zip.append(htmlDocument(title, cover + list.map((i, n) => htmlSection(i, `${folders[n]}/photos`)).join('\n')), {
      name: `${base}/${name} - all interviews.html`,
    });
    zip.append(`# ${title}\n\n` + list.map(toMarkdown).join('\n\n---\n\n'), { name: `${base}/${name} - all interviews.md` });
    zip.append(summaryCsv(list), { name: `${base}/${name} - summary.csv` });
    list.forEach((i, n) => addInterview(zip, i, `${base}/${folders[n]}`));
  });
}

module.exports = { slug, photoPath, downloadName, toMarkdown, paragraphs, interviewZip, collectionZip, summaryCsv };
