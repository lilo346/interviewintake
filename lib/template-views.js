// Screens for question templates: the list and the template editor.
const { esc, layout, ASSET_V, datalist, fieldsSection, introCard, questionsCard, photosCard } = require('./views');

function list({ templates, defaultId, flash }) {
  const rows = templates
    .map((t) => {
      const isDefault = t.id === defaultId;
      const extras = [t.subject && `Subject: ${esc(t.subject)}`, (t.tags || []).length && `Tags: ${esc(t.tags.join(', '))}`, (t.fields || []).length && `${t.fields.length} custom field${t.fields.length === 1 ? '' : 's'}`]
        .filter(Boolean)
        .join(' · ');
      return `<div class="card template-card">
        <div class="row-between" style="align-items:flex-start;gap:16px">
          <div style="min-width:0">
            <h2 style="margin-bottom:4px"><a href="/templates/${t.id}/edit" class="plain">${esc(t.name)}</a> ${isDefault ? '<span class="badge badge-green">Default</span>' : ''}</h2>
            ${t.description ? `<p class="muted" style="margin:0 0 4px">${esc(t.description)}</p>` : ''}
            <p class="small muted" style="margin:0">${t.questions.length} question${t.questions.length === 1 ? '' : 's'}${extras ? ' · ' + extras : ''}</p>
          </div>
          <a class="btn btn-small" href="/interviews/new?template=${t.id}">Use</a>
        </div>
        <ol class="template-qs small">${t.questions
          .slice(0, 4)
          .map((q) => `<li>${esc(q.text)}</li>`)
          .join('')}${t.questions.length > 4 ? `<li class="muted more">…and ${t.questions.length - 4} more</li>` : ''}</ol>
        <div class="row gap wrap">
          <a class="btn btn-ghost btn-small" href="/templates/${t.id}/edit">Edit</a>
          <form method="post" action="/templates/${t.id}/duplicate"><button class="btn btn-ghost btn-small">Duplicate</button></form>
          ${isDefault ? '' : `<form method="post" action="/templates/${t.id}/default"><button class="btn btn-ghost btn-small" title="Pre-selected when you start a new interview">Make default</button></form>`}
          <form method="post" action="/templates/${t.id}/delete" onsubmit="return confirm('Delete the template “${esc(t.name).replace(/'/g, '&#39;')}”? Interviews already made from it are not affected.')"><button class="btn btn-danger btn-small">Delete</button></form>
        </div>
      </div>`;
    })
    .join('');
  return layout(
    'Templates',
    `<div class="page-head"><div><h1>Question templates</h1>
      <p class="muted" style="margin:0">Each template is a starting set of questions and defaults. Pick one when you create an interview, then adjust it for that person.</p></div>
      <a class="btn" href="/templates/new">+ New template</a></div>
    ${flash ? `<p class="notice ok">${esc(flash)}</p>` : ''}
    ${templates.length ? `<div class="template-grid">${rows}</div>` : `<div class="card empty"><p>No templates yet.</p><a class="btn" href="/templates/new">Create your first template</a></div>`}`,
    { admin: true }
  );
}

function form({ template: t, isNew, options, isDefault, flash, error }) {
  return layout(
    isNew ? 'New template' : `Template: ${t.name}`,
    `<div class="page-head"><div><a class="muted small" href="/templates">← Templates</a><h1>${isNew ? 'New template' : `Edit template: ${esc(t.name)}`}</h1></div>
      ${!isNew ? `<a class="btn btn-ghost" href="/interviews/new?template=${t.id}">Use this template</a>` : ''}</div>
    ${flash ? `<p class="notice ok">${esc(flash)}</p>` : ''}
    ${error ? `<p class="notice error">${esc(error)}</p>` : ''}
    <p class="muted small">Changes here only affect interviews you create from now on. Interviews already made from this template keep their own questions.</p>
    <form method="post" action="${isNew ? '/templates' : `/templates/${t.id}`}" id="template-form" data-editor="template" class="stack">
      <div class="card">
        <h2>Template</h2>
        <div class="grid2">
          <label>Template name *<input name="tname" required maxlength="120" value="${esc(t.name)}" placeholder="e.g. Cosplayer spotlight"></label>
          <label>Short description <span class="muted">(optional)</span><input name="description" maxlength="300" value="${esc(t.description)}" placeholder="When to use this one"></label>
        </div>
        <label class="check"><input type="checkbox" name="makeDefault" value="1" ${isDefault ? 'checked' : ''}> Pre-select this template when I start a new interview</label>
        <h3>Pre-filled details <span class="muted">(optional; you can still change them on each interview)</span></h3>
        <div class="grid2">
          <label>Subject / topic<input name="subject" list="subjects" value="${esc(t.subject)}" placeholder="e.g. Cosplay feature">${datalist('subjects', options.subjects)}</label>
          <label>Tags <span class="muted">(comma separated)</span><input name="tags" value="${esc((t.tags || []).join(', '))}" placeholder="cosplay, convention"></label>
        </div>
        ${fieldsSection(t.fields, 'e.g. Section, Writer, Photographer: leave the value empty to fill in per interview')}
      </div>
      ${questionsCard(t.questions)}
      ${introCard(t.intro)}
      ${photosCard(t.maxPhotos, t.photoInstructions)}
      <div class="row gap"><button class="btn">${isNew ? 'Create template' : 'Save template'}</button><a class="btn btn-ghost" href="/templates">Cancel</a></div>
    </form>
    <script src="/static/admin.js?v=${ASSET_V}"></script>`,
    { admin: true }
  );
}

module.exports = { list, form };
