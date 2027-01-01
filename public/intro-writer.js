// "Draft intro" on the Send to WordPress page
(function () {
  const box = document.getElementById('intro-writer');
  if (!box) return;
  const button = document.getElementById('intro-draft');
  const tone = document.getElementById('intro-tone');
  const status = document.getElementById('intro-status');
  const send = document.getElementById('wp-send');
  const intro = document.querySelector('#wp-form textarea[name="intro"]');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function say(text, kind) {
    status.textContent = text;
    status.className = 'notice' + (kind ? ' ' + kind : '');
    status.hidden = false;
  }
  function busy(on) {
    button.disabled = tone.disabled = send.disabled = intro.readOnly = on;
    button.textContent = on ? 'Writing…' : 'Draft intro';
  }
  async function ask(options) {
    const res = await fetch(box.dataset.url, options);
    if (res.redirected) throw new Error('signed out');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  button.addEventListener('click', async () => {
    if (intro.value.trim() && !confirm('Replace the opening paragraph you have now with a new draft?')) return;
    busy(true);
    say('Hostinger AI is writing. This usually takes under a minute.');
    try {
      let job = await ask({ method: 'POST', body: new URLSearchParams({ tone: tone.value }) });
      let misses = 0;
      for (const end = Date.now() + 210e3; job.state === 'writing' && Date.now() < end; ) {
        await wait(2000);
        try {
          job = await ask();
          misses = 0;
        } catch (err) {
          if (err.message === 'signed out' || ++misses > 4) throw err;
        }
      }
      if (job.state === 'done') {
        intro.value = job.text;
        intro.rows = 10;
        say('Draft ready. Check the facts and edit it before you send.', 'ok');
      } else {
        say(job.error || 'This is taking too long. Try again in a few minutes.', 'error');
      }
    } catch (err) {
      say(err.message === 'signed out' ? "You've been signed out. Sign in again in another tab, then try again." : "Couldn't reach the app. Check your connection and try again.", 'error');
    }
    busy(false);
  });
})();
