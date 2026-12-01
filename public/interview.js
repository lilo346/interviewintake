// Interviewee page: autosave answers, upload photos, submit.
(function () {
  const form = document.getElementById('interview');
  const token = form.dataset.token;
  const max = Number(form.dataset.max);
  const statusEl = document.getElementById('save-status');
  const base = `/i/${encodeURIComponent(token)}`;

  const setStatus = (t, cls = '') => {
    statusEl.textContent = t;
    statusEl.className = `small ${cls || 'muted'}`;
  };
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { data, status: r.status });
    return data;
  }

  // ----- Answers autosave -----
  const dirty = new Set();
  let timer;
  let saving = Promise.resolve();
  function autoGrow(t) {
    t.style.height = 'auto';
    t.style.height = Math.max(t.scrollHeight + 2, 120) + 'px';
  }
  function saveAnswers() {
    clearTimeout(timer);
    if (!dirty.size) return saving;
    const answers = {};
    dirty.forEach((id) => (answers[id] = form.querySelector(`[data-qid="${id}"]`).value));
    dirty.clear();
    setStatus('Saving…');
    saving = saving
      .then(() => post(`${base}/save`, { answers }))
      .then(() => setStatus(`Saved ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`))
      .catch((e) => {
        Object.keys(answers).forEach((id) => dirty.add(id));
        setStatus(e.status === 409 ? e.message : 'Not saved (connection problem). Retrying…', 'error');
        if (e.status !== 409) timer = setTimeout(saveAnswers, 5000);
      });
    return saving;
  }
  form.querySelectorAll('textarea[data-qid]').forEach((t) => {
    autoGrow(t);
    t.addEventListener('input', () => {
      autoGrow(t);
      t.closest('.question').classList.remove('missing');
      dirty.add(t.dataset.qid);
      setStatus('Unsaved changes…');
      clearTimeout(timer);
      timer = setTimeout(saveAnswers, 1200);
    });
    t.addEventListener('blur', saveAnswers);
  });
  window.addEventListener('beforeunload', (e) => {
    if (dirty.size) {
      saveAnswers();
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // ----- Photos -----
  const list = document.getElementById('photos');
  const input = document.getElementById('photo-input');
  const drop = document.getElementById('dropzone');
  const prog = document.getElementById('upload-progress');

  function uploadOne(file) {
    return new Promise((resolve) => {
      const row = document.createElement('div');
      row.className = 'upload-row';
      row.innerHTML = `<span class="name"></span><progress max="100" value="0"></progress>`;
      row.querySelector('.name').textContent = file.name;
      prog.appendChild(row);
      const fd = new FormData();
      fd.append('photo', file);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${base}/photos`);
      xhr.upload.onprogress = (e) => e.lengthComputable && (row.querySelector('progress').value = (e.loaded / e.total) * 100);
      xhr.onload = () => {
        let data = {};
        try {
          data = JSON.parse(xhr.responseText);
        } catch {}
        if (xhr.status === 200 && data.html) {
          list.insertAdjacentHTML('beforeend', data.html);
          row.remove();
        } else {
          row.innerHTML = '';
          row.className = 'upload-row error';
          row.textContent = `${file.name}: ${data.error || 'Upload failed.'}`;
        }
        resolve();
      };
      xhr.onerror = () => {
        row.className = 'upload-row error';
        row.textContent = `${file.name}: upload failed (connection problem).`;
        resolve();
      };
      xhr.send(fd);
    });
  }
  async function handleFiles(files) {
    files = [...files];
    const room = max - list.children.length;
    if (files.length > room) {
      alert(room > 0 ? `You can add ${room} more photo${room === 1 ? '' : 's'}. Only the first ${room} will be uploaded.` : `You've reached the limit of ${max} photos.`);
      files = files.slice(0, Math.max(room, 0));
    }
    for (const f of files) await uploadOne(f); // one at a time: kinder to phones on slow connections
  }
  if (input) {
    input.addEventListener('change', () => {
      handleFiles(input.files);
      input.value = '';
    });
    ['dragenter', 'dragover'].forEach((ev) =>
      drop.addEventListener(ev, (e) => {
        e.preventDefault();
        drop.classList.add('over');
      })
    );
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      handleFiles(e.dataTransfer.files);
    });
  }
  if (list) {
    const capTimers = {};
    list.addEventListener('input', (e) => {
      const f = e.target.closest('[data-field]');
      if (!f) return;
      const card = f.closest('.photo-card');
      const pid = card.dataset.pid;
      setStatus('Unsaved changes…');
      clearTimeout(capTimers[pid]);
      capTimers[pid] = setTimeout(() => {
        const body = {};
        card.querySelectorAll('[data-field]').forEach((x) => (body[x.dataset.field] = x.value));
        post(`${base}/photos/${pid}`, body)
          .then(() => setStatus('All changes saved'))
          .catch((err) => setStatus(err.message, 'error'));
      }, 800);
    });
    list.addEventListener('click', async (e) => {
      if (!e.target.closest('[data-delete]')) return;
      const card = e.target.closest('.photo-card');
      if (!confirm('Remove this photo?')) return;
      try {
        await post(`${base}/photos/${card.dataset.pid}/delete`);
        card.remove();
      } catch (err) {
        alert(err.message);
      }
    });
  }

  // ----- Submit -----
  document.getElementById('submit-btn').addEventListener('click', async () => {
    form.querySelectorAll('textarea[data-qid]').forEach((t) => dirty.add(t.dataset.qid));
    await saveAnswers();
    const missing = [...form.querySelectorAll('textarea[data-required]')].filter((t) => !t.value.trim());
    if (missing.length) {
      missing.forEach((t) => t.closest('.question').classList.add('missing'));
      missing[0].focus();
      missing[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
      setStatus('Please answer the questions marked with *', 'error');
      return;
    }
    const empty = [...form.querySelectorAll('textarea[data-qid]')].filter((t) => !t.value.trim()).length;
    const msg = (empty ? `You've left ${empty} question${empty === 1 ? '' : 's'} blank. ` : '') + 'Submit your interview? You won’t be able to make changes afterwards.';
    if (!confirm(msg)) return;
    try {
      await post(`${base}/submit`);
      location.reload();
    } catch (err) {
      setStatus(err.message, 'error');
    }
  });
})();
