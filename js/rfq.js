/* Quote request form (rfq/ and en/rfq/).
   Sends the form as one JSON body (text/plain, so no CORS preflight) to the company's Google Apps Script
   web app named in data-endpoint. Attachments travel base64-encoded in the same body.
   Messages come from the page (#rfq-msg) so one script serves both languages. */
(() => {
  const form = document.getElementById('rfq-form');
  if (!form) return;
  const M = JSON.parse(document.getElementById('rfq-msg').textContent);
  const endpoint = (form.dataset.endpoint || '').trim();
  const lang = form.dataset.lang || 'ko';
  const t0 = Date.now();
  const EXT = ['pdf', 'dwg', 'dxf', 'step', 'stp', 'igs', 'iges', 'ipt', 'iam', 'xlsx', 'xls', 'csv', 'docx', 'doc', 'pptx',
    'jpg', 'jpeg', 'png', 'zip'];
  const MAX_FILES = 5;
  const MAX_TOTAL = 20 * 1024 * 1024;
  const $ = (id) => document.getElementById(id);
  const alertBox = $('rfq-alert');
  const status = $('rfq-status');
  const send = $('rfq-send');
  const done = $('rfq-done');
  const list = $('file-list');
  const input = $('f-files');
  const drop = $('drop');
  let files = [];
  let busy = false;

  // a business page links here with ?f=<field>: pick that field
  try {
    const f = new URLSearchParams(location.search).get('f');
    if (f) {
      const r = form.querySelector(`input[name="field"][value="${CSS.escape(f)}"]`);
      if (r) r.checked = true;
    }
  } catch (e) { /* old browser: nothing to preselect */ }

  const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
  const size = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' ' + M.kb : mb(n) + ' ' + M.mb);
  const ext = (name) => (name.split('.').pop() || '').toLowerCase();

  function setErr(key, msg) {
    const box = form.querySelector(`[data-f="${key}"]`);
    const el = $('e-' + key);
    if (el) { el.textContent = msg || ''; el.hidden = !msg; }
    if (box) box.classList.toggle('invalid', !!msg);
    const ctl = $('f-' + key);
    if (ctl) {
      if (msg) ctl.setAttribute('aria-invalid', 'true'); else ctl.removeAttribute('aria-invalid');
    }
  }

  function renderFiles() {
    list.textContent = '';
    files.forEach((f, i) => {
      const li = document.createElement('li');
      const n = document.createElement('span'); n.className = 'fn'; n.textContent = f.name; n.title = f.name;
      const s = document.createElement('span'); s.className = 'fs'; s.textContent = size(f.size);
      const b = document.createElement('button'); b.type = 'button'; b.textContent = M.remove;
      b.setAttribute('aria-label', M.remove + ': ' + f.name);
      b.addEventListener('click', () => { files.splice(i, 1); renderFiles(); setErr('files', ''); });
      li.append(n, s, b);
      list.append(li);
    });
  }

  function addFiles(incoming) {
    let msg = '';
    for (const f of incoming) {
      if (!EXT.includes(ext(f.name))) { msg = M.err_ext.replace('{name}', f.name); continue; }
      if (files.some((g) => g.name === f.name && g.size === f.size)) continue;
      if (files.length >= MAX_FILES) { msg = M.err_count; break; }
      const total = files.reduce((a, g) => a + g.size, 0) + f.size;
      if (total > MAX_TOTAL) { msg = M.err_size.replace('{mb}', mb(total)); continue; }
      files.push(f);
    }
    renderFiles();
    setErr('files', msg);
  }

  input.addEventListener('change', () => { addFiles(Array.from(input.files || [])); input.value = ''; setErr('nda', ''); });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => { if (e.dataTransfer && e.dataTransfer.files) addFiles(Array.from(e.dataTransfer.files)); });

  // clear a field's error as soon as it is fixed
  form.addEventListener('input', (e) => {
    const box = e.target.closest('[data-f]');
    if (box && box.classList.contains('invalid')) setErr(box.dataset.f, '');
  });
  form.addEventListener('change', (e) => {
    const box = e.target.closest('[data-f]');
    if (box && box.classList.contains('invalid') && box.dataset.f !== 'files') setErr(box.dataset.f, '');
  });

  const val = (name) => ((form.elements[name] && form.elements[name].value) || '').trim();

  function validate() {
    const bad = [];
    const need = (key, ok, msg) => { setErr(key, ok ? '' : msg); if (!ok) bad.push(key); };
    need('field', !!form.querySelector('input[name="field"]:checked'), M.err_field);
    need('title', !!val('title'), M.err_title);
    need('detail', !!val('detail'), M.err_detail);
    need('company', !!val('company'), M.err_company);
    need('name', !!val('name'), M.err_name);
    const em = val('email');
    need('email', !!em && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em), em ? M.err_email_fmt : M.err_email);
    need('consent', form.elements.consent.checked, M.err_consent);
    // optional items go only with their own consent
    const opt = !!(val('dept') || val('position') || val('phone'));
    need('consent_opt', !opt || form.elements.consent_opt.checked, M.err_consent_opt);
    // an NDA first means no drawings yet
    need('nda', !(form.elements.nda.checked && files.length), M.err_nda_files);
    return bad;
  }

  function showAlert(msg) {
    alertBox.textContent = msg || '';
    alertBox.hidden = !msg;
  }

  function readFile(f) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve({ name: f.name, type: f.type || '', size: f.size, data: String(r.result).split(',')[1] || '' });
      r.onerror = () => reject(r.error);
      r.readAsDataURL(f);
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    showAlert('');
    const bad = validate();
    if (bad.length) {
      showAlert(M.err_summary);
      const first = form.querySelector(`[data-f="${bad[0]}"] input:not([type=file]), [data-f="${bad[0]}"] textarea`);
      if (first) first.focus();
      return;
    }
    if (!endpoint) { showAlert(M.err_offline); alertBox.scrollIntoView({ block: 'center' }); return; }

    busy = true;
    send.disabled = true;
    status.textContent = M.sending;
    try {
      const payload = {
        v: 1, lang, page: location.pathname + location.search, elapsed: Date.now() - t0,
        website: val('website'),
        field: (form.querySelector('input[name="field"]:checked') || {}).value || '',
        scope: Array.from(form.querySelectorAll('input[name="scope"]:checked')).map((x) => x.value),
        title: val('title'), detail: val('detail'), volume: val('volume'), due: val('due'),
        site: (form.querySelector('input[name="site"]:checked') || {}).value || '', region: val('region'), makers: val('makers'),
        nda: form.elements.nda.checked, company: val('company'), name: val('name'), email: val('email'),
        consent: form.elements.consent.checked, consent_opt: form.elements.consent_opt.checked,
        no_ai: form.elements.no_ai.checked,
        files: await Promise.all(files.map(readFile)),
      };
      if (payload.consent_opt) Object.assign(payload, { dept: val('dept'), position: val('position'), phone: val('phone') });
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 180000);
      const res = await fetch(endpoint, { method: 'POST', body: JSON.stringify(payload), signal: ctl.signal });
      clearTimeout(timer);
      const out = await res.json().catch(() => ({}));
      if (!out.ok) {
        const key = { busy: 'err_busy', invalid: 'err_invalid', too_large: 'err_size', bad_file: 'err_invalid' }[out.error] || 'err_send';
        throw new Error(M[key].replace('{mb}', mb(files.reduce((a, g) => a + g.size, 0))));
      }
      $('rfq-id').textContent = out.id || '';
      form.hidden = true;
      done.hidden = false;
      done.scrollIntoView({ block: 'start' });
      done.focus();
    } catch (err) {
      showAlert(err && err.message && !/abort|fetch|network/i.test(err.message) ? err.message : M.err_send);
      alertBox.scrollIntoView({ block: 'center' });
    } finally {
      busy = false;
      send.disabled = false;
      status.textContent = '';
    }
  });

  $('rfq-again').addEventListener('click', () => {
    form.reset();
    files = [];
    renderFiles();
    showAlert('');
    done.hidden = true;
    form.hidden = false;
    form.scrollIntoView({ block: 'start' });
  });
})();
