/* Sway web app — UI layer. All processing runs locally in the browser. */
(function () {
  'use strict';
  const Core = window.SwayCore, Synth = window.SwaySynth, Charts = window.SwayCharts, Inject = window.SwayInject;
  const $ = function (s, r) { return (r || document).querySelector(s); };
  const $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  const view = $('#view');
  const COL = { target: '#e4572e', reference: '#2e7dd7', truth: '#8e44ad', trend: '#0f2a44', y: '#00a396' };
  const COARSE = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);

  // ---------------------------------------------------------------- utils
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2600); }
  function sleep0() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function uid() { return Math.random().toString(36).slice(2, 10); }
  function fmt(v, d) { return v == null || !isFinite(v) ? '—' : v.toFixed(d == null ? 2 : d); }
  function fmtSig(v) { if (!isFinite(v)) return '—'; const a = Math.abs(v); return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3); }
  function dateStr(t) { return new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }

  // ---------------------------------------------------------------- storage
  const KEY = 'sway.projects.v1';
  function loadProjects() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } }
  function saveProjects(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); }
    catch (e) { toast('Browser storage is full: delete an old project.'); }
  }
  function getProject(id) { return loadProjects().find(function (p) { return p.id === id; }); }
  function putProject(p) { const l = loadProjects().filter(function (q) { return q.id !== p.id; }); l.unshift(p); saveProjects(l); }
  function deleteProject(id) { saveProjects(loadProjects().filter(function (q) { return q.id !== id; })); }
  const sessions = {};   // id -> { sources } (image sources live only in this tab)

  // ---------------------------------------------------------------- images
  async function fileToGray(file) {
    const bmp = await createImageBitmap(file);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    return Core.rgbaToGray(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  }
  function grayToCanvas(img) {
    const c = document.createElement('canvas'); c.width = img.w; c.height = img.h;
    const ctx = c.getContext('2d'), id = ctx.createImageData(img.w, img.h);
    for (let i = 0, j = 0; i < img.data.length; i++, j += 4) { const v = img.data[i]; id.data[j] = id.data[j + 1] = id.data[j + 2] = v; id.data[j + 3] = 255; }
    ctx.putImageData(id, 0, 0);
    return c;
  }
  async function loadSource(src) {
    if (src.kind === 'synth') return Synth.render(src.scenario.scene, src.scenario.frames[src.index].state);
    return fileToGray(src.file);
  }
  function thumbOf(canvas, maxW) {
    const s = Math.min(1, (maxW || 640) / canvas.width);
    const c = document.createElement('canvas'); c.width = Math.round(canvas.width * s); c.height = Math.round(canvas.height * s);
    c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  }

  /** EXIF DateTimeOriginal (JPEG) -> ms, or null. */
  async function exifTime(file) {
    try {
      const buf = await file.slice(0, 256 * 1024).arrayBuffer();
      const v = new DataView(buf);
      if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return null;
      let o = 2;
      while (o < v.byteLength - 10) {
        const marker = v.getUint16(o), len = v.getUint16(o + 2);
        if ((marker & 0xFF00) !== 0xFF00) break;
        if (marker === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {
          const t = o + 10, le = v.getUint16(t) === 0x4949;
          const g16 = function (p) { return v.getUint16(p, le); }, g32 = function (p) { return v.getUint32(p, le); };
          const find = function (ifd, tag) { const n = g16(t + ifd); for (let i = 0; i < n; i++) { const e = t + ifd + 2 + i * 12; if (g16(e) === tag) return e; } return null; };
          const ascii = function (e) { const cnt = g32(e + 4), off = cnt > 4 ? t + g32(e + 8) : e + 8; let s = ''; for (let i = 0; i < cnt - 1; i++) s += String.fromCharCode(v.getUint8(off + i)); return s; };
          const ifd0 = g32(t + 4);
          let dt = null;
          const ex = find(ifd0, 0x8769);
          if (ex != null) { const e = find(g32(ex + 8), 0x9003); if (e != null) dt = ascii(e); }
          if (!dt) { const e = find(ifd0, 0x0132); if (e != null) dt = ascii(e); }
          const m = dt && dt.match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
          if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
          return null;
        }
        o += 2 + len;
      }
    } catch (e) { /* not a JPEG with EXIF */ }
    return null;
  }
  function nameTime(name) {
    const m = name.match(/(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})[T_\-. ]?(\d{2})[-_.:h]?(\d{2})(?:[-_.:m]?(\d{2}))?/);
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    return isNaN(d) ? null : d.getTime();
  }

  // ---------------------------------------------------------------- router
  function route() {
    const h = location.hash.replace(/^#/, '') || '/';
    $$('.topbar nav a').forEach(function (a) { a.classList.remove('active'); });
    const parts = h.split('/').filter(Boolean);
    window.scrollTo(0, 0);
    if (!parts.length) { document.body.classList.add('on-landing'); document.body.classList.remove('menu-open'); return renderHome(); }
    document.body.classList.toggle('on-landing', !parts.length);
    document.body.classList.remove('menu-open');
    if (parts[0] === 'projects') { nav('projects'); return renderProjects(); }
    if (parts[0] === 'method') { nav('method'); return renderMethod(); }
    if (parts[0] === 'pricing') { nav('pricing'); return renderPricing(); }
    if (parts[0] === 'new') { nav('new'); return renderWizard(); }
    if (parts[0] === 'demo') { return startDemo(); }
    if (parts[0] === 'p' && parts[1]) return renderResults(parts[1]);
    renderHome();
  }
  function nav(k) { const a = $('[data-nav="' + k + '"]'); if (a) a.classList.add('active'); }
  window.addEventListener('hashchange', route);
  (function () {
    const b = document.getElementById('menuBtn'); if (!b) return;
    b.addEventListener('click', function () { const o = document.body.classList.toggle('menu-open'); b.setAttribute('aria-expanded', o ? 'true' : 'false'); });
  })();

  // ================================================================= HOME (landing)
  let stopVisuals = [];
  function renderHome() {
    const projects = loadProjects();
    view.innerHTML = `
    <div class="lp">
      <section class="lp-hero">
        <canvas class="lp-bg" id="heroCv" aria-hidden="true"></canvas>
        <div class="lp-hero-text">
          <p class="lp-kicker">Sway</p>
          <h1>See buildings move.</h1>
          <p class="lp-sub">Sub-millimetre deformation monitoring<br class="br-wide"> from any camera you already own.</p>
          <div class="lp-cta"><a class="pill" href="#/demo">Try the live demo</a><a class="lnk" href="#/new">Start a project <span>›</span></a></div>
        </div>
        <div class="lp-readout" aria-hidden="true"><span>Top displacement</span><b id="heroVal">+0.0 mm</b><i>± 0.2 mm · camera shake removed</i></div>
      </section>

      <section class="lp-sec lp-dark">
        <div class="lp-head"><h2>A hundredth of a pixel.</h2><p>Every straight edge holds thousands of pixels of evidence. Sway reads them all and finds the edge between pixels, not just at them.</p></div>
        <div class="lp-figure"><canvas id="pixCv" aria-label="Magnified edge: the fitted edge line moves within a single pixel"></canvas><div class="lp-tag">Edge position <b id="pixVal">0.00 px</b></div></div>
      </section>

      <section class="lp-sec lp-light">
        <div class="lp-head"><h2>Your camera shakes.<br>The reading doesn't.</h2><p>Wind and heat move cheap mounts. Sway measures the camera's own motion from buildings that stand still, and removes it.</p></div>
        <div class="lp-figure lp-figure-light"><canvas id="shakeCv" aria-label="Shaking camera view with stable measurement"></canvas>
          <div class="lp-meters"><div><span>Camera moved</span><b id="camVal">0.0 px</b></div><div><span>Building moved</span><b class="ok">0.00 mm</b></div></div></div>
      </section>

      <section class="lp-sec lp-grey">
        <div class="lp-head"><h2>Thermal sway, separated<br>from real movement.</h2><p>Buildings breathe with the sun every day. Sway models that cycle, so a genuine shift stands out, with an honest error bar.</p></div>
        <div class="lp-chart">${seriesSvg()}</div>
      </section>

      <section class="lp-sec lp-light">
        <div class="lp-head"><h2>19× more accurate.</h2><p>Against template tracking under camera drift, on scenes with exactly known truth.</p></div>
        <div class="lp-bars">
          ${[['Template tracking (NCC)', 0.3065], ['Image correlation (DIC)', 0.2988], ['Sway', 0.0155]].map(function (b) {
            return `<div class="bar-row${b[0] === 'Sway' ? ' me' : ''}"><span>${b[0]}</span><div class="bar"><i style="width:${Math.max(1.5, 100 * b[1] / 0.3065).toFixed(1)}%"></i></div><b>${b[1].toFixed(3)} px</b></div>`; }).join('')}
          <p class="lp-note">Error per photo in the synthetic benchmark. Field validation is under way. <a href="#/method">How it works ›</a></p>
        </div>
      </section>

      <section class="lp-sec lp-white">
        <div class="lp-head"><h2>Three steps. No sensors.</h2></div>
        <div class="lp-steps">
          <div><span class="num">1</span><h3>Photograph</h3><p>A fixed phone, webcam or security camera. Hourly photos are enough.</p></div>
          <div><span class="num">2</span><h3>Mark edges</h3><p>Trace the roofline and a building that stands still. Sway snaps to them.</p></div>
          <div><span class="num">3</span><h3>Read the report</h3><p>Movement, tilt, trend and alerts. Processed privately in your browser.</p></div>
        </div>
        <div class="lp-cta center"><a class="pill" href="#/new">Start a project</a>${projects.length ? `<a class="lnk" href="#/projects">Your projects (${projects.length}) <span>›</span></a>` : `<a class="lnk" href="#/demo">See the demo <span>›</span></a>`}</div>
      </section>
      <footer class="lp-foot"><span>Sway · camera-based structural monitoring</span><span><a href="#/method">Method</a><a href="#/pricing">Pricing</a><a href="https://github.com/Issimonmutunga/sway">GitHub</a></span></footer>
    </div>`;
    const V = window.SwayVisuals;
    stopVisuals.forEach(function (f) { f(); });
    stopVisuals = [
      V.hero($('#heroCv'), function (mm) { const el = $('#heroVal'); if (el) el.textContent = (mm >= 0 ? '+' : '−') + Math.abs(mm).toFixed(1) + ' mm'; },
        function () { const t = $('.lp-hero-text'), h = $('.lp-hero'); return t && h ? t.getBoundingClientRect().bottom - h.getBoundingClientRect().top : 0; }),
      V.pixel($('#pixCv'), function (p) { const el = $('#pixVal'); if (el) el.textContent = p.toFixed(2) + ' px'; }),
      V.shake($('#shakeCv'), function (px) { const el = $('#camVal'); if (el) el.textContent = px.toFixed(1) + ' px'; })
    ];
  }
  function seriesSvg() {
    const W = 900, H = 300, n = 240, pts = [], band = [];
    for (let i = 0; i < n; i++) {
      const d = i / 40, y = 1.2 * Math.sin(2 * Math.PI * (d - 0.375)) + 0.15 * d + (d > 3.6 ? 2.4 : 0) + 0.25 * Math.sin(i * 12.9898) * Math.cos(i * 4.1);
      pts.push([30 + (W - 60) * i / (n - 1), y]);
    }
    const yMin = -2, yMax = 5, Y = function (v) { return H - 30 - (v - yMin) / (yMax - yMin) * (H - 60); };
    const line = pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + Y(p[1]).toFixed(1); }).join(' ');
    const up = pts.map(function (p) { return p[0].toFixed(1) + ',' + Y(p[1] + 0.45).toFixed(1); }), dn = pts.slice().reverse().map(function (p) { return p[0].toFixed(1) + ',' + Y(p[1] - 0.45).toFixed(1); });
    const sx = 30 + (W - 60) * (3.6 * 40) / (n - 1);
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Displacement over six days: a daily thermal cycle, then a sudden shift on day four">
      <polygon points="${up.concat(dn).join(' ')}" fill="rgba(0,113,227,.12)"/>
      <path d="${line}" fill="none" stroke="#0071e3" stroke-width="2.2" stroke-linejoin="round"/>
      <line x1="${sx}" y1="24" x2="${sx}" y2="${H - 24}" stroke="#ff7a45" stroke-width="1.5" stroke-dasharray="4 5"/>
      <text x="${sx + 10}" y="40" class="lab-o">Real shift detected</text>
      <text x="40" y="40" class="lab">Daily thermal cycle</text>
      ${[0, 1, 2, 3, 4, 5].map(function (d) { return `<text x="${30 + (W - 60) * d * 40 / (n - 1)}" y="${H - 6}" class="ax">Day ${d + 1}</text>`; }).join('')}
    </svg>`;
  }

  // ================================================================= PROJECTS
  function renderProjects() {
    const projects = loadProjects();
    view.innerHTML = `<div class="wrap">
      <div class="row" style="margin-bottom:18px"><h1 style="margin:0">Projects</h1><span class="spacer"></span><a class="pill pill-sm" href="#/new">New project</a></div>
      <div id="plist" class="grid">${projects.length ? '' : `<div class="empty"><p><b>No projects yet.</b></p><p class="small">Create a project from a series of photos taken by one fixed camera, or run the demo to see a full analysis with known ground truth.</p><div class="row" style="justify-content:center"><a class="pill" href="#/new">Create a project</a><a class="lnk" href="#/demo">Run the demo <span>›</span></a></div></div>`}</div>
    </div>`;
    const list = $('#plist');
    projects.forEach(function (p) {
      const st = projectStatus(p);
      const d = document.createElement('div');
      d.className = 'project';
      d.innerHTML = `<img src="${p.thumb || ''}" alt="">
        <div class="pinfo"><div class="row" style="gap:8px"><b>${esc(p.name)}</b>${p.demo ? '<span class="chip info">demo</span>' : ''}</div>
        <div class="muted small">${p.frames.length} photos · ${p.frames.length ? dateStr(p.frames[0].t) + ' → ' + dateStr(p.frames[p.frames.length - 1].t) : ''}</div></div>
        <span class="chip ${st.cls}"><span class="dot"></span>${st.short}</span>`;
      d.onclick = function () { location.hash = '#/p/' + p.id; };
      list.appendChild(d);
    });
  }

  // ================================================================= WIZARD
  let W = null;   // wizard state
  function newWizard() {
    return { step: 1, name: 'Site ' + new Date().toLocaleDateString(), sources: [], gray0: null, base0: null, edges: [], basePt: null,
      scale: null, scaleMeters: null, alertMM: 25, alertTiltN: 500, model: null, demo: null, combineBursts: true, siteNote: '' };
  }

  function renderWizard() {
    if (!W) W = newWizard();
    const steps = ['Add photos', 'Mark edges', 'Scale & alerts', 'Analyze'];
    view.innerHTML = `<div class="wrap">
      <div class="row" style="margin-bottom:16px"><h2 style="margin:0">${W.demo ? 'Demo project' : 'New monitoring project'}</h2>${W.demo ? '<span class="chip info">synthetic scene with known ground truth</span>' : ''}<span class="spacer"></span>
      <button class="btn btn-ghost btn-sm" id="wzCancel">Cancel</button></div>
      <div class="stepper">${steps.map(function (s, i) { const n = i + 1; return `<div class="step ${n === W.step ? 'active' : n < W.step ? 'done' : ''}" data-step="${n}"><span class="n">${n < W.step ? '✓' : n}</span><span class="lbl">${s}</span></div>`; }).join('')}</div>
      <div id="wzBody"></div></div>`;
    $('#wzCancel').onclick = function () { W = null; location.hash = '#/projects'; };
    $$('.step.done').forEach(function (s) { s.onclick = function () { W.step = +s.dataset.step; renderWizard(); }; });
    ({ 1: stepPhotos, 2: stepEdges, 3: stepScale, 4: stepAnalyze })[W.step]($('#wzBody'));
  }

  // ---------------------------------------------------------- step 1
  function stepPhotos(body) {
    body.innerHTML = `<div class="grid g-side">
      <div class="card">
        <h3>1. Add photos from one fixed camera</h3>
        <p class="muted small">Use photos of the same view taken over time: hourly, daily or weekly. Sway reads the time from the photo metadata (EXIF) or the file name. The <b>first photo is the baseline</b>; every later photo is compared with it.</p>
        <div class="drop" id="drop"><div class="big">⇪</div><p class="fine-pointer"><b>Drop photos here</b> or click to choose</p><p class="coarse-pointer"><b>Tap to choose photos</b></p><p class="muted small">JPEG or PNG, all the same size. Everything is processed in your browser; nothing is uploaded.</p></div>
        <input type="file" id="fileIn" accept="image/*" multiple hidden>
        <div id="flist"></div>
      </div>
      <div class="card">
        <h3>Project details</h3>
        <label class="f">Project name</label><input type="text" id="pname" value="${esc(W.name)}">
        <label class="f">Site notes (optional)</label><input type="text" id="pnote" placeholder="e.g. 14-storey residential block, camera on roof of no. 22" value="${esc(W.siteNote)}">
        <h3 style="margin-top:22px">Good photos make precise results</h3>
        <ul class="small muted" style="padding-left:18px">
          <li>Mount the camera rigidly. Sway removes small shakes and drifts, but not a re-aimed camera.</li>
          <li>Frame the <b>top of the building</b> against the sky, plus at least one structure that doesn't move: a low building, a wall or the ground line.</li>
          <li>Shoot in even light. Overcast or early morning gives the least heat shimmer.</li>
          <li>For the best accuracy, take a quick <b>burst of 5–10 photos</b> each time. Sway averages them automatically.</li>
        </ul>
      </div>
      <div class="row wz-nav"><span class="small muted" id="navStat1"></span><span class="spacer"></span><button class="btn btn-primary" id="next1" ${W.sources.length >= 2 ? '' : 'disabled'}>Next: mark edges →</button></div></div>`;
    const drop = $('#drop'), fin = $('#fileIn');
    drop.onclick = function () { fin.click(); };
    drop.ondragover = function (e) { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = function () { drop.classList.remove('over'); };
    drop.ondrop = function (e) { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
    fin.onchange = function () { addFiles(fin.files); };
    $('#pname').oninput = function (e) { W.name = e.target.value; };
    $('#pnote').oninput = function (e) { W.siteNote = e.target.value; };
    $('#next1').onclick = async function () {
      const btn = $('#next1'); btn.disabled = true; btn.textContent = 'Loading baseline…';
      try { await prepareBaseline(); W.step = 2; renderWizard(); }
      catch (err) { toast('Could not read the first photo: ' + err.message); btn.disabled = false; btn.textContent = 'Next: mark edges →'; }
    };
    listFiles();
  }
  async function addFiles(fl) {
    const files = Array.prototype.slice.call(fl).filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|bmp|tiff?)$/i.test(f.name); });
    for (const f of files) {
      const ex = await exifTime(f), nt = nameTime(f.name);
      W.sources.push({ kind: 'file', file: f, name: f.name, t: ex || nt || f.lastModified, tsrc: ex ? 'EXIF' : nt ? 'file name' : 'file date' });
    }
    W.sources.sort(function (a, b) { return a.t - b.t; });
    W.gray0 = null; W.edges = []; W.model = null;
    listFiles();
  }
  function listFiles() {
    const el = $('#flist'); if (!el) return;
    const n = W.sources.length;
    const nb = $('#next1'); if (nb) nb.disabled = n < 2;
    const ns = $('#navStat1'); if (ns) ns.textContent = n ? n + ' photo' + (n > 1 ? 's' : '') + (n < 2 ? ' · add at least 2' : '') : 'Add at least 2 photos';
    if (!n) { el.innerHTML = ''; return; }
    const span = W.sources[n - 1].t - W.sources[0].t;
    const srcs = {}; W.sources.forEach(function (s) { srcs[s.tsrc] = (srcs[s.tsrc] || 0) + 1; });
    el.innerHTML = `<div class="row" style="margin-top:14px"><b>${n} photos</b><span class="muted small">${dateStr(W.sources[0].t)} → ${dateStr(W.sources[n - 1].t)} (${(span / 86400000).toFixed(1)} days)</span><span class="spacer"></span><button class="btn btn-sm btn-ghost" id="clr">Clear</button></div>
      <div class="muted small">Times from: ${Object.keys(srcs).map(function (k) { return srcs[k] + ' × ' + k; }).join(', ')}</div>
      <div class="thumbs">${W.sources.slice(0, 200).map(function (s, i) { return `<div title="${esc(s.name)}">${i === 0 ? '★ ' : ''}${esc(s.name)}</div>`; }).join('')}</div>`;
    $('#clr').onclick = function () { W.sources = []; W.gray0 = null; W.edges = []; listFiles(); };
  }
  async function prepareBaseline() {
    if (W.gray0) return;
    W.gray0 = await loadSource(W.sources[0]);
    W.base0 = grayToCanvas(W.gray0);
    Core.splineCoefficients(W.gray0);
  }

  // ---------------------------------------------------------- edge editor (steps 2 & 3)
  function makeEditor(wrap, opts) {
    const cv = document.createElement('canvas'); wrap.appendChild(cv);
    const loupe = document.createElement('div'); loupe.className = 'loupe'; const lc = document.createElement('canvas'); lc.width = lc.height = 150; loupe.appendChild(lc); wrap.appendChild(loupe);
    const hint = document.createElement('div'); hint.className = 'hint'; wrap.appendChild(hint);
    const delBtn = document.createElement('button'); delBtn.className = 'ed-del'; delBtn.type = 'button'; delBtn.textContent = 'Delete edge'; wrap.appendChild(delBtn);
    const ctx = cv.getContext('2d');
    const img = W.base0;
    const V = { s: 1, ox: 0, oy: 0 };
    let tool = opts.tool, drag = null, hover = null, selected = -1, panning = null, spaceDown = false;
    const touches = new Map(); let pinch = null, touchDrag = false;
    function showDel() { delBtn.style.display = opts.deletable && selected >= 0 && selected < W.edges.length ? 'block' : 'none'; }
    function deleteSelected() {
      if (selected < 0 || selected >= W.edges.length) return;
      W.edges.splice(selected, 1); selected = -1; opts.onChange(); opts.onSelect && opts.onSelect(-1); draw();
    }
    delBtn.addEventListener('click', function (e) { e.stopPropagation(); deleteSelected(); });
    function fit() {
      if (window.innerWidth <= 760) { // phone: size the canvas to the photo instead of a fixed tall box
        const w0 = wrap.getBoundingClientRect().width;
        wrap.style.height = Math.round(Math.max(240, Math.min(window.innerHeight * 0.62, w0 * img.height / img.width + 28))) + 'px';
      } else wrap.style.height = '';
      const r = wrap.getBoundingClientRect();
      cv.width = r.width * devicePixelRatio; cv.height = r.height * devicePixelRatio;
      V.s = Math.min(cv.width / img.width, cv.height / img.height) * 0.98;
      V.ox = (cv.width - img.width * V.s) / 2; V.oy = (cv.height - img.height * V.s) / 2;
    }
    function toImg(e) { const r = cv.getBoundingClientRect(); const x = (e.clientX - r.left) * devicePixelRatio, y = (e.clientY - r.top) * devicePixelRatio; return { x: (x - V.ox) / V.s, y: (y - V.oy) / V.s, sx: x, sy: y }; }
    function S(p) { return { x: p.x * V.s + V.ox, y: p.y * V.s + V.oy }; }
    function draw() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#1b232c'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.imageSmoothingEnabled = V.s < 2;
      ctx.drawImage(img, V.ox, V.oy, img.width * V.s, img.height * V.s);
      const dpr = devicePixelRatio;
      // profiles of the model
      if (W.model && opts.showProfiles) {
        ctx.lineWidth = 1 * dpr;
        W.model.profiles.forEach(function (p) {
          const H = W.model.half;
          const a = S({ x: p.x - p.nx * H, y: p.y - p.ny * H }), b = S({ x: p.x + p.nx * H, y: p.y + p.ny * H });
          ctx.strokeStyle = p.target ? 'rgba(255,170,140,.55)' : 'rgba(150,200,255,.55)';
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        });
      }
      W.edges.forEach(function (e, i) {
        const a = S({ x: e.x1, y: e.y1 }), b = S({ x: e.x2, y: e.y2 });
        ctx.strokeStyle = e.group === 'target' ? COL.target : COL.reference;
        ctx.lineWidth = (i === selected ? 4.5 : 2.8) * dpr;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.fillStyle = '#fff';
        [a, b].forEach(function (q) { ctx.beginPath(); ctx.arc(q.x, q.y, 3.2 * dpr, 0, 7); ctx.fill(); });
        if (e.weak) { ctx.fillStyle = '#ffd34d'; ctx.font = (12 * dpr) + 'px sans-serif'; ctx.fillText('weak edge', (a.x + b.x) / 2 + 6, (a.y + b.y) / 2 - 6); }
      });
      if (drag && (tool === 'target' || tool === 'reference' || tool === 'scale')) {
        const a = S(drag.a), b = S(drag.b);
        ctx.strokeStyle = tool === 'target' ? COL.target : tool === 'reference' ? COL.reference : '#ffd34d';
        ctx.setLineDash([6 * dpr, 4 * dpr]); ctx.lineWidth = 2 * dpr;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.setLineDash([]);
      }
      if (W.scale) {
        const a = S({ x: W.scale.x1, y: W.scale.y1 }), b = S({ x: W.scale.x2, y: W.scale.y2 });
        ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2.5 * dpr; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.fillStyle = '#ffd34d'; ctx.font = 'bold ' + (12 * dpr) + 'px sans-serif';
        ctx.fillText((W.scaleMeters ? W.scaleMeters + ' m' : 'known length'), (a.x + b.x) / 2 + 8, (a.y + b.y) / 2 - 8);
      }
      if (W.basePt) {
        const p = S(W.basePt);
        ctx.strokeStyle = '#7fe3d8'; ctx.lineWidth = 2.5 * dpr;
        ctx.beginPath(); ctx.moveTo(p.x - 12 * dpr, p.y); ctx.lineTo(p.x + 12 * dpr, p.y); ctx.moveTo(p.x, p.y - 12 * dpr); ctx.lineTo(p.x, p.y + 12 * dpr); ctx.stroke();
        ctx.fillStyle = '#7fe3d8'; ctx.font = 'bold ' + (12 * dpr) + 'px sans-serif'; ctx.fillText('building base', p.x + 10 * dpr, p.y - 8 * dpr);
        if (W.model && W.model.nTarget) {
          const c = S({ x: W.model.ctx, y: W.model.cty });
          ctx.setLineDash([4 * dpr, 4 * dpr]); ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(c.x, c.y); ctx.stroke(); ctx.setLineDash([]);
        }
      }
      drawLoupe();
      showDel();
    }
    function drawLoupe() {
      const drawing = tool === 'target' || tool === 'reference' || tool === 'base' || tool === 'scale';
      if (!hover || !drawing) { loupe.style.display = 'none'; return; }
      const z = 8, half = 75 / z;
      const lx = lc.getContext('2d'); lx.imageSmoothingEnabled = false;
      lx.fillStyle = '#000'; lx.fillRect(0, 0, 150, 150);
      lx.drawImage(img, hover.x - half, hover.y - half, 2 * half, 2 * half, 0, 0, 150, 150);
      const P = function (q) { return { x: (q.x - hover.x + half) * z, y: (q.y - hover.y + half) * z }; };
      W.edges.forEach(function (e) { const a = P({ x: e.x1, y: e.y1 }), b = P({ x: e.x2, y: e.y2 }); lx.strokeStyle = e.group === 'target' ? COL.target : COL.reference; lx.lineWidth = 1.5; lx.beginPath(); lx.moveTo(a.x, a.y); lx.lineTo(b.x, b.y); lx.stroke(); });
      if (drag) { const a = P(drag.a), b = P(drag.b); lx.strokeStyle = '#ffd34d'; lx.setLineDash([4, 3]); lx.beginPath(); lx.moveTo(a.x, a.y); lx.lineTo(b.x, b.y); lx.stroke(); lx.setLineDash([]); }
      lx.strokeStyle = 'rgba(255,255,255,.9)'; lx.lineWidth = 1;
      lx.beginPath(); lx.moveTo(75, 62); lx.lineTo(75, 88); lx.moveTo(62, 75); lx.lineTo(88, 75); lx.stroke();
      loupe.style.display = 'block';
      const r = wrap.getBoundingClientRect();
      const hx = hover.sx / devicePixelRatio, hy = hover.sy / devicePixelRatio;
      let left, top;
      if (touchDrag) { // centred well above the fingertip, so the finger never hides it
        left = Math.max(4, Math.min(r.width - 154, hx - 75)); top = hy - 75 - 120;
        if (top < 4) top = Math.min(r.height - 154, hy + 70);
      } else {
        left = hx + 24; top = hy - 170;
        if (left + 150 > r.width) left = hx - 174;
        if (top < 4) top = hy + 24;
      }
      loupe.style.left = left + 'px'; loupe.style.top = top + 'px';
    }
    function nearestEdge(p, coarse) {
      let best = -1, bd = (coarse ? 26 : 10) * devicePixelRatio / V.s;
      W.edges.forEach(function (e, i) {
        const dx = e.x2 - e.x1, dy = e.y2 - e.y1, L2 = dx * dx + dy * dy;
        let t = ((p.x - e.x1) * dx + (p.y - e.y1) * dy) / L2; t = Math.max(0, Math.min(1, t));
        const d = Math.hypot(p.x - (e.x1 + t * dx), p.y - (e.y1 + t * dy));
        if (d < bd) { bd = d; best = i; }
      });
      return best;
    }
    function pinchState() {
      const ps = Array.from(touches.values()), r = cv.getBoundingClientRect(), d = devicePixelRatio;
      return { d: Math.max(1, Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y)), mx: ((ps[0].x + ps[1].x) / 2 - r.left) * d, my: ((ps[0].y + ps[1].y) / 2 - r.top) * d };
    }
    cv.addEventListener('pointerdown', function (e) {
      const coarse = e.pointerType !== 'mouse';
      if (coarse) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        if (touches.size >= 2) { // second finger: abandon the stroke and pinch-zoom instead
          drag = null; panning = null; hover = null; touchDrag = false;
          const q = pinchState(); pinch = { d: q.d, s: V.s, ix: (q.mx - V.ox) / V.s, iy: (q.my - V.oy) / V.s };
          e.preventDefault(); draw(); return;
        }
        if (pinch) return;
      }
      const p = toImg(e);
      if (e.button === 1 || e.button === 2 || tool === 'pan' || spaceDown) { panning = { x: p.sx, y: p.sy, ox: V.ox, oy: V.oy }; wrap.style.cursor = 'grabbing'; e.preventDefault(); return; }
      if (tool === 'target' || tool === 'reference' || tool === 'scale') { drag = { a: { x: p.x, y: p.y }, b: { x: p.x, y: p.y }, coarse: coarse }; touchDrag = coarse; if (coarse) { hover = p; draw(); } }
      else if (tool === 'base') { W.basePt = { x: p.x, y: p.y }; opts.onChange(); draw(); }
      else if (tool === 'select') { selected = nearestEdge(p, coarse); draw(); opts.onSelect && opts.onSelect(selected); }
    });
    window.addEventListener('pointermove', onMove);
    function onMove(e) {
      if (!document.body.contains(cv)) { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onCancel); return; }
      if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) {
        if (touches.size >= 2) {
          const q = pinchState(), ns = Math.max(0.05, Math.min(40, pinch.s * q.d / pinch.d));
          V.s = ns; V.ox = q.mx - pinch.ix * ns; V.oy = q.my - pinch.iy * ns; draw();
        }
        return;
      }
      if (e.pointerType !== 'mouse' && !touches.has(e.pointerId)) return; // finger moving elsewhere on the page
      const p = toImg(e);
      if (panning) { V.ox = panning.ox + (p.sx - panning.x); V.oy = panning.oy + (p.sy - panning.y); draw(); return; }
      const r = cv.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (e.pointerType === 'mouse' || drag) hover = inside || drag ? p : null;
      if (drag) {
        drag.b = { x: p.x, y: p.y };
        if (e.shiftKey) { // constrain to horizontal / vertical
          if (Math.abs(drag.b.x - drag.a.x) > Math.abs(drag.b.y - drag.a.y)) drag.b.y = drag.a.y; else drag.b.x = drag.a.x;
        }
      }
      draw();
    }
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    function endTouch(e) {
      const had = touches.delete(e.pointerId);
      if (had && !touches.size) { touchDrag = false; if (!drag) hover = null; }
      if (pinch) { if (!touches.size) { pinch = null; hover = null; draw(); } return true; }
      return false;
    }
    function onCancel(e) { endTouch(e); drag = null; panning = null; touchDrag = false; hover = null; draw(); }
    function onUp(e) {
      if (endTouch(e)) return;
      if (panning) { panning = null; wrap.style.cursor = ''; return; }
      if (!drag) return;
      const d = drag; drag = null;
      if (d.coarse) { hover = null; touchDrag = false; }
      const L = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y);
      const minL = d.coarse ? Math.max(10, 24 * devicePixelRatio / V.s) : 10;
      if (L < minL) { draw(); if (L > 0.5) toast(d.coarse ? 'Drag your finger along the full length of an edge.' : 'Drag along the full length of an edge (at least 10 px).'); return; }
      if (tool === 'scale') { W.scale = { x1: d.a.x, y1: d.a.y, x2: d.b.x, y2: d.b.y }; opts.onChange(); draw(); return; }
      const raw = { x1: d.a.x, y1: d.a.y, x2: d.b.x, y2: d.b.y, group: tool };
      // search band across the stroke: a few screen points for a mouse, a fingertip's width for touch
      const tolPx = (d.coarse ? 14 : 5) * devicePixelRatio / V.s;
      const sn = Core.snapEdge(W.gray0, raw, Math.max(6, Math.min(60, Math.round(tolPx))));
      let edge;
      if (sn && sn.inliers >= 6 && sn.contrast > 8) {
        edge = { x1: sn.x1, y1: sn.y1, x2: sn.x2, y2: sn.y2, group: tool, contrast: sn.contrast, straightness: sn.straightness, weak: sn.straightness > 0.35 || sn.contrast < 15 };
        if (edge.weak) toast('Edge marked, but it is faint or not straight. Prefer a crisp silhouette edge.');
      } else { toast('No clear straight edge found there. Try along a roofline or a building side.'); draw(); return; }
      W.edges.push(edge);
      opts.onChange(); draw();
    }
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      const p = toImg(e), f = Math.exp(-e.deltaY * 0.0015);
      const ns = Math.max(0.05, Math.min(40, V.s * f));
      V.ox = p.sx - p.x * ns; V.oy = p.sy - p.y * ns; V.s = ns; draw();
    }, { passive: false });
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    cv.addEventListener('pointerleave', function () { hover = null; drawLoupe(); });
    function onKey(e) {
      if (!document.body.contains(cv)) { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); return; }
      if (e.target.tagName === 'INPUT') return;
      if (e.code === 'Space') { spaceDown = true; e.preventDefault(); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected >= 0) { W.edges.splice(selected, 1); selected = -1; opts.onChange(); draw(); }
      if (e.key === 'Escape') { drag = null; draw(); }
    }
    function onKeyUp(e) { if (e.code === 'Space') spaceDown = false; }
    window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', function rs() { if (!document.body.contains(cv)) { window.removeEventListener('resize', rs); return; } fit(); draw(); });
    fit(); draw();
    return {
      setTool: function (t, h) { tool = t; wrap.className = 'canvas-wrap tool-' + t; hint.textContent = h || ''; hint.style.display = h ? 'block' : 'none'; draw(); },
      redraw: draw,
      select: function (i) { selected = i; draw(); },
      zoom: function (f) { const cx = cv.width / 2, cy = cv.height / 2; const ix = (cx - V.ox) / V.s, iy = (cy - V.oy) / V.s; V.s *= f; V.ox = cx - ix * V.s; V.oy = cy - iy * V.s; draw(); },
      fit: function () { fit(); draw(); }
    };
  }

  function rebuildModel() {
    if (!W.edges.length) { W.model = null; return; }
    W.model = Core.buildModel(W.gray0, W.edges.map(function (e) { return { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, group: e.group }; }));
  }
  function mmPerPx() {
    if (!W.scale || !(W.scaleMeters > 0)) return null;
    return W.scaleMeters * 1000 / Math.hypot(W.scale.x2 - W.scale.x1, W.scale.y2 - W.scale.y1);
  }

  // ---------------------------------------------------------- step 2
  function stepEdges(body) {
    body.innerHTML = `<div class="editor">
      <div>
        <div class="toolbar">
          <button class="tool" data-tool="target"><span class="sw" style="background:${COL.target}"></span><span>Target<span class="long"> edge</span></span> <span class="muted small kbd">(T)</span></button>
          <button class="tool" data-tool="reference"><span class="sw" style="background:${COL.reference}"></span><span>Ref<span class="long">erence edge</span></span> <span class="muted small kbd">(R)</span></button>
          <button class="tool" data-tool="select"><span>Select<span class="long"> / delete</span></span> <span class="muted small kbd">(S)</span></button>
          <button class="tool" data-tool="pan">Pan <span class="muted small kbd">(space)</span></button>
          <span class="spacer"></span>
          <button class="tool" id="zin">＋</button><button class="tool" id="zout">－</button><button class="tool" id="zfit">Fit</button>
        </div>
        <div class="canvas-wrap" id="cwrap"></div>
        <p class="muted small fine-pointer" style="margin-top:8px">Drag along an edge; Sway snaps your line to the true edge with sub-pixel accuracy. Hold <b>Shift</b> for a perfectly horizontal or vertical line. Scroll to zoom.</p>
        <p class="muted small coarse-pointer" style="margin-top:8px">Drag your finger along an edge; Sway snaps it to the true edge. Pinch with two fingers to zoom in for longer, more precise edges.</p>
      </div>
      <div class="side">
        <div class="card" style="padding:18px">
          <h3>2. Mark the edges to watch</h3>
          <div class="check" id="ckT"><span class="ic">1</span><div><b style="color:${COL.target}">Target edges</b> on the building <b>top</b>: the roofline and upper parts of both sides. Use at least two directions.</div></div>
          <div class="check" id="ckR"><span class="ic">2</span><div><b style="color:${COL.reference}">Reference edges</b> on something that <b>does not move</b>: a neighbouring low building, a wall or the ground line. Use at least two directions, spread across the photo.</div></div>
          <div class="check" id="ckQ"><span class="ic">3</span><div><b>Geometry check</b>: Sway predicts the precision your setup will give.</div></div>
        </div>
        <div class="card" style="padding:18px;margin-top:14px">
          <div class="lbl muted small" style="font-weight:600">PREDICTED PRECISION (1σ, per photo)</div>
          <div class="big-num" id="precNum">—</div>
          <div class="gauge"><div id="precBar" style="width:0"></div></div>
          <div class="muted small" id="precTxt">Mark target and reference edges to see the forecast.</div>
          <div id="warns" class="small" style="color:var(--warn);margin-top:6px"></div>
        </div>
        <div class="card" style="padding:14px 18px;margin-top:14px">
          <div class="row"><b>Edges</b><span class="spacer"></span><span class="muted small" id="profCount"></span></div>
          <div id="elist"></div>
        </div>
      </div>
      <div class="row wz-nav"><button class="btn" id="back2">← Back</button><span class="small muted" id="navStat2"></span><span class="spacer"></span><button class="btn btn-primary" id="next2" disabled><span>Next<span class="long">: scale & alerts</span> →</span></button></div></div>`;
    const ed = makeEditor($('#cwrap'), { tool: 'target', showProfiles: true, deletable: true, onChange: update, onSelect: function () { renderList(); } });
    const hints = { target: 'Drag along the roofline or an upper side of the building being monitored.', reference: 'Drag along an edge of something that does not move.', select: COARSE ? 'Tap an edge to select it, then tap Delete edge.' : 'Click an edge, then press Delete to remove it.', pan: COARSE ? 'Drag to move around; pinch to zoom.' : 'Drag to move around; scroll to zoom.' };
    function setTool(t) { $$('.tool[data-tool]').forEach(function (b) { b.classList.toggle('active', b.dataset.tool === t); }); ed.setTool(t, hints[t]); }
    $$('.tool[data-tool]').forEach(function (b) { b.onclick = function () { setTool(b.dataset.tool); }; });
    setTool(W.edges.some(function (e) { return e.group === 'target'; }) ? 'reference' : 'target');
    $('#zin').onclick = function () { ed.zoom(1.4); }; $('#zout').onclick = function () { ed.zoom(1 / 1.4); }; $('#zfit').onclick = function () { ed.fit(); };
    $('#back2').onclick = function () { W.step = 1; renderWizard(); };
    $('#next2').onclick = function () { W.step = 3; renderWizard(); };
    function keyTools(e) {
      if (!$('#cwrap')) { window.removeEventListener('keydown', keyTools); return; }
      if (e.target.tagName === 'INPUT') return;
      const m = { t: 'target', r: 'reference', s: 'select' }[e.key.toLowerCase()]; if (m) setTool(m);
    }
    window.addEventListener('keydown', keyTools);
    function renderList() {
      const el = $('#elist');
      if (!W.edges.length) { el.innerHTML = '<p class="muted small">No edges yet.</p>'; return; }
      el.innerHTML = W.edges.map(function (e, i) {
        const L = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
        const dir = Math.abs(e.x2 - e.x1) > Math.abs(e.y2 - e.y1) ? 'horizontal' : 'vertical';
        return `<div class="edge-item" data-i="${i}"><span class="sw" style="background:${e.group === 'target' ? COL.target : COL.reference}"></span>
          <span>${e.group === 'target' ? 'Target' : 'Reference'} · ${dir} · ${L.toFixed(0)} px ${e.weak ? '<span class="chip warn">weak</span>' : ''}</span><span class="spacer"></span>
          <button class="btn btn-sm btn-ghost btn-danger" data-del="${i}" title="Delete">✕</button></div>`;
      }).join('');
      $$('[data-del]', el).forEach(function (b) { b.onclick = function (ev) { ev.stopPropagation(); W.edges.splice(+b.dataset.del, 1); update(); ed.redraw(); }; });
      $$('.edge-item', el).forEach(function (r) { r.onmouseenter = function () { ed.select(+r.dataset.i); }; r.onmouseleave = function () { ed.select(-1); }; r.onclick = function () { ed.select(+r.dataset.i); }; });
    }
    function update() {
      rebuildModel();
      renderList();
      const m = W.model;
      const dirOK = function (g) {
        const es = W.edges.filter(function (e) { return e.group === g; });
        const h = es.some(function (e) { return Math.abs(e.x2 - e.x1) > Math.abs(e.y2 - e.y1); }), v = es.some(function (e) { return Math.abs(e.x2 - e.x1) <= Math.abs(e.y2 - e.y1); });
        return h && v;
      };
      const tOK = dirOK('target'), rOK = dirOK('reference');
      $('#ckT').classList.toggle('ok', tOK); $('#ckR').classList.toggle('ok', rOK);
      const e = m && m.edop;
      const qOK = !!(e && e.ok && tOK && rOK);
      $('#ckQ').classList.toggle('ok', qOK);
      $('#next2').disabled = !qOK;
      const nTg = W.edges.filter(function (x) { return x.group === 'target'; }).length, nRf = W.edges.length - nTg;
      $('#navStat2').textContent = qOK ? '±' + fmtSig(Math.max(e.sigma.Dx, e.sigma.Dy)) + ' px' : !tOK ? 'Target: ' + nTg + ' edge' + (nTg === 1 ? '' : 's') + ', need both directions' : !rOK ? 'Reference: ' + nRf + ' edge' + (nRf === 1 ? '' : 's') + ', need both directions' : 'Check the warnings';
      $('#profCount').textContent = m ? m.profiles.length + ' profiles' : '';
      const num = $('#precNum'), bar = $('#precBar'), txt = $('#precTxt');
      if (e && e.sigma && isFinite(e.sigma.Dx)) {
        const sx = e.sigma.Dx, sy = e.sigma.Dy, sm = Math.max(sx, sy);
        num.textContent = '±' + fmtSig(sm) + ' px';
        const score = Math.max(0, Math.min(1, (Math.log10(0.2) - Math.log10(sm)) / (Math.log10(0.2) - Math.log10(0.003))));
        bar.style.width = (score * 100).toFixed(0) + '%';
        bar.style.background = score > 0.6 ? 'var(--ok)' : score > 0.3 ? 'var(--warn)' : 'var(--bad)';
        txt.innerHTML = `Horizontal ±${fmtSig(sx)} px · vertical ±${fmtSig(sy)} px.<br>That is about <b>1/${Math.round(1 / sm)}</b> of a pixel. Image noise: ${m.noise.toFixed(1)} grey levels. Multi-photo bursts improve this further.`;
      } else { num.textContent = '—'; bar.style.width = '0'; txt.textContent = 'Mark target and reference edges to see the forecast.'; }
      $('#warns').innerHTML = e ? e.warnings.map(function (w) { return '⚠ ' + esc(w); }).join('<br>') : '';
    }
    update();
  }

  // ---------------------------------------------------------- step 3
  function stepScale(body) {
    body.innerHTML = `<div class="editor">
      <div>
        <div class="toolbar">
          <button class="tool" data-tool="base"><span>✚ <span class="long">Building </span>base<span class="long"> point</span></span></button>
          <button class="tool" data-tool="scale">↔ Known length</button>
          <button class="tool" data-tool="pan">Pan</button>
          <span class="spacer"></span><button class="tool" id="zfit">Fit</button>
        </div>
        <div class="canvas-wrap" id="cwrap"></div>
      </div>
      <div class="side">
        <div class="card" style="padding:18px">
          <h3>3. Scale & alerts <span class="chip">optional</span></h3>
          <p class="muted small">Sway measures in pixels without calibration. Add these to get <b>millimetres</b> and <b>tilt</b>:</p>
          <div class="check ${W.basePt ? 'ok' : ''}"><span class="ic">✚</span><div><b>Building base</b>: tap or click where the monitored building meets the ground. Tilt (mm per m) then needs no other calibration.</div></div>
          <div class="check ${W.scale ? 'ok' : ''}"><span class="ic">↔</span><div><b>Known length</b>: drag across something of known size <i>on the same facade</i>, such as the building width or a floor height.</div></div>
          <label class="f">Known length (metres)</label><input type="number" id="meters" min="0" step="0.01" placeholder="e.g. 24.5" value="${W.scaleMeters || ''}">
          <div class="muted small" id="scaleTxt" style="margin-top:6px"></div>
        </div>
        <div class="card" style="padding:18px;margin-top:14px">
          <h3>Alert thresholds</h3>
          <label class="f">Alert if top displacement exceeds (mm)</label><input type="number" id="amm" min="0" step="1" value="${W.alertMM}">
          <label class="f">Alert if tilt exceeds 1 in …</label><input type="number" id="atilt" min="10" step="10" value="${W.alertTiltN}">
          <p class="muted small" style="margin-top:6px">A common serviceability limit for tilt is 1/500 to 1/250. Check your local code.</p>
          <label class="row small" style="margin-top:10px;gap:8px"><input type="checkbox" id="burst" ${W.combineBursts ? 'checked' : ''}> Average photos taken within 2 minutes (bursts)</label>
        </div>
      </div>
      <div class="row wz-nav"><button class="btn" id="back3">← Back</button><span class="spacer"></span><button class="btn btn-primary" id="next3"><span>Next<span class="long">: analyze</span> →</span></button></div></div>`;
    const ed = makeEditor($('#cwrap'), { tool: 'base', showProfiles: false, onChange: function () { stepScaleRefresh(); } });
    const hints = { base: (COARSE ? 'Tap' : 'Click') + ' the point where the building meets the ground.', scale: 'Drag across a feature of known length on the facade.', pan: COARSE ? 'Drag to move around; pinch to zoom.' : 'Drag to move around; scroll to zoom.' };
    function setTool(t) { $$('.tool[data-tool]').forEach(function (b) { b.classList.toggle('active', b.dataset.tool === t); }); ed.setTool(t, hints[t]); }
    $$('.tool[data-tool]').forEach(function (b) { b.onclick = function () { setTool(b.dataset.tool); }; });
    setTool(W.basePt ? 'scale' : 'base');
    $('#zfit').onclick = function () { ed.fit(); };
    $('#meters').oninput = function (e) { W.scaleMeters = parseFloat(e.target.value) || null; stepScaleRefresh(); ed.redraw(); };
    $('#amm').oninput = function (e) { W.alertMM = parseFloat(e.target.value) || 0; };
    $('#atilt').oninput = function (e) { W.alertTiltN = parseFloat(e.target.value) || 0; };
    $('#burst').onchange = function (e) { W.combineBursts = e.target.checked; };
    $('#back3').onclick = function () { W.step = 2; renderWizard(); };
    $('#next3').onclick = function () { W.step = 4; renderWizard(); };
    function stepScaleRefresh() {
      const checks = $$('.side .check');
      checks[0].classList.toggle('ok', !!W.basePt); checks[1].classList.toggle('ok', !!W.scale);
      const mpp = mmPerPx(), t = $('#scaleTxt');
      const parts = [];
      if (mpp) parts.push(`Scale: <b>${mpp.toFixed(2)} mm per pixel</b>. Predicted precision ≈ ±${fmtSig(W.model.edop.sigma.Dx * mpp)} mm per photo.`);
      else if (W.scale) parts.push('Enter the length in metres.');
      if (W.basePt && W.model) {
        const H = Math.hypot(W.model.ctx - W.basePt.x, W.model.cty - W.basePt.y);
        parts.push(`Monitored point is ${H.toFixed(0)} px above the base${mpp ? ' (' + (H * mpp / 1000).toFixed(1) + ' m)' : ''}. Tilt resolution ≈ 1 in ${Math.round(H / W.model.edop.sigma.Dx).toLocaleString()}.`);
      }
      t.innerHTML = parts.join('<br>');
    }
    stepScaleRefresh();
  }

  // ---------------------------------------------------------- step 4: analyze
  function stepAnalyze(body) {
    const n = W.sources.length;
    body.innerHTML = `<div class="grid g-side">
      <div class="card"><div class="row"><h3 style="margin:0">4. Analyze ${n} photos</h3><span class="spacer"></span><span class="muted small" id="eta"></span></div>
        <div class="progress" style="margin:14px 0"><div id="pbar"></div></div>
        <div class="chart" id="liveChart"></div>
        <div class="row" style="margin-top:14px"><button class="btn" id="back4">← Back</button><span class="spacer"></span><button class="btn btn-teal" id="go">Start analysis</button></div>
      </div>
      <div class="card"><h3>Setup summary</h3>
        <table class="t"><tbody>
          <tr><td>Photos</td><td><b>${n}</b> (${dateStr(W.sources[0].t)} → ${dateStr(W.sources[n - 1].t)})</td></tr>
          <tr><td>Image size</td><td>${W.gray0.w} × ${W.gray0.h}</td></tr>
          <tr><td>Target / reference edges</td><td>${W.edges.filter(function (e) { return e.group === 'target'; }).length} / ${W.edges.filter(function (e) { return e.group === 'reference'; }).length}</td></tr>
          <tr><td>Profiles</td><td>${W.model.profiles.length}</td></tr>
          <tr><td>Predicted precision</td><td>±${fmtSig(W.model.edop.sigmaD)} px${mmPerPx() ? ' (±' + fmtSig(W.model.edop.sigmaD * mmPerPx()) + ' mm)' : ''}</td></tr>
          <tr><td>Scale</td><td>${mmPerPx() ? mmPerPx().toFixed(2) + ' mm/px' : 'not set (results in px)'}</td></tr>
          <tr><td>Tilt</td><td>${W.basePt ? 'enabled' : 'not set'}</td></tr>
        </tbody></table>
        <div id="log" class="small muted" style="margin-top:12px;max-height:200px;overflow:auto"></div>
      </div></div>`;
    $('#back4').onclick = function () { W.step = 3; renderWizard(); };
    $('#go').onclick = function () { runAnalysis(); };
    if (W.demo) setTimeout(function () { const g = $('#go'); if (g && !g.disabled) runAnalysis(); }, 300);
  }

  async function runAnalysis() {
    const go = $('#go'); go.disabled = true; go.textContent = 'Analyzing…';
    let wake = null; // keep a phone screen on, so the page isn't suspended mid-run
    try { if (navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); } catch (err) { wake = null; }
    $('#back4').disabled = true;
    const model = W.model, srcs = W.sources, n = srcs.length;
    const mpp = mmPerPx(), unit = mpp ? 'mm' : 'px', k = mpp || 1;
    const frames = [];
    let prior = null;
    const t0 = performance.now();
    const log = $('#log');
    // group bursts
    const groups = [];
    srcs.forEach(function (s, i) {
      const g = groups[groups.length - 1];
      if (W.combineBursts && g && s.t - srcs[g[0]].t <= 120000 && i > 0 && g[0] !== 0) g.push(i); else groups.push([i]);
    });
    let done = 0;
    for (const g of groups) {
      const rs = [];
      for (const i of g) {
        let img;
        try { img = await loadSource(srcs[i]); }
        catch (e) { log.insertAdjacentHTML('afterbegin', `<div style="color:var(--bad)">${esc(srcs[i].name)}: unreadable</div>`); done++; continue; }
        if (img.w !== W.gray0.w || img.h !== W.gray0.h) { log.insertAdjacentHTML('afterbegin', `<div style="color:var(--bad)">${esc(srcs[i].name)}: different image size, skipped</div>`); done++; continue; }
        const r = Core.processFrame(model, img, { prior: prior || undefined });
        if (r.ok) { prior = r.theta.slice(); rs.push(r); }
        else log.insertAdjacentHTML('afterbegin', `<div style="color:var(--warn)">${esc(srcs[i].name)}: ${esc(r.reason)}</div>`);
        done++;
        $('#pbar').style.width = (100 * done / n).toFixed(1) + '%';
        const el = (performance.now() - t0) / 1000;
        $('#eta').textContent = done + ' / ' + n + ' · ' + Math.max(0, el / done * (n - done)).toFixed(0) + ' s left';
        await sleep0();
      }
      const src = srcs[g[0]];
      const r = Core.combineBurst(rs);
      const fr = { t: src.t, name: src.name + (g.length > 1 ? ' (+' + (g.length - 1) + ')' : ''), n: rs.length, ok: !!r.ok };
      if (r.ok) {
        Object.assign(fr, { Dx: r.Dx * k, Dy: r.Dy * k, sDx: r.sDx * k, sDy: r.sDy * k, om: r.om,
          camTx: r.cam.tx, camTy: r.cam.ty, camRot: r.cam.rot, camScale: r.cam.scale, inl: r.inlierFrac, rms: r.rms });
        if (src.kind === 'synth') {
          const tr = Synth.truthAt(src.scenario.scene, src.scenario.frames[src.index].dTilt, model.ctx, model.cty);
          fr.truthDx = tr.dx * k; fr.truthDy = tr.dy * k;
        }
      } else fr.reason = r.reason || 'failed';
      frames.push(fr);
      liveChart(frames, unit);
    }
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    // save project
    const id = W.projectId || uid();
    const p = {
      id: id, name: W.name, note: W.siteNote, created: Date.now(), demo: !!W.demo, unit: unit, mmPerPx: mpp,
      imageSize: { w: W.gray0.w, h: W.gray0.h }, thumb: thumbOf(W.base0, 720),
      edges: W.edges, basePt: W.basePt, scale: W.scale, scaleMeters: W.scaleMeters,
      alertMM: W.alertMM, alertTiltN: W.alertTiltN,
      model: { ctx: model.ctx, cty: model.cty, half: model.half, nProfiles: model.profiles.length, nTarget: model.nTarget, nRef: model.nRef, noise: model.noise, edop: { sigma: model.edop.sigma, sigmaD: model.edop.sigmaD } },
      frames: frames, seconds: +sec
    };
    putProject(p);
    sessions[id] = { sources: srcs, edges: W.edges };
    W = null;
    if (wake) wake.release().catch(function () {});
    toast('Analysis finished in ' + sec + ' s');
    location.hash = '#/p/' + id;
  }
  function liveChart(frames, unit) {
    const el = $('#liveChart'); if (!el) return;
    const ok = frames.filter(function (f) { return f.ok; });
    const series = [{ name: 'Horizontal displacement', color: COL.target, band: true, points: ok.map(function (f) { return { t: f.t, y: f.Dx, s: f.sDx }; }) }];
    if (ok.length && ok[0].truthDx != null) series.push({ name: 'Ground truth', color: COL.truth, dashed: true, width: 1.4, points: ok.map(function (f) { return { t: f.t, y: f.truthDx }; }) });
    Charts.lineChart(el, { series: series, unit: unit, unitShort: unit, height: 260, yZero: true });
  }

  // ================================================================= DEMO
  async function startDemo() {
    view.innerHTML = `<div class="wrap"><div class="card" style="max-width:560px;margin:60px auto;text-align:center"><h3>Preparing the demo…</h3><p class="muted small">Generating a synthetic 3-day photo series of a 60 m tower. The camera wobbles, the light changes, and the tower leans slightly, with a sudden 1 cm shift on day 2. Sway has to recover that movement without seeing the answer.</p><div class="progress"><div style="width:30%"></div></div></div></div>`;
    await sleep0(); await new Promise(function (r) { setTimeout(r, 60); });
    const k = 1.5;
    const sc = Synth.makeScenario({ k: k, days: 3, perDay: 24, seed: 2026, shimmer: 0.015, noise: 2.5,
      truth: { ratePxDay: 0.03, diurnalPx: 0.05, stepPx: 0.11, stepDay: 1.85 } });
    W = newWizard();
    W.demo = true; W.name = 'Demo: 60 m tower (synthetic)';
    W.siteNote = 'Synthetic scene with known ground truth';
    W.sources = sc.frames.map(function (f, i) { return { kind: 'synth', scenario: sc, index: i, name: 'frame_' + String(i).padStart(3, '0') + '.png', t: f.t, tsrc: 'synthetic' }; });
    await prepareBaseline();
    W.edges = sc.scene.edges.map(function (e) {
      const s = Core.snapEdge(W.gray0, e, 6);
      return { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, group: e.group, contrast: s.contrast, straightness: s.straightness, weak: false };
    });
    rebuildModel();
    W.basePt = { x: sc.scene.base.x, y: sc.scene.base.y };
    const tb = sc.scene.buildings[2];
    W.scale = { x1: tb.x0, y1: tb.y0 - 14 * k, x2: tb.x1, y2: tb.y0 - 14 * k };
    W.scaleMeters = 60 * (tb.x1 - tb.x0) / (sc.scene.base.y - tb.y0);   // building is 60 m tall
    W.scaleMeters = Math.round(W.scaleMeters * 100) / 100;
    W.alertMM = 25; W.alertTiltN = 1000;
    W.step = 2;
    history.replaceState(null, '', '#/new');
    renderWizard();
    toast('Edges are already marked for you. Look around, then click Next.');
  }

  // ================================================================= RESULTS
  function analyze(p) {
    const ok = p.frames.filter(function (f) { return f.ok; });
    const ax = Core.analyzeSeries(ok.map(function (f) { return { t: f.t, y: f.Dx, s: f.sDx }; }));
    const ay = Core.analyzeSeries(ok.map(function (f) { return { t: f.t, y: f.Dy, s: f.sDy }; }));
    let H = null;
    if (p.basePt) H = Math.hypot(p.model.ctx - p.basePt.x, p.model.cty - p.basePt.y) * (p.mmPerPx || 1);  // same unit as Dx
    return { ok: ok, ax: ax, ay: ay, H: H };
  }
  function projectStatus(p, A) {
    A = A || analyze(p);
    const last = A.ok[A.ok.length - 1];
    if (!last) return { cls: 'bad', short: 'No data', title: 'No valid measurements', text: 'Check the edges and photos.' };
    const reasons = [];
    let level = 0;
    if (p.unit === 'mm' && p.alertMM > 0 && Math.abs(last.Dx) > p.alertMM) { level = 2; reasons.push('top displacement ' + last.Dx.toFixed(1) + ' mm exceeds the ' + p.alertMM + ' mm limit'); }
    if (A.H && p.alertTiltN > 0 && Math.abs(last.Dx / A.H) > 1 / p.alertTiltN) { level = 2; reasons.push('tilt 1 in ' + Math.round(A.H / Math.abs(last.Dx)) + ' exceeds 1 in ' + p.alertTiltN); }
    if (A.ax.ok && A.ax.step) { level = Math.max(level, 1); reasons.push('sudden shift of ' + fmtSig(A.ax.step.size) + ' ' + p.unit + ' on ' + dateStr(A.ax.step.t)); }
    if (A.ax.ok && A.ax.spanDays >= 1 && Math.abs(A.ax.rate) > 3 * A.ax.rateSigma) { level = Math.max(level, 1); reasons.push('steady drift of ' + fmtSig(A.ax.rate) + ' ' + p.unit + '/day'); }
    if (level === 2) return { cls: 'bad', short: 'Alert', title: 'Alert: threshold exceeded', text: reasons.join('; ') + '.' };
    if (level === 1) return { cls: 'warn', short: 'Movement', title: 'Movement detected', text: 'Statistically significant ' + reasons.join('; ') + '. Still within your alert limits.' };
    return { cls: 'ok', short: 'Stable', title: 'Stable within measurement precision', text: 'No significant drift or sudden shift detected.' };
  }

  function renderResults(id) {
    const p = getProject(id);
    if (!p) { view.innerHTML = '<div class="wrap"><div class="empty">Project not found. <a href="#/projects">Back to projects</a></div></div>'; return; }
    const A = analyze(p), st = projectStatus(p, A), u = p.unit;
    const last = A.ok[A.ok.length - 1] || {};
    const tilt = A.H && last.Dx != null ? last.Dx / A.H : null;
    const rateYr = A.ax.ok ? A.ax.rate * 365.25 : null;
    const rateSigYr = A.ax.ok ? A.ax.rateSigma * 365.25 : null;
    const valid = A.ok.length, total = p.frames.length;
    const medSig = A.ok.map(function (f) { return f.sDx; }).sort(function (a, b) { return a - b; })[A.ok.length >> 1];
    let truthRmse = null;
    if (A.ok.length && A.ok[0].truthDx != null) truthRmse = Math.sqrt(A.ok.reduce(function (s, f) { return s + Math.pow(f.Dx - f.truthDx, 2); }, 0) / A.ok.length);
    const sess = sessions[id];
    view.innerHTML = `<div class="wrap">
      <div class="row" style="margin-bottom:6px"><a href="#/projects" class="muted small no-print" style="text-decoration:none">← Projects</a></div>
      <div class="row" style="margin-bottom:16px">
        <div><h2 style="margin:0">${esc(p.name)}</h2><div class="muted small">${esc(p.note || '')} ${p.note ? '·' : ''} ${total} photos · ${A.ok.length ? dateStr(A.ok[0].t) + ' → ' + dateStr(last.t) : ''}</div></div>
        <span class="spacer"></span>
        <button class="btn btn-sm" id="csv">⇩ Export CSV</button>
        <button class="btn btn-sm" id="setupJson" title="Edges and scale, for the command-line validation tools">⇩ Setup JSON</button>
        ${sess && !p.demo ? '<button class="btn btn-sm" id="injBtn" title="Validation test S: inject known shifts into these photos">Injection test</button>' : ''}
        <button class="btn btn-sm" id="print">⎙ Print report</button>
        <button class="btn btn-sm btn-ghost btn-danger" id="del">Delete</button>
      </div>
      <div class="status-banner ${st.cls}"><span class="chip ${st.cls}" style="font-size:.9rem"><span class="dot"></span>${st.short}</span><div><div class="big">${st.title}</div><div class="small">${esc(st.text)}</div></div></div>
      ${truthRmse != null ? `<div class="status-banner ok" style="background:#f2f0fb;border-color:#d8d0f0"><span class="chip" style="background:#e6e0f7;color:#6c3fb5">ground truth</span><div><div class="big">Measured vs. true movement: RMS error ${fmtSig(truthRmse)} ${u}</div><div class="small">This demo scene was generated with a known lean, thermal cycle and sudden shift, so Sway's estimates can be checked against the truth (purple dashed line).</div></div></div>` : ''}
      <div id="injCard"></div>
      <div class="grid g4" style="margin-bottom:18px">
        <div class="card kpi"><div class="lbl">Top displacement (latest)</div><div class="val">${fmt(last.Dx, u === 'mm' ? 1 : 3)} <small>${u}</small></div><div class="sub">± ${fmtSig(2 * (last.sDx || NaN))} ${u} (95%) · horizontal</div></div>
        <div class="card kpi"><div class="lbl">Tilt</div><div class="val">${tilt != null ? fmt(tilt * 1000, 3) + ' <small>mm/m</small>' : '—'}</div><div class="sub">${tilt != null ? (Math.abs(tilt) > 1e-9 ? '1 in ' + Math.round(1 / Math.abs(tilt)).toLocaleString() : 'none') + ' · limit 1 in ' + p.alertTiltN : 'Set the building base point to enable tilt'}</div></div>
        <div class="card kpi"><div class="lbl">Trend (thermal removed)</div><div class="val">${A.ax.ok && A.ax.spanDays >= 1 ? fmt(A.ax.rate, u === 'mm' ? 2 : 4) + ' <small>' + u + '/day</small>' : '—'}</div><div class="sub">${A.ax.ok && A.ax.spanDays >= 1 ? '± ' + fmtSig(2 * A.ax.rateSigma) + ' (95%) · ' + fmtSig(rateYr) + ' ± ' + fmtSig(2 * rateSigYr) + ' ' + u + '/yr' : 'Needs at least 1 day of photos'}</div></div>
        <div class="card kpi"><div class="lbl">Sudden shifts</div><div class="val">${A.ax.ok && A.ax.step ? fmtSig(A.ax.step.size) + ' <small>' + u + '</small>' : 'None'}</div><div class="sub">${A.ax.ok && A.ax.step ? 'on ' + dateStr(A.ax.step.t) + ' · ± ' + fmtSig(2 * A.ax.step.sigma) : 'No statistically significant step'}</div></div>
      </div>
      <div class="card" style="margin-bottom:18px">
        <div class="tabs" id="tabs"><button data-tab="x" class="active">Horizontal movement</button><button data-tab="y">Vertical movement</button><button data-tab="cam">Camera motion removed</button><button data-tab="q">Measurement quality</button></div>
        <div class="chart" id="mainChart"></div>
        <div class="muted small" id="chartNote" style="margin-top:8px"></div>
      </div>
      <div class="grid g2" style="margin-bottom:18px">
        <div class="card inspector"><div class="row"><h3 style="margin:0">Photo inspector</h3><span class="spacer"></span><label class="small muted row" style="gap:6px">Exaggerate ×<select id="exag" style="width:auto;padding:3px 6px"><option>100</option><option selected>300</option><option>1000</option></select></label></div>
          <p class="muted small" style="margin:6px 0 10px">${sess ? 'Drag the slider or click the chart. The arrow shows the measured movement of the building top, magnified.' : 'Photos are not stored. Reopen this project in the session where you analysed it to browse frames.'}</p>
          <canvas id="insp" width="900" height="560"></canvas>
          <input type="range" id="slider" min="0" max="${Math.max(0, p.frames.length - 1)}" value="${Math.max(0, p.frames.length - 1)}" style="margin-top:10px">
          <div id="inspInfo" class="small" style="margin-top:6px"></div>
        </div>
        <div class="card"><h3>Analysis details</h3>
          <table class="t"><tbody>
            <tr><td>Valid photos</td><td><b>${valid}</b> of ${total}${total - valid ? ' <span class="chip warn">' + (total - valid) + ' rejected</span>' : ''}</td></tr>
            <tr><td>Median precision (1σ)</td><td>± ${fmtSig(medSig)} ${u}${p.mmPerPx ? ' (± ' + fmtSig(medSig / p.mmPerPx) + ' px)' : ''}</td></tr>
            <tr><td>Setup forecast (EDOP)</td><td>± ${fmtSig(p.model.edop.sigma.Dx * (p.mmPerPx || 1))} ${u} horizontal</td></tr>
            <tr><td>Daily (thermal) cycle</td><td>${A.ax.ok && A.ax.diurnal.length ? fmtSig(A.ax.diurnal[0].amp) + ' ± ' + fmtSig(2 * A.ax.diurnal[0].sigma) + ' ' + u + ', peak ≈ ' + A.ax.diurnal[0].peakHour.toFixed(0) + ':00 UTC' : 'needs ≥ 1 day of photos'}</td></tr>
            <tr><td>Atmospheric jitter</td><td>${A.ax.ok ? fmtSig(A.ax.jitter) + ' ' + u + ' per photo' : '—'}</td></tr>
            <tr><td>Vertical trend</td><td>${A.ay.ok && A.ay.spanDays >= 1 ? fmtSig(A.ay.rate) + ' ± ' + fmtSig(2 * A.ay.rateSigma) + ' ' + u + '/day' : '—'}</td></tr>
            <tr><td>Edges / profiles</td><td>${p.model.nTarget} target + ${p.model.nRef} reference profiles on ${p.edges.length} edges</td></tr>
            <tr><td>Image noise</td><td>${p.model.noise.toFixed(1)} grey levels</td></tr>
            <tr><td>Scale</td><td>${p.mmPerPx ? p.mmPerPx.toFixed(2) + ' mm/px (from ' + p.scaleMeters + ' m reference)' : 'not calibrated (pixels)'}</td></tr>
            <tr><td>Processing time</td><td>${p.seconds} s in your browser</td></tr>
          </tbody></table>
          <p class="muted small" style="margin-top:10px">Displacements are relative to the first photo. Positive horizontal = toward the image's right; positive vertical = downward. Error bars are 95% intervals.</p>
        </div>
      </div>
      <div class="card"><h3>All measurements</h3><div class="scroll"><table class="t"><thead><tr><th>Time</th><th>Photo</th><th>Horizontal (${u})</th><th>Vertical (${u})</th><th>±95%</th><th>Camera shift (px)</th><th>Edge fit</th></tr></thead><tbody>
        ${p.frames.map(function (f) { return f.ok ? `<tr><td>${dateStr(f.t)}</td><td>${esc(f.name)}</td><td>${fmt(f.Dx, u === 'mm' ? 2 : 4)}</td><td>${fmt(f.Dy, u === 'mm' ? 2 : 4)}</td><td>${fmtSig(2 * f.sDx)}</td><td>${fmt(f.camTx, 1)}, ${fmt(f.camTy, 1)}</td><td>${(100 * f.inl).toFixed(0)}%</td></tr>` : `<tr class="bad"><td>${dateStr(f.t)}</td><td>${esc(f.name)}</td><td colspan="5">rejected: ${esc(f.reason || '')}</td></tr>`; }).join('')}
      </tbody></table></div></div>
    </div>`;
    $('#csv').onclick = function () { exportCsv(p, A); };
    $('#setupJson').onclick = function () {
      downloadText(fileBase(p) + '_setup.json', JSON.stringify({ name: p.name, imageSize: p.imageSize, edges: p.edges.map(function (e) { return { x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2, group: e.group }; }), mmPerPx: p.mmPerPx || null, basePt: p.basePt || null }, null, 1), 'application/json');
    };
    if ($('#injBtn')) $('#injBtn').onclick = function () { injectionTest(p, sess); };
    $('#print').onclick = function () { window.print(); };
    $('#del').onclick = function () { if (confirm('Delete project "' + p.name + '"? This cannot be undone.')) { deleteProject(id); location.hash = '#/projects'; } };
    let tab = 'x';
    $$('#tabs button').forEach(function (b) { b.onclick = function () { $$('#tabs button').forEach(function (x) { x.classList.remove('active'); }); b.classList.add('active'); tab = b.dataset.tab; drawMain(); }; });
    function drawMain() {
      const el = $('#mainChart'), note = $('#chartNote');
      const pts = function (k, sk) { return A.ok.map(function (f) { return { t: f.t, y: f[k], s: sk ? f[sk] : NaN }; }); };
      if (tab === 'x' || tab === 'y') {
        const an = tab === 'x' ? A.ax : A.ay, key = tab === 'x' ? 'Dx' : 'Dy';
        const series = [{ name: 'Measured', color: tab === 'x' ? COL.target : COL.y, band: true, points: pts(key, 's' + key), width: 1.6 }];
        if (an.ok) series.push({ name: 'Underlying trend', color: COL.trend, dashed: true, width: 2, points: an.trendCurve });
        if (A.ok.length && A.ok[0]['truth' + key] != null) series.push({ name: 'Ground truth', color: COL.truth, dashed: true, width: 1.3, points: A.ok.map(function (f) { return { t: f.t, y: f['truth' + key] }; }) });
        const hl = [];
        if (tab === 'x' && u === 'mm' && p.alertMM > 0) { hl.push({ y: p.alertMM, label: 'alert +' + p.alertMM + ' mm' }); hl.push({ y: -p.alertMM, label: 'alert −' + p.alertMM + ' mm' }); }
        const mk = an.ok && an.step ? [{ t: an.step.t, label: 'shift ' + fmtSig(an.step.size) + ' ' + u }] : [];
        Charts.lineChart(el, { series: series, unit: (tab === 'x' ? 'horizontal' : 'vertical') + ' displacement (' + u + ')', unitShort: u, height: 320, yZero: true, hlines: hl, markers: mk, digits: u === 'mm' ? 2 : 4,
          onClick: function (i) { const fi = p.frames.indexOf(A.ok[i]); $('#slider').value = fi; inspect(fi); } });
        note.textContent = 'Shaded band: 95% uncertainty of each photo. Dashed: the underlying trend after removing the daily thermal cycle and atmospheric jitter.' + (hl.length ? ' Red lines: alert thresholds (beyond the chart range they are hidden).' : '');
      } else if (tab === 'cam') {
        Charts.lineChart(el, { series: [
          { name: 'Camera shift X (px)', color: '#6c7a89', points: pts('camTx') },
          { name: 'Camera shift Y (px)', color: '#b0bcc7', points: pts('camTy') },
          { name: 'Roll (mrad)', color: COL.reference, points: A.ok.map(function (f) { return { t: f.t, y: f.camRot * 1000 }; }) }
        ], unit: 'camera motion', height: 320, yZero: true });
        const mx = Math.max.apply(null, A.ok.map(function (f) { return Math.hypot(f.camTx, f.camTy); }));
        note.textContent = 'How much the camera itself moved between photos (up to ' + mx.toFixed(1) + ' px). Sway estimates it from the reference edges and removes it, so it does not appear as building movement.';
      } else {
        Charts.lineChart(el, { series: [
          { name: 'Precision 1σ (' + u + ')', color: COL.target, points: pts('sDx') },
          { name: 'Edge-fit RMS (px)', color: '#6c7a89', points: pts('rms') }
        ], unit: 'quality', height: 320, yZero: true });
        note.textContent = 'Lower is better. Spikes usually mean haze, rain, glare or heat shimmer in that photo. Such photos get wider error bars and less weight automatically.';
      }
    }
    drawMain();
    window.addEventListener('resize', function rs() { if (!$('#mainChart')) { window.removeEventListener('resize', rs); return; } drawMain(); });

    // inspector
    const cv = $('#insp'), ictx = cv.getContext('2d');
    const thumbImg = new Image(); thumbImg.src = p.thumb;
    let inspToken = 0;
    async function inspect(i) {
      const f = p.frames[i]; if (!f) return;
      const tok = ++inspToken;
      let srcCanvas = null;
      if (sess && sess.sources) {
        const src = sess.sources.find(function (s) { return s.t === f.t; }) || sess.sources[i];
        try { const g = await loadSource(src); if (tok !== inspToken) return; srcCanvas = grayToCanvas(g); } catch (e) { srcCanvas = null; }
      }
      const iw = p.imageSize.w, ih = p.imageSize.h;
      // crop around the monitored region
      const xs = [], ys = [];
      p.edges.forEach(function (e) { xs.push(e.x1, e.x2); ys.push(e.y1, e.y2); });
      if (p.basePt) { xs.push(p.basePt.x); ys.push(p.basePt.y); }
      let x0 = Math.max(0, Math.min.apply(null, xs) - 40), x1 = Math.min(iw, Math.max.apply(null, xs) + 40);
      let y0 = Math.max(0, Math.min.apply(null, ys) - 40), y1 = Math.min(ih, Math.max.apply(null, ys) + 40);
      const ar = cv.width / cv.height;
      if ((x1 - x0) / (y1 - y0) > ar) { const h = (x1 - x0) / ar, c = (y0 + y1) / 2; y0 = c - h / 2; y1 = c + h / 2; } else { const w = (y1 - y0) * ar, c = (x0 + x1) / 2; x0 = c - w / 2; x1 = c + w / 2; }
      const s = cv.width / (x1 - x0);
      ictx.fillStyle = '#1b232c'; ictx.fillRect(0, 0, cv.width, cv.height);
      if (srcCanvas) ictx.drawImage(srcCanvas, x0, y0, x1 - x0, y1 - y0, 0, 0, cv.width, cv.height);
      else if (thumbImg.complete) { const ts = thumbImg.width / iw; ictx.drawImage(thumbImg, x0 * ts, y0 * ts, (x1 - x0) * ts, (y1 - y0) * ts, 0, 0, cv.width, cv.height); }
      const P = function (x, y) { return [(x - x0) * s, (y - y0) * s]; };
      p.edges.forEach(function (e) {
        const a = P(e.x1, e.y1), b = P(e.x2, e.y2);
        ictx.strokeStyle = e.group === 'target' ? COL.target : COL.reference; ictx.lineWidth = 2.5; ictx.globalAlpha = 0.85;
        ictx.beginPath(); ictx.moveTo(a[0], a[1]); ictx.lineTo(b[0], b[1]); ictx.stroke(); ictx.globalAlpha = 1;
      });
      if (f.ok) {
        const ex = +$('#exag').value, k = p.mmPerPx || 1;
        const c = P(p.model.ctx, p.model.cty);
        const dx = f.Dx / k * ex * s, dy = f.Dy / k * ex * s;
        // uncertainty ellipse (circle approx)
        ictx.fillStyle = 'rgba(255,211,77,.25)';
        ictx.beginPath(); ictx.arc(c[0] + dx, c[1] + dy, Math.max(3, 2 * f.sDx / k * ex * s), 0, 7); ictx.fill();
        ictx.strokeStyle = '#ffd34d'; ictx.fillStyle = '#ffd34d'; ictx.lineWidth = 3;
        ictx.beginPath(); ictx.moveTo(c[0], c[1]); ictx.lineTo(c[0] + dx, c[1] + dy); ictx.stroke();
        const ang = Math.atan2(dy, dx), L = Math.hypot(dx, dy);
        if (L > 6) { ictx.beginPath(); ictx.moveTo(c[0] + dx, c[1] + dy); ictx.lineTo(c[0] + dx - 12 * Math.cos(ang - 0.4), c[1] + dy - 12 * Math.sin(ang - 0.4)); ictx.lineTo(c[0] + dx - 12 * Math.cos(ang + 0.4), c[1] + dy - 12 * Math.sin(ang + 0.4)); ictx.fill(); }
        ictx.beginPath(); ictx.arc(c[0], c[1], 4, 0, 7); ictx.fill();
      }
      $('#inspInfo').innerHTML = f.ok
        ? `<b>${dateStr(f.t)}</b> · ${esc(f.name)}<br>Top moved <b>${fmt(f.Dx, u === 'mm' ? 2 : 4)} ${u}</b> horizontally and <b>${fmt(f.Dy, u === 'mm' ? 2 : 4)} ${u}</b> vertically (± ${fmtSig(2 * f.sDx)}). The camera itself moved ${fmt(f.camTx, 2)}, ${fmt(f.camTy, 2)} px and rolled ${fmt(f.camRot * 1000, 3)} mrad; this was removed.`
        : `<b>${dateStr(f.t)}</b> · ${esc(f.name)} · <span style="color:var(--bad)">rejected: ${esc(f.reason || '')}</span>`;
    }
    $('#slider').oninput = function (e) { inspect(+e.target.value); };
    $('#exag').onchange = function () { inspect(+$('#slider').value); };
    thumbImg.onload = function () { inspect(+$('#slider').value); };
    inspect(+$('#slider').value);
  }

  function exportCsv(p, A) {
    const u = p.unit;
    const rows = [['time_iso', 'photo', 'valid', 'dx_' + u, 'sigma_dx_' + u, 'dy_' + u, 'sigma_dy_' + u, 'tilt_mm_per_m', 'camera_tx_px', 'camera_ty_px', 'camera_roll_mrad', 'camera_scale_ppm', 'edge_inlier_fraction', 'fit_rms_px', 'rotation_urad', 'target_cx_px', 'target_cy_px'].join(',')];
    p.frames.forEach(function (f) {
      const tilt = A.H && f.ok ? (f.Dx / A.H * 1000).toFixed(5) : '';
      rows.push([new Date(f.t).toISOString(), '"' + f.name.replace(/"/g, '""') + '"', f.ok ? 1 : 0,
        f.ok ? f.Dx.toFixed(5) : '', f.ok ? f.sDx.toFixed(5) : '', f.ok ? f.Dy.toFixed(5) : '', f.ok ? f.sDy.toFixed(5) : '', tilt,
        f.ok ? f.camTx.toFixed(4) : '', f.ok ? f.camTy.toFixed(4) : '', f.ok ? (f.camRot * 1000).toFixed(5) : '', f.ok ? (f.camScale * 1e6).toFixed(2) : '',
        f.ok ? f.inl.toFixed(3) : '', f.ok ? f.rms.toFixed(4) : '', f.ok && isFinite(f.om) ? (f.om * 1e6).toFixed(3) : '', p.model.ctx.toFixed(2), p.model.cty.toFixed(2)].join(','));
    });
    downloadText(fileBase(p) + '_sway.csv', rows.join('\n'), 'text/csv');
  }
  function fileBase(p) { return p.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'sway'; }
  function downloadText(name, text, type) {
    const blob = new Blob([text], { type: type || 'text/plain' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  // ---------------------------------------------------- injection test (validation test S)
  function injectionTest(p, sess) {
    const card = $('#injCard'); if (!card) return;
    const k = p.mmPerPx || 1, u = p.unit;
    card.innerHTML = `<div class="card" style="margin-bottom:18px"><div class="row"><h3 style="margin:0">Injection test</h3><span class="spacer"></span><button class="btn btn-sm btn-ghost" id="injClose">Close</button></div>
      <p class="muted small" style="margin:6px 0 12px">Checks Sway's accuracy on <b>your own photos</b> with exactly known truth. Each photo is measured twice: as it is, and with a known sub-pixel shift added to the target area only. The difference between the two must equal the added shift, so any real movement of the building cancels out. Use photos of a scene that is not expected to move (the "still building" test). Nothing leaves your browser.</p>
      <div class="row" style="gap:10px;flex-wrap:wrap"><label class="small">Shift size <select id="injAmp" style="width:auto"><option value="0.25">±0.25 px</option><option value="0.5" selected>±0.5 px</option><option value="1">±1 px</option></select></label>
      <label class="small">Pattern <select id="injMode" style="width:auto"><option value="random" selected>random per photo</option><option value="steps">growing steps</option></select></label>
      <button class="btn btn-primary btn-sm" id="injGo">Run test (${sess.sources.length} photos)</button></div>
      <div class="progress" style="margin-top:12px"><div id="injBar"></div></div><div class="small muted" id="injEta" style="margin-top:4px"></div>
      <div id="injOut" style="margin-top:12px"></div></div>`;
    $('#injClose').onclick = function () { card.innerHTML = ''; };
    $('#injGo').onclick = async function () {
      const go = $('#injGo'); go.disabled = true; go.textContent = 'Running…';
      const t0 = performance.now(), n = sess.sources.length;
      let res;
      try {
        res = await Inject.run({ n: n, load: function (i) { return loadSource(sess.sources[i]); }, edges: p.edges,
          names: sess.sources.map(function (s) { return s.name; }), amp: +$('#injAmp').value, mode: $('#injMode').value, seed: 1,
          onProgress: async function (i) { $('#injBar').style.width = (100 * i / (n - 1)).toFixed(1) + '%'; const el = (performance.now() - t0) / 1000; $('#injEta').textContent = i + ' / ' + (n - 1) + ' · ' + Math.max(0, el / i * (n - 1 - i)).toFixed(0) + ' s left'; await sleep0(); } });
      } catch (e) { $('#injOut').innerHTML = '<p style="color:var(--bad)">' + esc(e.message) + '</p>'; go.disabled = false; go.textContent = 'Run test'; return; }
      $('#injBar').style.width = '100%'; $('#injEta').textContent = 'Finished in ' + ((performance.now() - t0) / 1000).toFixed(0) + ' s';
      go.disabled = false; go.textContent = 'Run again';
      const X = res.stats.x, Y = res.stats.y;
      if (!X) { $('#injOut').innerHTML = '<p style="color:var(--bad)">Too few photos could be measured (' + res.stats.rejected + ' rejected).</p>'; return; }
      const v = function (s, key, d) { return s ? fmt(s[key] * k, d == null ? (u === 'mm' ? 3 : 4) : d) : '—'; };
      const r = function (s, key, d) { return s ? fmt(s[key], d) : '—'; };
      const pass = X.slope > 0.98 && X.slope < 1.02 && X.rmse < 2.5 * X.medSigma;
      const still = X.plainRms < 3 * X.medSigma;
      $('#injOut').innerHTML = `
        <div class="status-banner ${pass ? 'ok' : 'warn'}" style="margin-bottom:10px"><span class="chip ${pass ? 'ok' : 'warn'}"><span class="dot"></span>${pass ? 'Recovered' : 'Check'}</span><div><div class="big">Known shifts recovered with ${fmtSig(X.rmse * k)} ${u} error (slope ${X.slope.toFixed(3)})</div><div class="small">Sway reported ±${fmtSig(X.medSigma * k)} ${u} per photo. ${still ? 'The scene itself looked still in these photos.' : 'The scene moved, or the camera model is incomplete, in the plain photos (RMS ' + fmtSig(X.plainRms * k) + ' ' + u + '); the recovery result is still valid because real motion cancels in the pair.'}</div></div></div>
        ${res.refTouched ? '<p class="small" style="color:var(--warn)">' + res.refTouched + ' reference profile(s) are close enough to the target to see part of the injected shift. Mark reference edges further from the target for a clean test.</p>' : ''}
        <table class="t"><thead><tr><th></th><th>Horizontal</th><th>Vertical</th></tr></thead><tbody>
          <tr><td>Recovery error (RMS)</td><td><b>${v(X, 'rmse')}</b> ${u}</td><td><b>${v(Y, 'rmse')}</b> ${u}</td></tr>
          <tr><td>Bias</td><td>${v(X, 'bias')}</td><td>${v(Y, 'bias')}</td></tr>
          <tr><td>Largest error</td><td>${v(X, 'max')}</td><td>${v(Y, 'max')}</td></tr>
          <tr><td>Slope (ideal 1)</td><td>${r(X, 'slope', 4)} ± ${r(X, 'seSlope', 4)}</td><td>${r(Y, 'slope', 4)} ± ${r(Y, 'seSlope', 4)}</td></tr>
          <tr><td>Reported precision (median 1σ)</td><td>${v(X, 'medSigma')}</td><td>${v(Y, 'medSigma')}</td></tr>
          <tr><td>Error bars honest? rms(z), ideal 1</td>${still ? `<td>${r(X, 'zrms', 2)}</td><td>${r(Y, 'zrms', 2)}</td>` : '<td colspan="2" class="muted">not applicable: the scene was not still</td>'}</tr>
          <tr><td>Photos used</td><td colspan="2">${X.n} of ${res.stats.total}</td></tr>
        </tbody></table>
        <div class="row" style="margin-top:10px;gap:8px"><button class="btn btn-sm" id="injMd">⇩ Report (.md)</button><button class="btn btn-sm" id="injCsv">⇩ Per-photo CSV</button></div>
        <p class="muted small" style="margin-top:8px">"Error bars honest" assumes the building is still; read it only for a still scene. This test checks the algorithm on your camera's real noise and compression. It does not check lens or atmospheric effects; the moved-panel test does.</p>`;
      $('#injMd').onclick = function () { downloadText(fileBase(p) + '_injection.md', Inject.report(res, k, u), 'text/markdown'); };
      $('#injCsv').onclick = function () { downloadText(fileBase(p) + '_injection.csv', Inject.toCsv(res, k), 'text/csv'); };
    };
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ================================================================= METHOD
  function renderMethod() {
    view.innerHTML = `<div class="wrap"><div class="prose">
      <h1>How Sway measures movement</h1>
      <p class="muted" style="font-size:1.1rem">Sway is built on <b>JEND</b> (Joint Edge-Normal Displacement estimation), a new algorithm for measuring structural deformation with an ordinary, non-stationary camera.</p>
      <div class="card" style="margin:22px 0">${methodSvg()}</div>
      <h2>1. Thousands of tiny rulers</h2>
      <p>Each edge you mark is sampled by short intensity profiles that cross it at right angles, one every few pixels. Each profile is averaged along the edge over a narrow strip, which cuts noise without blurring the edge. In every new photo, Sway finds how far each profile's edge has shifted, using sub-pixel registration that ignores brightness and contrast changes. A single profile only sees motion <i>across</i> its edge (the aperture problem). That is why you mark edges in two directions.</p>
      <h2>2. One model for camera and building</h2>
      <p>Cheap cameras move: the mount sags in the sun, the wind shakes the pole, and autofocus changes the zoom. Common practice tracks a point on the building and a point on a reference, then subtracts them. That cancels shifts but not rotation or zoom. Sway fits every profile at once to an exact geometric model:</p>
      <div class="eq">reference profile i:  dᵢ = hᵢ( S_camera )<br>target profile i:     dᵢ = hᵢ( S_camera ∘ R_building )</div>
      <p>S_camera is a 4-parameter similarity (shift, roll, zoom) and R_building is the rigid motion of the building top. Because both are solved together from hundreds of profiles, the camera's motion is separated from the building's, including rotation.</p>
      <h2>3. Knowing the error before you measure</h2>
      <p>From the edge geometry and the image noise alone, Sway computes the <b>Edge Dilution of Precision (EDOP)</b>. Like GPS's DOP, it predicts the precision a camera view will give before any monitoring data exist. After each photo, the propagated uncertainty is inflated for along-edge correlation and checked against the fit residuals.</p>
      <h2>4. Separating heat from harm</h2>
      <p>Buildings sway daily as the sun heats one face. Sway's time-series model separates a <b>long-term trend</b>, a <b>daily thermal cycle</b>, <b>atmospheric jitter</b> and <b>sudden shifts</b>. A sudden shift is reported only when it is statistically significant after correcting for multiple testing.</p>
      <h2>Accuracy (synthetic benchmark with exact ground truth)</h2>
      <div id="benchTbl"><p class="muted small">Loading benchmark results…</p></div>
      <p class="muted small">Full details, ablations and the reproducible benchmark script are in <code>paper/paper.md</code> and <code>bench/run.js</code>.</p>
      <h2>Limits</h2>
      <ul><li>Measures motion in the image plane (across the view). For movement toward the camera, use a second camera at 90°.</li><li>Needs at least one stable reference structure in view.</li><li>Millimetre values assume the scale reference lies on the monitored facade. Tilt needs no scale.</li><li>Heavy heat shimmer adds noise. Sway reports it, and photo bursts reduce it.</li></ul>
    </div></div>`;
    fetch('results/bench.json').then(function (r) { return r.json(); }).then(function (b) {
      const E1 = b.experiments.E1.methods;
      const names = { 'NCC-raw': 'Template tracking, no camera correction', 'NCC-diff': 'Template tracking, target − reference', 'DIC-diff': 'DIC subset (IC-GN), target − reference', 'JEND': '<b>Sway (JEND)</b>' };
      $('#benchTbl').innerHTML = '<table class="t"><thead><tr><th>Method</th><th>RMS error (px)</th><th>95th percentile (px)</th></tr></thead><tbody>' +
        Object.keys(names).map(function (k) { return '<tr><td>' + names[k] + '</td><td>' + E1[k].x.rmse.toFixed(4) + '</td><td>' + E1[k].x.p95.toFixed(4) + '</td></tr>'; }).join('') +
        '</tbody></table><p class="muted small">' + (b.quick ? 'Quick run. ' : '') + 'Hourly photos over several days: camera drift σ = 2.5 px, roll σ = 1.5 mrad, zoom σ = 0.04%, changing light, sensor noise σ = 2.5 grey levels.</p>';
    }).catch(function () { $('#benchTbl').innerHTML = '<p class="muted small">Run <code>node bench/run.js</code> to produce benchmark results (needs the app served over http).</p>'; });
  }
  function methodSvg() {
    return `<svg viewBox="0 0 900 250" width="100%" font-family="sans-serif" font-size="13">
      <rect x="20" y="20" width="250" height="210" rx="10" fill="#f3f6f9"/>
      <rect x="95" y="60" width="100" height="170" fill="#33495e"/>
      <line x1="95" y1="60" x2="195" y2="60" stroke="${COL.target}" stroke-width="3"/>
      ${[105, 120, 135, 150, 165, 180].map(function (x) { return `<line x1="${x}" y1="50" x2="${x}" y2="70" stroke="#ff9d80" stroke-width="2"/>`; }).join('')}
      ${[75, 95, 115, 135].map(function (y) { return `<line x1="85" y1="${y}" x2="105" y2="${y}" stroke="#ff9d80" stroke-width="2"/>`; }).join('')}
      <text x="145" y="42" text-anchor="middle" fill="#5d6b79">profiles across each edge</text>
      <path d="M285 125 h40" stroke="#5d6b79" stroke-width="2" marker-end="url(#ar)"/>
      <defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#5d6b79"/></marker></defs>
      <rect x="340" y="20" width="250" height="210" rx="10" fill="#f3f6f9"/>
      <text x="465" y="46" text-anchor="middle" fill="#5d6b79">sub-pixel normal shift dᵢ</text>
      <path d="M360 170 C 420 170, 430 80, 470 80 S 530 80, 570 80" fill="none" stroke="#9aa9b7" stroke-width="2"/>
      <path d="M375 170 C 435 170, 445 80, 485 80 S 545 80, 575 80" fill="none" stroke="${COL.target}" stroke-width="2.5"/>
      <line x1="450" y1="190" x2="465" y2="190" stroke="#0f2a44" stroke-width="2" marker-end="url(#ar)"/><text x="470" y="205" fill="#0f2a44">dᵢ = 0.013 px</text>
      <path d="M605 125 h40" stroke="#5d6b79" stroke-width="2" marker-end="url(#ar)"/>
      <rect x="660" y="20" width="220" height="210" rx="10" fill="#0f2a44"/>
      <text x="770" y="50" text-anchor="middle" fill="#7fe3d8" font-weight="700">joint fit</text>
      <text x="680" y="85" fill="#fff">camera: shift, roll, zoom</text>
      <text x="680" y="110" fill="#fff">building: Dx, Dy, rotation</text>
      <text x="680" y="140" fill="#c9d7e4" font-size="12">+ covariance &amp; EDOP</text>
      <text x="680" y="175" fill="#c9d7e4" font-size="12">→ trend, thermal cycle,</text>
      <text x="680" y="193" fill="#c9d7e4" font-size="12">  sudden shifts, alerts</text>
    </svg>`;
  }

  // ================================================================= PRICING
  function renderPricing() {
    view.innerHTML = `<div class="wrap">
      <div style="text-align:center;max-width:720px;margin:0 auto 34px"><h1>Simple pricing per monitored site</h1><p class="muted">A site is one camera view. Use any camera you already own; Sway does the rest.</p></div>
      <div class="grid g3">
        <div class="card plan"><h3>Starter</h3><div class="price">$0</div><p class="muted small">Try it on one building</p>
          <ul><li>1 site</li><li>Up to 200 photos per site</li><li>Displacement, tilt &amp; trend</li><li>CSV export</li><li>Runs fully in your browser</li></ul>
          <a class="btn" href="#/new">Start free</a></div>
        <div class="card plan featured"><span class="ribbon">Most popular</span><h3>Professional</h3><div class="price">$49<small> /site/month</small></div><p class="muted small">For engineers and property managers</p>
          <ul><li>Unlimited photos</li><li>Automatic upload from IP cameras, Raspberry Pi or phones</li><li>Email &amp; SMS alerts on thresholds and sudden shifts</li><li>Branded PDF reports for clients</li><li>Thermal correction with weather data</li><li>Priority support</li></ul>
          <a class="btn btn-teal" href="#/new">Start 30-day trial</a></div>
        <div class="card plan"><h3>Enterprise</h3><div class="price">Custom</div><p class="muted small">Portfolios, infrastructure, insurers</p>
          <ul><li>Portfolio dashboard across sites</li><li>Two-camera 3D monitoring</li><li>API &amp; webhooks</li><li>On-premise deployment</li><li>Installation &amp; calibration service</li><li>SLA and audit trail</li></ul>
          <a class="btn" href="#/new">Talk to us</a></div>
      </div>
      <div class="grid g3" style="margin-top:34px">
        <div><h3>Who uses it</h3><p class="muted small">Structural engineers checking buildings next to excavations, tunnelling or demolition; owners of older or historic buildings; insurers that need evidence before and after a claim; contractors who must prove they caused no damage.</p></div>
        <div><h3>Why it's affordable</h3><p class="muted small">A total station or GNSS monitoring setup can cost thousands per month. Sway uses a camera you already have and measures without touching the structure.</p></div>
        <div><h3>Is it accurate?</h3><p class="muted small">In controlled benchmarks Sway reaches about 1/100 of a pixel. With a 4K camera framing a 60 m building, that is around a millimetre. Every result carries its own error bar.</p></div>
      </div>
      <p class="muted small" style="text-align:center;margin-top:30px">Billing isn't connected in this build. All plans currently run as the free local version.</p>
    </div>`;
  }

  route();
})();
