// Editor-side behaviour: copy buttons, question & custom-field editors.
(function () {
  // Copy-link buttons
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    try {
      await navigator.clipboard.writeText(b.dataset.copy);
    } catch {
      const t = Object.assign(document.createElement('textarea'), { value: b.dataset.copy });
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    const old = b.textContent;
    b.textContent = 'Copied!';
    setTimeout(() => (b.textContent = old), 1500);
  });

  const form = document.getElementById('interview-form');
  if (!form) return;

  const el = (html) => {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstChild;
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rid = () => Math.random().toString(16).slice(2, 10);

  // ----- Questions -----
  const qWrap = document.getElementById('questions');
  const qCount = document.getElementById('q-count');
  function renumber() {
    [...qWrap.children].forEach((row, n) => (row.querySelector('.qnum').textContent = n + 1));
    qCount.textContent = `${qWrap.children.length} question${qWrap.children.length === 1 ? '' : 's'}`;
  }
  function addQuestion(q = {}, focus) {
    const row = el(`<div class="q-row" data-id="${esc(q.id || rid())}">
      <span class="qnum"></span>
      <div class="q-main">
        <textarea class="q-text" rows="2" placeholder="Question">${esc(q.text)}</textarea>
        <input class="q-help" placeholder="Optional hint shown under the question" value="${esc(q.help)}">
        <label class="check"><input type="checkbox" class="q-req" ${q.required ? 'checked' : ''}> Required</label>
      </div>
      <div class="q-tools">
        <button type="button" title="Move up" data-act="up">↑</button>
        <button type="button" title="Move down" data-act="down">↓</button>
        <button type="button" title="Remove" data-act="del">✕</button>
      </div>
    </div>`);
    qWrap.appendChild(row);
    renumber();
    if (focus) row.querySelector('.q-text').focus();
  }
  qWrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const row = b.closest('.q-row');
    if (b.dataset.act === 'up' && row.previousElementSibling) qWrap.insertBefore(row, row.previousElementSibling);
    if (b.dataset.act === 'down' && row.nextElementSibling) qWrap.insertBefore(row.nextElementSibling, row);
    if (b.dataset.act === 'del') {
      if (row.querySelector('.q-text').value.trim() && !confirm('Remove this question? Any answer to it will be removed too.')) return;
      row.remove();
    }
    renumber();
  });
  JSON.parse(document.getElementById('questionsJson').value || '[]').forEach((q) => addQuestion(q));
  document.getElementById('add-question').onclick = () => addQuestion({}, true);
  const bulk = document.getElementById('bulk');
  document.getElementById('bulk-toggle').onclick = () => (bulk.hidden = !bulk.hidden);
  document.getElementById('bulk-add').onclick = () => {
    const t = document.getElementById('bulk-text');
    t.value
      .split('\n')
      .map((s) => s.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim())
      .filter(Boolean)
      .forEach((text) => addQuestion({ text }));
    t.value = '';
    bulk.hidden = true;
  };

  // ----- Custom fields -----
  const fWrap = document.getElementById('fields');
  function addField(f = {}, focus) {
    const row = el(`<div class="f-row">
      <input class="f-label" placeholder="Field name (e.g. Writer)" value="${esc(f.label)}">
      <input class="f-value" placeholder="Value" value="${esc(f.value)}">
      <button type="button" class="btn btn-ghost btn-small" title="Remove">✕</button>
    </div>`);
    row.querySelector('button').onclick = () => row.remove();
    fWrap.appendChild(row);
    if (focus) row.querySelector('.f-label').focus();
  }
  JSON.parse(document.getElementById('fieldsJson').value || '[]').forEach((f) => addField(f));
  document.getElementById('add-field').onclick = () => addField({}, true);

  form.addEventListener('submit', () => {
    document.getElementById('questionsJson').value = JSON.stringify(
      [...qWrap.children].map((r) => ({
        id: r.dataset.id,
        text: r.querySelector('.q-text').value,
        help: r.querySelector('.q-help').value,
        required: r.querySelector('.q-req').checked,
      }))
    );
    document.getElementById('fieldsJson').value = JSON.stringify(
      [...fWrap.children].map((r) => ({ label: r.querySelector('.f-label').value, value: r.querySelector('.f-value').value }))
    );
  });
})();
