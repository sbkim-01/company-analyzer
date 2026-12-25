import { DASH, isNum } from './format.js';

// 막대·선 그래프. 모든 그래프는 범례, 마우스·키보드 툴팁, 같은 숫자의 표를 함께 가진다.
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
export const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null));
  return e;
};

export function niceTicks(min, max, count = 4) {
  if (min === max) { max = min + 1; }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw - 1e-12);
  const lo = Math.floor(min / step + 1e-9) * step;
  const out = [];
  for (let i = 0; lo + i * step < max + step * 0.999; i++) out.push(+(lo + i * step).toPrecision(12));
  return out;
}

function tooltip() {
  let tip = document.getElementById('tip');
  if (!tip) { tip = h('div', { id: 'tip', role: 'status', hidden: true }); document.body.append(tip); }
  return tip;
}
export function showTip(x, y, title, rows) {
  const tip = tooltip();
  tip.replaceChildren(h('b', {}, title), ...rows.map((r) => h('div', {},
    r.color ? h('i', { style: `background:${r.color}` }) : null, h('strong', {}, r.value), h('span', {}, r.name))));
  tip.hidden = false;
  const w = tip.offsetWidth, ht = tip.offsetHeight;
  tip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - w - 8))}px`;
  tip.style.top = `${y - ht - 12 < 8 ? y + 18 : y - ht - 12}px`;
}
export const hideTip = () => { tooltip().hidden = true; };

/** 위(또는 아래) 끝만 둥근 막대 */
function barPath(x, w, y0, y1) {
  const r = Math.min(4, w / 2, Math.abs(y1 - y0)), up = y1 < y0, s = up ? 1 : -1;
  return `M${x},${y0}V${y1 + s * r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + s * r}V${y0}Z`;
}

/**
 * spec: { title, note, kind:'bar'|'line', cats, series:[{name,color,values,muted}], fmt, axis, refs:[{v,label}], height, labels:'last'|'all'|'none', tick }
 * tick(항목, 순서)을 주면 점이 많은 시계열로 보고 점을 찍지 않으며, 글자를 돌려준 자리에만 일정한 간격으로 가로축 이름을 쓴다.
 */
export function chart(spec) {
  const svg = svgEl('svg', { role: 'group', 'aria-label': `${spec.title}. 화살표 키로 항목을 옮길 수 있고, 아래 표에 같은 숫자가 있습니다.`, tabindex: 0 });
  const legend = spec.series.length > 1
    ? h('ul', { class: 'legend' }, spec.series.map((s) => h('li', {}, h('i', { class: spec.kind, style: `background:${s.color}` }), s.name))) : null;
  const table = h('div', { class: 'scroll' }, h('table', { class: 'num' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), spec.cats.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', {},
      spec.series.map((s) => h('tr', {}, h('th', { scope: 'row' }, s.name), s.values.map((v) => h('td', {}, isNum(v) ? spec.fmt(v) : DASH)))),
      (spec.refs || []).map((r) => h('tr', {}, h('th', { scope: 'row' }, r.label), spec.cats.map(() => h('td', {}, spec.fmt(r.v))))))));
  const fig = h('figure', { class: 'chart' },
    h('figcaption', {}, h('h3', {}, spec.title), spec.note ? h('p', {}, spec.note) : null),
    legend, svg, h('details', {}, h('summary', {}, '표로 보기'), table));

  let active = -1, geom = null;
  function draw() {
    const W = Math.round(svg.clientWidth || 600), H = spec.height || 240;
    if (!W) return;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = `${H}px`;
    svg.replaceChildren();
    const vals = spec.series.flatMap((s) => s.values).concat((spec.refs || []).map((r) => r.v)).filter(isNum);
    if (!vals.length) { svg.append(svgEl('text', { x: W / 2, y: H / 2, 'text-anchor': 'middle' }, '계산할 자료가 없습니다')); return; }
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.08;
    const base0 = spec.kind === 'bar' || spec.zero;
    const ticks = niceTicks(base0 ? Math.min(0, lo) : lo - pad, base0 ? Math.max(0, hi) : hi + pad);
    const axis = spec.axis || spec.fmt;
    const ml = Math.max(...ticks.map((t) => axis(t).length)) * 7.2 + 10, mr = 14, mt = 22, mb = 26;
    const y = (v) => mt + (H - mt - mb) * (1 - (v - ticks[0]) / (ticks.at(-1) - ticks[0]));
    const slot = (W - ml - mr) / spec.cats.length, cx = (i) => ml + slot * (i + 0.5);
    for (const t of ticks) {
      svg.append(svgEl('line', { x1: ml, x2: W - mr, y1: y(t), y2: y(t), class: t === 0 ? 'zero' : 'grid' }));
      svg.append(svgEl('text', { x: ml - 8, y: y(t) + 4, 'text-anchor': 'end' }, axis(t)));
    }
    const tight = Math.max(...spec.cats.map((c) => c.length)) * 9.5 > slot, short = (c) => (tight ? (c.startsWith('최근') ? '최근' : c.replace('분기', '')) : c);
    const names = spec.cats.map((c, i) => [i, spec.tick ? spec.tick(c, i) : short(c)]).filter(([, t]) => t), every = spec.tick ? Math.ceil((34 * names.length) / (W - ml - mr)) : 1;
    names.filter((_, k) => k % every === 0).forEach(([i, t]) => svg.append(svgEl('text', { x: cx(i), y: H - 6, 'text-anchor': 'middle' }, t)));
    const cross = svgEl('line', { y1: mt, y2: H - mb, class: 'cross', visibility: 'hidden' });
    const marks = [];
    const refs = (spec.refs || []).filter((r) => isNum(r.v)).map((r) => [
      svgEl('line', { x1: ml, x2: W - mr, y1: y(r.v), y2: y(r.v), class: 'ref' }),
      svgEl('text', { x: ml + 4, y: y(r.v) - (spec.labels === 'all' ? 20 : 7), class: 'halo ref-label' }, `${r.label} ${spec.fmt(r.v)}`)]);

    if (spec.kind === 'bar') {
      const n = spec.series.length, bw = Math.min(24, (slot * 0.76 - 2 * (n - 1)) / n), total = bw * n + 2 * (n - 1), capText = [];
      spec.series.forEach((s, k) => s.values.forEach((v, i) => {
        if (!isNum(v)) return;
        const x = cx(i) - total / 2 + k * (bw + 2);
        const p = svgEl('path', { d: barPath(x, bw, y(0), y(v)), style: `fill:${s.color}`, 'data-i': i, class: 'mark' });
        svg.append(p); marks.push(p);
        const show = spec.labels === 'all' || (spec.labels !== 'none' && n === 1 && i === s.values.length - 1);
        if (show) capText.push(svgEl('text', { x: x + bw / 2, y: v >= 0 ? y(v) - 6 : y(v) + 14 > H - mb - 4 ? y(0) - 6 : y(v) + 14, 'text-anchor': 'middle', class: 'val halo' }, spec.fmt(v)));
      }));
      svg.append(...refs.flat(), ...capText); // 값이 기준선보다 위에 오게 한다
    } else {
      refs.forEach(([l]) => svg.append(l));
      svg.append(cross);
      const ends = [];
      spec.series.forEach((s) => {
        let d = '', pen = false;
        s.values.forEach((v, i) => { if (!isNum(v)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${cx(i)},${y(v)}`; pen = true; });
        svg.append(svgEl('path', { d, class: 'line', style: `stroke:${s.color}` }));
        if (!spec.tick) s.values.forEach((v, i) => { if (isNum(v)) svg.append(svgEl('circle', { cx: cx(i), cy: y(v), r: 4, class: 'dot', style: `fill:${s.color}`, 'data-i': i })); });
        const last = s.values.findLastIndex(isNum);
        if (last >= 0) ends.push({ x: cx(last), y: y(s.values[last]), t: spec.fmt(s.values[last]) });
      });
      // 끝값 라벨은 서로 충분히 떨어져 있을 때만 붙인다
      const clear = ends.every((a, i) => ends.every((b, j) => i === j || Math.abs(a.y - b.y) > 22));
      if (clear && spec.labels !== 'none') ends.forEach((e) => svg.append(svgEl('text', { x: spec.tick ? W - 2 : e.x, y: spec.tick && ends.some((o) => o.y < e.y) ? e.y + 20 : e.y - 10, 'text-anchor': spec.tick ? 'end' : 'middle', class: 'val halo' }, e.t)));
      refs.forEach(([, t]) => svg.append(t));
    }
    geom = { W, ml, slot, cx, cross, marks, H };
  }
  function activate(i, px, py) {
    if (!geom) return;
    active = Math.max(0, Math.min(spec.cats.length - 1, i));
    geom.cross.setAttribute('x1', geom.cx(active)); geom.cross.setAttribute('x2', geom.cx(active));
    geom.cross.setAttribute('visibility', 'visible');
    geom.marks.forEach((m) => m.classList.toggle('dim', +m.dataset.i !== active));
    const r = svg.getBoundingClientRect();
    showTip(px ?? r.left + geom.cx(active), py ?? r.top + 40, spec.cats[active],
      spec.series.map((s) => ({ color: s.color, name: s.name, value: isNum(s.values[active]) ? spec.fmt(s.values[active]) : DASH }))
        .concat((spec.refs || []).map((x) => ({ name: x.label, value: spec.fmt(x.v) }))));
  }
  function clear() { active = -1; hideTip(); if (!geom) return; geom.cross.setAttribute('visibility', 'hidden'); geom.marks.forEach((m) => m.classList.remove('dim')); }
  svg.addEventListener('pointermove', (e) => geom && activate(Math.floor((e.clientX - svg.getBoundingClientRect().left - geom.ml) / geom.slot), e.clientX, e.clientY));
  svg.addEventListener('pointerleave', clear);
  svg.addEventListener('blur', clear);
  svg.addEventListener('focus', () => { if (svg.matches(':focus-visible')) activate(spec.cats.length - 1); });
  svg.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); activate((active < 0 ? spec.cats.length : active) + d); }
    if (e.key === 'Escape') clear();
  });
  new ResizeObserver(draw).observe(svg);
  return fig;
}
