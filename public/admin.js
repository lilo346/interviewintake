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

  const form = document.querySelector('form[data-editor]');
  if (!form) return;
  const isTemplate = form.dataset.editor === 'template';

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
      <div class="q-left">
        <button type="button" class="q-handle" title="Drag to reorder (or focus and use the arrow keys)" aria-label="Drag to reorder"><svg width="12" height="18" viewBox="0 0 12 18" aria-hidden="true"><g fill="currentColor"><circle cx="3" cy="3" r="1.6"/><circle cx="9" cy="3" r="1.6"/><circle cx="3" cy="9" r="1.6"/><circle cx="9" cy="9" r="1.6"/><circle cx="3" cy="15" r="1.6"/><circle cx="9" cy="15" r="1.6"/></g></svg></button>
        <span class="qnum"></span>
      </div>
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
  // Drag & drop reordering with the handle (pointer events: mouse, touch and pen).
  // The dragged row itself is never taken out of the page; its neighbours are moved
  // around it instead, so the browser keeps tracking the drag.
  let drag = null;
  qWrap.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.q-handle');
    if (!handle || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {}
    const row = handle.closest('.q-row');
    drag = { row, handle, id: e.pointerId, startY: e.clientY, y: e.clientY, moved: false };
    row.classList.add('dragging');
    document.body.classList.add('is-dragging');
    requestAnimationFrame(autoScroll);
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.y = e.clientY;
    if (Math.abs(drag.y - drag.startY) > 6) drag.moved = true;
    placeAt(drag.y);
  });
  function placeAt(y) {
    const row = drag.row;
    let changed = false;
    for (let guard = 0; guard < 500; guard++) {
      const prev = row.previousElementSibling;
      const next = row.nextElementSibling;
      if (prev) {
        const b = prev.getBoundingClientRect();
        if (y < b.top + b.height / 2) {
          qWrap.insertBefore(prev, next); // move the row above to just below the dragged one
          changed = true;
          continue;
        }
      }
      if (next) {
        const b = next.getBoundingClientRect();
        if (y > b.top + b.height / 2) {
          qWrap.insertBefore(next, row); // move the row below to just above the dragged one
          changed = true;
          continue;
        }
      }
      break;
    }
    if (changed) renumber();
  }
  // Scroll the page while dragging near the top or bottom edge (only once the drag has really started)
  function autoScroll() {
    if (!drag) return;
    if (drag.moved) {
      const edge = 70;
      const dy = drag.y < edge ? -(edge - drag.y) / 4 : drag.y > innerHeight - edge ? (drag.y - (innerHeight - edge)) / 4 : 0;
      if (dy) {
        scrollBy(0, dy);
        placeAt(drag.y);
      }
    }
    requestAnimationFrame(autoScroll);
  }
  function endDrag(e) {
    if (!drag || (e && e.pointerId !== undefined && e.pointerId !== drag.id)) return;
    drag.row.classList.remove('dragging');
    document.body.classList.remove('is-dragging');
    drag.handle.focus({ preventScroll: true });
    drag = null;
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);

  // Keyboard: arrow keys on a focused handle move the question
  qWrap.addEventListener('keydown', (e) => {
    const handle = e.target.closest('.q-handle');
    if (!handle || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const row = handle.closest('.q-row');
    if (e.key === 'ArrowUp' && row.previousElementSibling) qWrap.insertBefore(row, row.previousElementSibling);
    if (e.key === 'ArrowDown' && row.nextElementSibling) qWrap.insertBefore(row.nextElementSibling, row);
    renumber();
    handle.focus();
  });

  qWrap.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const row = b.closest('.q-row');
    if (b.dataset.act === 'up' && row.previousElementSibling) qWrap.insertBefore(row, row.previousElementSibling);
    if (b.dataset.act === 'down' && row.nextElementSibling) qWrap.insertBefore(row.nextElementSibling, row);
    if (b.dataset.act === 'del') {
      if (row.querySelector('.q-text').value.trim() && !confirm(isTemplate ? 'Remove this question from the template?' : 'Remove this question? Any answer to it will be removed too.')) return;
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

  // ----- Template picker (new interview): reload with the chosen template, keeping what's typed -----
  const picker = document.getElementById('template-select');
  if (picker) {
    const startQs = JSON.stringify([...qWrap.children].map((r) => r.querySelector('.q-text').value));
    picker.addEventListener('change', () => {
      const nowQs = JSON.stringify([...qWrap.children].map((r) => r.querySelector('.q-text').value));
      if (nowQs !== startQs && !confirm('Switch template? Your changes to the questions will be replaced.')) {
        picker.value = picker.querySelector('option[selected]')?.value || picker.options[0].value;
        return;
      }
      const qs = new URLSearchParams({ template: picker.value });
      if (form.elements.submissionId) qs.set('submission', form.elements.submissionId.value);
      ['name', 'email', 'subject', 'issue', 'tags', 'deadline'].forEach((n) => {
        const v = form.elements[n] && form.elements[n].value.trim();
        if (v && !(form.elements[n].dataset.fromTemplate === v)) qs.set(n, v);
      });
      location.href = '/interviews/new?' + qs.toString();
    });
  }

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
