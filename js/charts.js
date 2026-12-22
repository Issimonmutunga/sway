/* Minimal dependency-free SVG time-series chart with uncertainty bands. */
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function niceStep(span, target) {
    const raw = span / Math.max(target, 1), p = Math.pow(10, Math.floor(Math.log10(raw)));
    const m = raw / p;
    return (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p;
  }
  function fmtTime(t, spanMs) {
    const d = new Date(t);
    if (spanMs > 3 * 86400000) return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    if (spanMs > 86400000) return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit' });
    return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  function fmtNum(v, step) {
    const dec = Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)));
    return v.toFixed(dec);
  }

  /**
   * opts: { series: [{name, color, points:[{t,y,s?}], band:true, dashed, width, dots}],
   *         unit, height, markers:[{t,label,color}], hlines:[{y,label,color}], yZero:true }
   */
  function lineChart(container, opts) {
    container.innerHTML = '';
    const named = opts.series.filter(function (s) { return s.name; });
    if (named.length) {
      const lgd = document.createElement('div'); lgd.className = 'chart-legend-html';
      lgd.innerHTML = named.map(function (s) {
        const bg = s.dashed ? 'background:repeating-linear-gradient(90deg,' + s.color + ' 0 4px,transparent 4px 6px)' : 'background:' + s.color;
        return '<span><i style="' + bg + '"></i>' + String(s.name).replace(/[&<>]/g, '') + '</span>';
      }).join('');
      container.appendChild(lgd);
    }
    const W = Math.max(240, container.clientWidth || 640), H = opts.height || 260;
    const narrow = W < 480;
    const m = { l: narrow ? 44 : 58, r: narrow ? 8 : 16, t: 14, b: 30 };
    const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, class: 'chart-svg' }, container);
    const all = [];
    opts.series.forEach(function (s) {
      s.points.forEach(function (p) {
        if (!isFinite(p.y)) return;
        all.push({ t: p.t, y: p.y });
        if (s.band && isFinite(p.s)) { all.push({ t: p.t, y: p.y + 2 * p.s }); all.push({ t: p.t, y: p.y - 2 * p.s }); }
      });
    });
    (opts.hlines || []).forEach(function (h) { if (opts.includeHlines) all.push({ t: all.length ? all[0].t : 0, y: h.y }); });
    if (!all.length) { el('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle', class: 'chart-empty' }, svg).textContent = 'No data yet'; return; }
    let t0 = Infinity, t1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    all.forEach(function (p) { t0 = Math.min(t0, p.t); t1 = Math.max(t1, p.t); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); });
    if (opts.yZero) { y0 = Math.min(y0, 0); y1 = Math.max(y1, 0); }
    if (t1 === t0) { t1 = t0 + 3600000; }
    if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
    const pad = (y1 - y0) * 0.08; y0 -= pad; y1 += pad;
    const X = function (t) { return m.l + (t - t0) / (t1 - t0) * (W - m.l - m.r); };
    const Y = function (y) { return m.t + (1 - (y - y0) / (y1 - y0)) * (H - m.t - m.b); };
    // grid
    const ys = niceStep(y1 - y0, 5);
    const g = el('g', { class: 'chart-grid' }, svg);
    for (let v = Math.ceil(y0 / ys) * ys; v <= y1; v += ys) {
      el('line', { x1: m.l, x2: W - m.r, y1: Y(v), y2: Y(v), class: Math.abs(v) < ys / 1e6 ? 'zero' : '' }, g);
      el('text', { x: m.l - 6, y: Y(v) + 4, 'text-anchor': 'end' }, g).textContent = fmtNum(v, ys);
    }
    const span = t1 - t0, nT = Math.max(2, Math.floor((W - m.l - m.r) / (narrow ? 96 : 110)));
    for (let i = 0; i <= nT; i++) {
      const t = t0 + span * i / nT;
      el('text', { x: X(t), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === nT ? 'end' : 'middle' }, g).textContent = fmtTime(t, span);
    }
    if (opts.unit) el('text', { x: 12, y: m.t + (H - m.t - m.b) / 2, transform: 'rotate(-90 12 ' + (m.t + (H - m.t - m.b) / 2) + ')', 'text-anchor': 'middle', class: 'chart-unit' }, g).textContent = opts.unit;
    (opts.hlines || []).forEach(function (h) {
      if (h.y < y0 || h.y > y1) return;
      el('line', { x1: m.l, x2: W - m.r, y1: Y(h.y), y2: Y(h.y), stroke: h.color || '#c0392b', 'stroke-dasharray': '5 4', 'stroke-width': 1.2 }, svg);
      el('text', { x: W - m.r - 4, y: Y(h.y) - 4, 'text-anchor': 'end', fill: h.color || '#c0392b', class: 'chart-label' }, svg).textContent = h.label;
    });
    (opts.markers || []).forEach(function (mk) {
      el('line', { x1: X(mk.t), x2: X(mk.t), y1: m.t, y2: H - m.b, stroke: mk.color || '#8e44ad', 'stroke-dasharray': '3 3', 'stroke-width': 1.4 }, svg);
      const right = X(mk.t) + 4 + String(mk.label).length * 6.2 > W - m.r;
      el('text', { x: right ? X(mk.t) - 4 : X(mk.t) + 4, y: m.t + 12, 'text-anchor': right ? 'end' : 'start', fill: mk.color || '#8e44ad', class: 'chart-label' }, svg).textContent = mk.label;
    });
    opts.series.forEach(function (s) {
      const pts = s.points.filter(function (p) { return isFinite(p.y); });
      if (!pts.length) return;
      if (s.band) {
        const up = pts.map(function (p) { return X(p.t) + ',' + Y(p.y + 2 * (p.s || 0)); });
        const dn = pts.slice().reverse().map(function (p) { return X(p.t) + ',' + Y(p.y - 2 * (p.s || 0)); });
        el('polygon', { points: up.concat(dn).join(' '), fill: s.color, opacity: 0.16 }, svg);
      }
      const d = pts.map(function (p, i) { return (i ? 'L' : 'M') + X(p.t).toFixed(1) + ',' + Y(p.y).toFixed(1); }).join('');
      el('path', { d: d, fill: 'none', stroke: s.color, 'stroke-width': s.width || 1.8, 'stroke-dasharray': s.dashed ? '6 4' : 'none', 'stroke-linejoin': 'round' }, svg);
      if (s.dots) pts.forEach(function (p) { el('circle', { cx: X(p.t), cy: Y(p.y), r: 2.2, fill: s.color }, svg); });
    });
    // legend
    // hover
    const cross = el('line', { y1: m.t, y2: H - m.b, class: 'chart-cross', visibility: 'hidden' }, svg);
    const tip = document.createElement('div'); tip.className = 'chart-tip'; container.appendChild(tip);
    const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }, svg);
    const main = opts.series[0].points.filter(function (p) { return isFinite(p.y); });
    function onHover(ev) {
      const r = svg.getBoundingClientRect(), x = ev.clientX - r.left;
      const t = t0 + (x - m.l) / (W - m.l - m.r) * (t1 - t0);
      let best = null, bd = Infinity;
      main.forEach(function (p, i) { const d = Math.abs(p.t - t); if (d < bd) { bd = d; best = i; } });
      if (best == null) return;
      const p = main[best];
      cross.setAttribute('x1', X(p.t)); cross.setAttribute('x2', X(p.t)); cross.setAttribute('visibility', 'visible');
      let html = '<b>' + new Date(p.t).toLocaleString() + '</b>';
      opts.series.forEach(function (s) {
        const q = s.points.find(function (z) { return z.t === p.t; });
        if (q && isFinite(q.y)) html += '<br><span style="color:' + s.color + '">●</span> ' + (s.name || '') + ': ' + q.y.toFixed(opts.digits || 3) + (isFinite(q.s) && s.band ? ' ± ' + (2 * q.s).toFixed(opts.digits || 3) : '') + ' ' + (opts.unitShort || '');
      });
      tip.innerHTML = html; tip.style.display = 'block';
      const tw = tip.offsetWidth || 190;
      const left = X(p.t) + 12 + tw > W ? Math.max(0, X(p.t) - 12 - tw) : X(p.t) + 12;
      tip.style.left = left + 'px'; tip.style.top = (svg.offsetTop + m.t + 8) + 'px';
      if (opts.onHover) opts.onHover(best);
    }
    hit.addEventListener('pointermove', onHover);
    hit.addEventListener('pointerdown', onHover);
    hit.addEventListener('pointerleave', function (ev) { if (ev.pointerType === 'mouse') { cross.setAttribute('visibility', 'hidden'); tip.style.display = 'none'; } });
    if (opts.onClick) hit.addEventListener('click', function (ev) {
      const r = svg.getBoundingClientRect(), x = ev.clientX - r.left;
      const t = t0 + (x - m.l) / (W - m.l - m.r) * (t1 - t0);
      let best = 0, bd = Infinity; main.forEach(function (p, i) { const d = Math.abs(p.t - t); if (d < bd) { bd = d; best = i; } });
      opts.onClick(best);
    });
  }
  root.SwayCharts = { lineChart: lineChart };
})(window);
