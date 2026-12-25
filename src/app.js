import { isNum, num, pct, times, won, jo, pp, signedPct, josa, DASH } from './format.js';
import { h, chart, showTip, hideTip } from './charts.js';
import { breakEven, div } from './calc.js';
import { buildModel, scenario, SCENARIOS, YEARS, costOfCapital, valueWith, impliedMargin, rimWith, anchors, betaRange, quarterGaps, savedMarket, ADJUST, leftOut, impliedEqualPref } from './model.js';
import { editsFrom, applyEdits, putEdit, cleanEdits } from './saved.js';

const $ = (s) => document.querySelector(s);
const S1 = 'var(--s1)', S2 = 'var(--s2)', S3 = 'var(--s3)';
const clone = (o) => JSON.parse(JSON.stringify(o));

// 기본으로 담긴 회사. 빌드할 때 BUILTIN에 data/*.json이 들어간다.
const DEFAULT_COMPANY = BUILTIN[0], builtin = (name) => BUILTIN.find((c) => c.name === name);

// ---------- 저장 ----------
// v2부터 기본 회사는 고친 칸(edits)만 담고, companies에는 사용자가 만든 회사만 통째로 담는다. v1 저장본은 읽어 옮기고 지우지 않는다.
const KEY = 'company-analyzer:v2', OLD_KEY = 'company-analyzer:v1';
let store = { current: DEFAULT_COMPANY.name, companies: {}, edits: {}, assumptions: {}, notices: {} };
/** 통째로 담긴 회사 자료를 저장소에 넣는다. 기본 회사면 고친 칸만 남기고, 연도 구성이 달라 짝지을 수 없으면 통째로 둔다. */
function keep(raw) {
  const o = validate(raw), base = builtin(o.name), keys = cellKeys();
  delete store.companies[o.name]; delete store.edits[o.name]; delete store.notices[o.name];
  const r = !base ? null : raw.edits ? { edits: cleanEdits(raw.edits, keys), replaced: 0 } : editsFrom(raw, base, keys, LEGACY[o.name]);
  if (!r) { store.companies[o.name] = o; return o.name; }
  if (Object.keys(r.edits).length) store.edits[o.name] = r.edits;
  if (r.replaced) store.notices[o.name] = { replaced: r.replaced, kept: Object.keys(r.edits).length };
  const rates = Object.entries(o.assumptions).filter(([k, v]) => isNum(raw.assumptions[k]) && v !== base.assumptions[k]);
  if (rates.length) store.assumptions[o.name] = Object.fromEntries(rates);
  return o.name;
}
/** 저장된 자료도 믿지 않고 하나씩 확인한다. 깨진 회사만 버리고 나머지는 살린다. */
function loadStore() {
  try {
    const now = localStorage.getItem(KEY), s = JSON.parse(now ?? localStorage.getItem(OLD_KEY)) || {};
    for (const c of Object.values(s.companies || {})) { try { keep(c); } catch { /* 깨진 자료 */ } }
    for (const [n, e] of Object.entries(s.edits || {})) { const ok = cleanEdits(e, cellKeys()); if (builtin(n) && Object.keys(ok).length) store.edits[n] = ok; }
    for (const [n, x] of Object.entries(s.notices || {})) if (isNum(x?.replaced) && isNum(x?.kept)) store.notices[n] = { replaced: x.replaced, kept: x.kept };
    for (const [n, a] of Object.entries(s.assumptions || {})) store.assumptions[n] = { ...store.assumptions[n], ...Object.fromEntries(Object.keys(DEFAULT_COMPANY.assumptions).filter((k) => isNum(a?.[k])).map((k) => [k, a[k]])) };
    if (typeof s.current === 'string') store.current = s.current;
    if (now == null && localStorage.getItem(OLD_KEY) != null) save();
  } catch { /* 저장소를 못 쓰면 기본 자료로 연다 */ }
}
let saveFailed = false;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); saveFailed = false; } catch { saveFailed = true; } };
const known = (name) => store.companies[name] || (store.edits[name] && builtin(name) ? applyEdits(builtin(name), store.edits[name]).company : builtin(name));
const names = () => [...new Set([...BUILTIN.map((c) => c.name), ...Object.keys(store.companies)])];
/** 회사 자료에 사용자가 바꾼 할인율 가정을 덧씌운 것 */
const company = (name = store.current) => { const c = known(name) || DEFAULT_COMPANY; return { ...c, assumptions: { ...c.assumptions, ...store.assumptions[name] } }; };
/** 칸 하나를 고쳐 저장한다. at은 'periods.2025', 'latest', 'market' 같은 줄의 위치다. */
function put(at, k, v) {
  const n = store.current, own = store.companies[n];
  if (!own) { store.edits[n] = putEdit(store.edits[n], builtin(n), `${at}.${k}`, v); if (!Object.keys(store.edits[n]).length) delete store.edits[n]; return; }
  (at === 'market' ? own.market : at === 'latest' ? own.latest : own.periods.find((p) => `periods.${p.label}` === at))[k] = v;
  if (at === 'market' && k === 'price') delete own.market.priceDate;
}

const RATE_KEYS = ['rf', 'beta', 'mrp', 'kd', 'tax', 'g'];
let model, inputs, scen, fixedShare = 0.5;
function resetValuation(key = 'mid') { scen = key; inputs = { ...company().assumptions, ...scenario(model, key) }; }

// ---------- 공통 조각 ----------
const section = (id, title, lead, ...kids) => h('section', { class: 'band', id, 'aria-labelledby': `${id}-h` }, h('div', { class: 'head' }, h('h2', { id: `${id}-h` }, title), lead ? h('p', {}, lead) : null), ...kids);
const facts = (rows, cls = '') => h('dl', { class: `facts ${cls}` }, rows.map(([t, v, s]) => h('div', {}, h('dt', {}, t), h('dd', {}, v, s ? h('small', {}, s) : null))));
const labels = () => model.periods.map((p) => (p.isLatest ? '최근4분기' : p.label));
const series = (name, color, f) => ({ name, color, values: model.periods.map((p) => f(p) ?? null) });
const tidy = (v) => { const x = +v.toFixed(2); return num(x, Number.isInteger(x) ? 0 : Number.isInteger(+(x * 10).toFixed(6)) ? 1 : 2); };
const joAxis = (v) => (v === 0 ? '0' : Math.abs(v) >= 1e6 ? `${tidy(v / 1e6)}조` : `${tidy(v / 100)}억`);
const pctAxis = (v) => `${tidy(v * 100)}%`;
const yr = (label) => (/^\d{4}$/.test(label) ? `${label}년` : label);
function table(head, rows, cls = 'num') {
  return h('div', { class: 'scroll' }, h('table', { class: cls }, h('thead', {}, h('tr', {}, head.map((t, i) => h('th', { scope: 'col', class: i === head.length - 1 && cls === 'num' ? 'now' : null }, t)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', {}, c))))))));
}
/** n: 보여 줄 최근 기간 수. 반쪽 폭에서는 다섯 기간만 싣는다. */
const ratioTable = (rows, n = 99) => table(['', ...labels().slice(-n)], rows.map(([name, k, f]) => [name, ...model.periods.slice(-n).map((p) => f(p.r[k]))]));

// ---------- 머리 ----------
function renderTop() {
  const c = company(), m = model, s = { ...c.assumptions, ...scenario(m, 'mid') }, im = impliedMargin(m, s), now = m.last.r.operatingMargin, a = anchors(m);
  const alt = (c.presets?.mrp || []).find((p) => p.value !== c.assumptions.mrp), imAlt = alt ? impliedMargin(m, { ...s, mrp: alt.value }) : null, imDown = impliedMargin(m, { ...c.assumptions, ...scenario(m, 'down') });
  const gap = isNum(im) && isNum(now) ? im - now : null;
  const head = gap == null ? `${c.name} 기업 분석`
    : Math.abs(gap) < 0.01 ? `지금 주가는 영업이익률 ${pct(now, 0)}\u2060가 그대로 이어진다고 보는 가격입니다`
      : `지금 주가는 영업이익률이 ${pct(now, 0)}\u2060에서 ${pct(im, 0)}\u2060까지 ${gap < 0 ? '내려간다' : '올라간다'}고 보는 가격입니다`;
  const price = m.c.market.price;
  $('#top').replaceChildren(
    h('div', { class: 'tools' }, h('b', {}, `${c.name}${c.ticker ? ` ${c.ticker}` : ''}`),
      h('span', { class: 'small' }, `${m.last.label} 기준${c.market.priceDate ? `, 주가 ${c.market.priceDate} 종가` : isNum(c.market.price) ? ', 직접 입력한 주가' : ''}${c.auto ? ', DART 자동 수집' : ''}${store.edits[c.name] ? `, 직접 고친 칸 ${Object.keys(store.edits[c.name]).length}개 반영` : ''}`),
      names().length > 1 ? h('select', { id: 'pick', 'aria-label': '회사 고르기', onchange: (e) => { store.current = e.target.value; save(); start(); } }, names().map((n) => h('option', { value: n, selected: n === store.current }, n))) : null,
      h('button', { type: 'button', onclick: () => { const d = $('#edit details'); d.open = true; $('#edit').scrollIntoView(); } }, '숫자 고치기·다른 회사')),
    ...(store.notices[c.name] ? [h('p', { class: 'small note', role: 'status', id: 'moved' }, `이 브라우저에 저장돼 있던 ${c.name} 자료에서 잘못 읽었던 공시 숫자 ${store.notices[c.name].replaced}칸을 바로잡았습니다. ${store.notices[c.name].kept ? `직접 고친 ${store.notices[c.name].kept}칸은 그대로 뒀습니다.` : ''} `, h('button', { type: 'button', onclick: () => { delete store.notices[c.name]; save(); $('#moved').remove(); } }, '확인'))] : []),
    h('div', { class: 'hero' },
      h('div', { class: 'say' }, h('h1', {}, head),
        gap == null ? h('p', {}, '주가와 재무 숫자를 모두 넣으면 주가에 담긴 이익률을 거꾸로 계산해 보여 줍니다.')
          : h('p', {}, `${m.last.label} 평균에서 출발해 ${YEARS}년 뒤 이익률을 거꾸로 풀었습니다. 매출은 지금 수준에 머문다고 봤습니다. 과거 ${a.n}년 평균은 ${pct(a.margin[0])}입니다.`,
            isNum(imDown) && a.yearRevenue < a.baseRevenue ? ` 매출까지 ${yr(m.annual.at(-1).label)} 수준으로 줄면 답은 ${pct(imDown, 0)}가 됩니다.` : '',
            isNum(imAlt) && Math.abs(imAlt - im) >= 0.015 ? ` 시장위험프리미엄을 ${pct(alt.value, 2)}로 바꾸면 답이 ${pct(imAlt, 0)}로 달라질 만큼 가정에 민감합니다.` : ''),
        gap != null && shareNote(m, s) ? h('p', { class: 'small', style: 'margin-bottom:16px' }, shareNote(m, s)) : null,
        facts([['주가', won(price), isNum(c.market.high52) ? `52주 ${num(c.market.low52)}~${num(c.market.high52)}원` : null], ['시가총액', jo(m.mult.marketCap, 0), m.mult.prefMissing ? '자기주식 제외, 우선주는 가격이 없어 빠짐' : c.market.pref > 0 ? '자기주식 제외, 우선주 포함' : '자기주식 제외'],
          ['PER', times(m.mult.per, 1), `주당순이익 ${won(m.eps)}`], ['영업이익', jo(m.last.y.operatingProfit, 0), m.last.label]])),
      chart({ title: '영업이익률과 주가에 담긴 이익률', kind: 'bar', cats: labels(), labels: 'all', height: 470, fmt: (v) => pct(v), axis: pctAxis,
        series: [series('영업이익률', S1, (p) => p.r.operatingMargin)], refs: isNum(im) ? [{ v: im, label: '주가에 담긴 이익률' }] : [] })));
}

/** 주당 가치를 나눈 주식 수의 가정: 우선주를 어떻게 쳤는지와, 임직원에게 줄 주식을 넣었는지. long이면 주주 몫과 시가총액의 차이까지 적는다. */
function shareNote(m, s, long) {
  const k = m.c.market, a = impliedMargin(m, s), b = impliedEqualPref(m, s), out = [], staff = m.extra > 0 ? `임직원에게 줄 주식 ${m.extra >= 1e8 ? `${num(m.extra / 1e8, 1)}억` : `${num(m.extra / 1e4, 0)}만`} 주도 주식 수에 넣었습니다.` : '';
  if (m.prefBasis === 'market') out.push(`보통주와 우선주를 각각 시장 가격대로 쳤습니다(우선주 한 주는 보통주의 ${pct(k.prefPrice / k.price, 0)}).`);
  if (m.prefBasis === 'equal') out.push(`${isNum(k.price) ? '우선주 가격이' : '주가가'} 없어 우선주 한 주를 보통주와 같은 값으로 봤습니다. 우선주는 전체 주식의 ${k.pref / m.shares < 0.001 ? '0.1%도 안 됩니다' : `${pct(k.pref / m.shares)}이고, 실제로 더 싸게 거래된다면 답이 달라집니다`}.`);
  if (staff) out.push(staff);
  if (long && staff && k.price > 0) out.push(`그래서 주가에 담긴 이익률을 풀 때 주주 몫은 시가총액보다 그 주식의 값인 ${jo((m.extra * k.price) / 1e6)}만큼 큽니다.`);
  if (isNum(a) && isNum(b)) out.push(`이 기준의 답은 ${pct(a, 2)}이고, 우선주도 보통주와 값이 같다고 보면 ${pct(b, 2)}입니다.`);
  return out.join(' ');
}

// ---------- 분석 섹션 ----------
function secResults() {
  const c = company(), l = m0().last.y, prev = model.annual.at(model.last.isLatest ? -1 : -2);
  const dOp = prev ? div(l.operatingProfit, prev.y.operatingProfit) : null;
  const seg = c.segments, kids = [];
  const lead = prev && prev.y.operatingProfit > 0 && dOp > 0 ? `${yr(model.last.label)} 매출은 ${jo(l.revenue, 0)}, 영업이익은 ${jo(l.operatingProfit, 0)}입니다. 영업이익이 ${yr(prev.label)}의 ${num(dOp, 1)}배입니다.` : `${yr(model.last.label)} 매출은 ${jo(l.revenue, 0)}, 영업이익은 ${jo(l.operatingProfit, 0)}입니다.`;
  kids.push(chart({ title: '매출과 영업이익', kind: 'bar', cats: labels(), fmt: (v) => jo(v), axis: joAxis, series: [series('매출', S2, (p) => p.y.revenue), series('영업이익', S1, (p) => p.y.operatingProfit)] }));
  if (c.quarters?.length) kids.push(chart({ title: '분기별 매출과 영업이익', kind: 'bar', cats: c.quarters.map((q) => q.label), fmt: (v) => jo(v), axis: joAxis, series: [{ name: '매출', color: S2, values: c.quarters.map((q) => q.revenue) }, { name: '영업이익', color: S1, values: c.quarters.map((q) => q.operatingProfit) }] }));
  const out = [h('div', { class: 'grid' }, kids)], gaps = quarterGaps(c);
  if (gaps.length) out.push(h('p', { class: 'small note' }, `분기별 실적 네 개를 더한 값이 최근 4분기 실적과 다릅니다. 최근 4분기와 비교한 차이는 ${gaps.map((g) => `${g.name} ${g.gap > 0 ? '+' : '−'}${jo(Math.abs(g.gap))}(${signedPct(g.pct, 2)})`).join(', ')}입니다. 회사가 분기 실적을 나중에 고쳐 공시했을 수 있지만 원인을 확인하지 못해 두 값을 그대로 뒀습니다. 비율과 가치평가에는 최근 4분기 값을 씁니다.`));
  const segOp = seg && seg.rows.some((r) => Object.keys(seg.names).some((k) => isNum(r[k].operatingProfit)));
  if (seg && !segOp) {
    // 부문 이익을 공시하지 않는 회사는 제품별 매출만 보여 준다.
    const keys = Object.keys(seg.names), colors = [S2, S1, S3];
    out.push(h('div', { style: 'margin-top:36px' }, chart({ title: seg.title || '제품별 매출', note: seg.note, kind: 'bar', cats: seg.rows.map((r) => r.label.replace(' ', '')), fmt: (v) => jo(v), axis: joAxis, series: keys.map((k, i) => ({ name: seg.names[k], color: colors[i % 3], values: seg.rows.map((r) => r[k].revenue) })) })));
  }
  if (segOp) {
    const keys = Object.keys(seg.names), total = seg.rows.at(-1), main = keys[0], share = div(total[main].operatingProfit, l.operatingProfit);
    out.push(h('div', { class: 'grid', style: 'margin-top:36px' },
      chart({ title: `${seg.names[main]} 영업이익`, note: isNum(share) ? `${total.label} 전체 영업이익의 ${pct(share, 0)}` : null, kind: 'bar', labels: 'all', cats: seg.rows.map((r) => r.label.replace(' ', '')), fmt: (v) => jo(v), axis: joAxis, series: [{ name: '영업이익', color: S1, values: seg.rows.map((r) => r[main].operatingProfit) }] }),
      h('div', {}, h('h3', {}, '부문별 영업이익과 이익률'), table(['', ...seg.rows.slice(-3).map((r) => r.label)], keys.map((k) => [seg.names[k], ...seg.rows.slice(-3).map((r) => `${jo(r[k].operatingProfit)} (${pct(div(r[k].operatingProfit, r[k].revenue), 0)})`)])), h('p', { class: 'small note' }, seg.note))));
  }
  return section('results', '실적', lead, ...out);
}
const m0 = () => model;

function secProfit() {
  const p = model.last, q = model.periods.at(-2), r = p.r, ke = costOfCapital(model, company().assumptions);
  const parts = [['순이익률', 'netMargin'], ['총자산회전율', 'assetTurnover'], ['재무레버리지', 'equityMultiplier']];
  // 적자나 자본잠식이면 곱셈 분해로 원인을 말할 수 없으므로 세 값이 두 기간 모두 양수일 때만 고른다.
  const moves = q && parts.every(([, k]) => r[k] > 0 && q.r[k] > 0) ? parts.map(([n, k]) => [n, Math.log(r[k] / q.r[k])]) : [];
  const top = moves.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
  const lead = isNum(r.roe) ? `ROE는 ${pct(r.roe)}입니다.${top && isNum(q.r.roe) ? ` ${yr(q.label)} ${pct(q.r.roe)}에서 달라진 가장 큰 이유는 ${top[0]}입니다.` : ''}` : r.avgEquity <= 0 && isNum(r.avgEquity) ? '평균 자본이 0 이하라 ROE를 계산하지 않습니다.' : '평균 잔액이 있어야 ROE를 계산합니다. 두 해 이상의 재무상태표를 넣어 주세요.';
  const eva = isNum(r.roic) && isNum(ke.wacc) ? (r.roic - ke.wacc) * r.avgIC : null;
  return section('profit', '수익성', lead,
    h('div', { class: 'dupont' }, [['순이익률', pct(r.netMargin), '순이익 ÷ 매출'], ['× 총자산회전율', times(r.assetTurnover), '매출 ÷ 평균 총자산'], ['× 재무레버리지', times(r.equityMultiplier), '평균 총자산 ÷ 평균 자본'], ['= ROE', pct(r.roe), `${p.label}, 듀폰 분해`]].map(([a, b, d]) => h('div', {}, h('span', {}, a), h('b', {}, b), h('small', {}, d)))),
    h('div', { class: 'grid', style: 'margin-top:32px' },
      chart({ title: 'ROE와 ROIC', note: '평균 잔액 기준. ROIC는 세후영업이익 ÷ 영업투하자본', kind: 'line', zero: true, cats: labels(), fmt: (v) => pct(v), axis: pctAxis, series: [series('ROE', S1, (x) => x.r.roe), series('ROIC', S2, (x) => x.r.roic)] }),
      h('div', {}, h('h3', {}, '이익률과 초과이익'), ratioTable([['매출총이익률', 'grossMargin', pct], ['영업이익률', 'operatingMargin', pct], ['연구개발비 ÷ 매출', 'rndRatio', pct], ['ROIC', 'roic', pct]], 5),
        h('p', { class: 'note' }, isNum(eva) ? `투하자본에 가중평균자본비용 ${pct(ke.wacc)}를 매기고 남는 경제적 부가가치(EVA)는 ${jo(eva)}입니다.` : '주가와 자본비용 가정을 넣으면 EVA를 계산합니다.'),
        r.netDebt < 0 && isNum(r.leverageEffect) ? h('p', { class: 'small' }, `금융자산이 차입금보다 많은 순현금 회사라 ROE가 ROIC보다 ${r.leverageEffect < 0 ? '낮습니다' : '높습니다'}(${pp(r.leverageEffect)}). 수업의 레버리지 해석표는 순차입 회사용이라 여기에 그대로 쓰지 않았습니다.`) : null)));
}

const RULES = [
  ['유동비율', 'currentRatio', 2, 1, '유동자산 ÷ 유동부채', '200% 이상'], ['당좌비율', 'quickRatio', 1, 1, '재고를 뺀 유동자산 ÷ 유동부채', '100% 이상'], ['현금비율', 'cashRatio', 1, 1, '현금·단기금융자산 ÷ 유동부채', '100% 이상'],
  ['부채비율 (총자산 기준)', 'debtToAssets', 0.5, -1, '총부채 ÷ 총자산. 수업의 1차 정의', '50% 미만'], ['부채비율 (자본 기준)', 'debtToEquity', 1, -1, '총부채 ÷ 자본. 뉴스에서 흔히 쓰는 정의', '100% 미만'],
  ['재무부채비율', 'financialDebtRatio', 1, -1, '차입금·사채 ÷ 자본', '100% 이하'], ['고정비율', 'fixedRatio', 1, -1, '유·무형자산 ÷ 자본', '100% 이하'],
];
function secSafety() {
  const r = model.last.r, d = model.distress, known = RULES.filter(([, k]) => isNum(r[k])), wiped = model.last.y.totalEquity <= 0 && isNum(model.last.y.totalEquity);
  // 자본이 0 이하이면 자본으로 나눈 비율이 음수가 되어 기준을 통과한 것처럼 보이므로 미달로 처리한다.
  const byEquity = ['debtToEquity', 'financialDebtRatio', 'fixedRatio'], strict = (rule) => rule.endsWith('미만');
  const pass = known.filter(([, k, v, s, , rule]) => !(wiped && byEquity.includes(k)) && (s > 0 ? r[k] >= v : strict(rule) ? r[k] < v : r[k] <= v));
  const zone = { safe: '안전 구간', grey: '판단 유보 구간', distress: '부실 위험 구간' }[d.zone];
  return section('safety', '재무 안정성', known.length ? `수업 기준 ${known.length}개 가운데 ${pass.length}개를 충족합니다.${isNum(r.netDebt) ? (r.netDebt < 0 ? ` 차입금을 모두 갚고도 금융자산이 ${jo(-r.netDebt, 0)} 남습니다.` : ` 금융자산으로 갚고 남는 순차입금은 ${jo(r.netDebt, 0)}입니다.`) : ''}${wiped ? ' 자본총계가 0 이하인 자본잠식 상태입니다.' : ''}` : '재무상태표를 넣어 주세요.',
    h('div', { class: 'grid' },
      h('div', {}, table(['', '기준', model.last.label], RULES.map(([n, k, v, s, how, rule]) => [h('span', {}, n, h('small', { style: 'display:block;font-weight:400' }, how)), rule, isNum(r[k]) ? h('span', {}, wiped && byEquity.includes(k) ? '자본잠식 ' : `${pct(r[k], 0)} `, h('span', { class: pass.some((x) => x[1] === k) ? 'good' : 'bad' }, pass.some((x) => x[1] === k) ? '충족' : '미달')) : DASH])),
        h('p', { class: 'small note' }, '기준은 교안의 이상적 표준입니다. 업종에 따라 적정 수준이 다르고, 유동비율이 높다는 것은 돈이 놀고 있다는 뜻일 수도 있습니다.')),
      h('div', { class: 'stackgap' },
        chart({ title: '순현금', note: '금융자산에서 차입금을 뺀 금액. 음수면 순차입', kind: 'bar', labels: 'all', cats: labels(), fmt: (v) => jo(v, 0), axis: joAxis, series: [series('순현금', S2, (p) => (isNum(p.r.netDebt) ? -p.r.netDebt : null))] }),
        facts([['이자보상비율', times(r.interestCoverage, 0), '(세전이익 + 이자) ÷ 이자'], ['Altman Z', num(d.z, 2), zone ? `${zone} (2.99 초과면 안전)` : null]]),
        h('p', { class: 'small' }, 'Z점수는 시가총액이 커지면 함께 올라갑니다. 부실을 걸러내는 선별용이며, 원인은 따로 봐야 합니다.'))));
}

function secActivity() {
  const r = model.last.r, valid = model.periods.filter((p) => isNum(p.r.ccc)), q = valid.at(-2);
  const lead = isNum(r.ccc) ? `재고를 사서 현금으로 돌아오기까지 ${num(r.ccc, 0)}일 걸립니다.${q ? ` ${yr(q.label)}${Math.abs(r.ccc - q.r.ccc) < 0.5 ? '과 거의 같습니다' : `보다 ${num(Math.abs(r.ccc - q.r.ccc), 0)}일 ${r.ccc > q.r.ccc ? '길어졌습니다' : '짧아졌습니다'}`}.` : ''}` : isNum(model.last.y.revenue) && !isNum(model.last.y.cogs) ? '이 회사 자료에는 매출원가가 따로 없어 재고와 매입채무 기간, 현금전환주기는 계산하지 않습니다.' : '두 해 이상의 재고·매출채권·매입채무가 필요합니다.';
  return section('activity', '활동성', lead, h('div', { class: 'grid' },
    chart({ title: '현금전환주기 구성', note: '일. 재고기간 + 채권 회수기간 − 매입채무 기간', kind: 'line', zero: true, cats: labels(), fmt: (v) => `${num(v, 0)}일`, axis: (v) => num(v), series: [series('재고 보유', S1, (p) => p.r.dio), series('매출채권 회수', S2, (p) => p.r.dso), series('매입채무 지급', S3, (p) => p.r.dpo)] }),
    h('div', {}, h('h3', {}, '회전율과 현금전환주기'), ratioTable([['현금전환주기', 'ccc', (v) => (isNum(v) ? `${num(v, 0)}일` : DASH)], ['재고자산회전율', 'inventoryTurnover', (v) => times(v, 1)], ['매출채권회전율', 'receivableTurnover', (v) => times(v, 1)], ['유형자산회전율', 'ppeTurnover', (v) => times(v, 1)], ['총자산회전율', 'assetTurnover', times]], 5),
      h('p', { class: 'small note' }, '평균 잔액과 365일 기준입니다. 외상매출·외상매입액은 공시되지 않아 매출과 매출원가를 대신 썼습니다. 회전율은 높다고 늘 좋은 것이 아니며, 재고가 지나치게 적으면 팔 기회를 놓칩니다.'))));
}

function secCash() {
  const r = model.last.r, neg = model.periods.filter((p) => p.r.fcf < 0).map((p) => yr(p.label));
  return section('cash', '현금흐름', isNum(r.fcf) ? `영업으로 번 현금에서 설비·무형자산 투자를 빼고 ${r.fcf >= 0 ? `${josa(jo(r.fcf, 0), '이', '가')} 남았습니다` : `${josa(jo(-r.fcf, 0), '이', '가')} 모자랐습니다`}.${neg.length ? ` ${neg.join(', ')}에는 투자가 번 돈보다 많았습니다.` : ''}` : '현금흐름표를 넣어 주세요.',
    chart({ title: '영업현금흐름, 투자, 잉여현금흐름', kind: 'bar', height: 280, cats: labels(), fmt: (v) => jo(v), axis: joAxis, series: [series('영업현금흐름', S2, (p) => p.y.cfo), series('설비·무형자산 투자', S3, (p) => p.r.capexTotal), series('잉여현금흐름', S1, (p) => p.r.fcf)] }),
    h('div', { style: 'margin-top:28px' }, ratioTable([['영업현금흐름 ÷ 순이익', 'cfoToNetIncome', times], ['이익의 질 (New CFO ÷ NOPAT)', 'earningsQuality', times], ['투자 ÷ 매출', 'capexToRevenue', pct], ['투자 ÷ 상각비', 'capexToDa', times], ['영업현금흐름 ÷ 투자', 'selfFunding', times], ['배당 지급액 ÷ 순이익', 'payout', pct]])),
    h('p', { class: 'small note' }, '이익의 질은 1에 가깝거나 크면 양호합니다. 이익이 아주 작은 해에는 비율이 크게 튑니다. New CFO는 영업활동에 든 이자와 배당 수취·지급을 세후로 재무활동에 옮긴 수업 방식의 영업현금흐름입니다.'));
}

function secBreakeven() {
  const y = model.last.y, out = h('div', { 'aria-live': 'polite' }), cost = isNum(y.revenue) && isNum(y.operatingProfit) ? y.revenue - y.operatingProfit : null; // 기타영업손익까지 들어가 공시한 영업이익과 맞는다
  const label = h('output', { for: 'fixed' }, '');
  const draw = () => {
    label.textContent = pct(fixedShare, 0);
    const b = breakEven({ revenue: y.revenue, operatingCost: cost, interest: y.interestExpense, fixedShare });
    out.replaceChildren(b ? h('div', {}, h('div', { class: 'result' },
      h('div', { class: 'lead' }, h('span', {}, '손익분기 매출'), h('b', {}, jo(b.bep, 0)), h('small', {}, `공헌이익률 ${pct(b.cmr)}`)),
      h('div', {}, h('span', {}, '안전한계'), h('b', {}, pct(b.safety, 0)), h('small', {}, b.safety >= 0 ? '매출이 이만큼 줄어야 영업이익이 0' : '이미 손익분기 매출에 못 미칩니다')),
      h('div', {}, h('span', {}, '영업레버리지도'), h('b', {}, times(b.dol)), h('small', {}, isNum(b.dol) ? `매출이 10% 줄면 영업이익은 ${num(b.dol * 10, 0)}% 감소` : '영업적자라 정의되지 않음'))),
    h('p', { class: 'small note' }, `${isNum(y.interestExpense) ? `재무레버리지도 ${times(b.dfl)}, 결합레버리지도 ${times(b.dcl)}.` : '이자비용 자료가 없어 재무레버리지도와 결합레버리지도는 계산하지 않았습니다.'} 가격과 단위당 변동비가 그대로라는 단기 가정입니다. 반도체처럼 가격이 크게 움직이는 업종은 실제 이익이 이보다 훨씬 크게 흔들립니다.`)) : h('p', { class: 'err' }, '매출과 영업이익이 필요합니다.'));
  };
  const range = h('input', { type: 'range', id: 'fixed', min: 10, max: 90, step: 5, value: fixedShare * 100, oninput: (e) => { fixedShare = +e.target.value / 100; draw(); } });
  draw();
  return section('breakeven', '손익분기점', '회사는 고정비와 변동비를 나눠 공시하지 않습니다. 아래 비중은 추정이 아니라 직접 바꿔 보는 가정입니다.',
    h('div', {}, h('div', { class: 'field', style: 'max-width:520px;margin-bottom:20px' }, h('label', { for: 'fixed' }, '영업비용 가운데 고정비 비중 ', label), range)), out);
}

// ---------- 가치평가 ----------
const FIELDS = [
  ['growth', '매출 성장률 (5년간 매년)', 1], ['margin', '5년 뒤 영업이익률', 1], ['capex', '5년 뒤 투자 ÷ 매출', 1], ['da', '5년 뒤 상각비 ÷ 매출', 1], ['nwc', '순운전자본 ÷ 매출', 1], ['g', '6년째부터 영구성장률', 1],
  ['rf', '무위험이자율', 3], ['beta', '베타', 2], ['mrp', '시장위험프리미엄', 3], ['kd', '세전 차입이자율', 3], ['tax', '법인세율', 1],
];
function secValue() {
  const top = h('div', { 'aria-live': 'polite', style: 'margin:18px 0 22px' }), out = h('div', { class: 'stackgap', style: 'margin-top:32px' }), form = h('div', { class: 'controls' }), choose = h('div', { class: 'choices', role: 'group', 'aria-label': '시나리오' });
  const pressed = [], boxes = {}, press = (label, on, act) => { const b = h('button', { type: 'button', onclick: () => { act(); sync(); drawOut(); } }, label); pressed.push([b, on]); return b; };
  const setRate = (k, v) => { inputs[k] = v; if (isNum(v)) { (store.assumptions[store.current] ??= {})[k] = v; save(); later(['value', 'edit']); } };
  const show = (k, v, d) => (isNum(v) ? String(+(k === 'beta' ? v : v * 100).toFixed(d)) : '');
  /** 버튼과 입력칸은 한 번만 만들고 값만 맞춘다. 다시 만들면 키보드 초점이 사라진다. */
  const sync = () => {
    for (const [b, on] of pressed) if (on) b.setAttribute('aria-pressed', String(on()));
    for (const [k, , d] of FIELDS) { boxes[k].value = show(k, inputs[k], d); boxes[k].removeAttribute('aria-invalid'); }
  };
  const typed = (k) => (e) => {
    const v = parse(e.target.value), bad = v === undefined || Math.abs(v) > (k === 'beta' ? 10 : 100);
    e.target.toggleAttribute('aria-invalid', bad);
    const x = bad || v === null ? null : k === 'beta' ? v : v / 100;
    if (RATE_KEYS.includes(k)) setRate(k, x); else { inputs[k] = x; scen = null; }
    for (const [b, on] of pressed) if (on) b.setAttribute('aria-pressed', String(on()));
    drawOut();
  };
  choose.append(...Object.entries(SCENARIOS).map(([k, n]) => press(n, () => scen === k, () => { scen = k; Object.assign(inputs, scenario(model, k)); })),
    press('가정 되돌리기', null, () => { delete store.assumptions[store.current]; save(); model = buildModel(company()); resetValuation(); later(['value', 'edit']); }));
  form.append(...FIELDS.map(([k, n]) => h('label', { for: `v-${k}` }, n, h('span', { class: 'inrow' }, boxes[k] = h('input', { id: `v-${k}`, inputmode: 'decimal', oninput: typed(k) }), h('span', {}, k === 'beta' ? '배' : '%')))),
    ...['mrp', 'beta'].filter((k) => company().presets?.[k]).map((k) => h('div', { class: 'field' }, k === 'mrp' ? '위험프리미엄 출처' : '베타 출처', h('span', { class: 'choices' }, company().presets[k].map((p) => press(p.label, () => inputs[k] === p.value, () => setRate(k, p.value)))))));
  const drawOut = () => {
    const m = model, price = m.c.market.price, cc = costOfCapital(m, inputs), v = valueWith(m, inputs), im = impliedMargin(m, inputs);
    if (v.error) { top.replaceChildren(h('p', { class: 'err' }, missing(m) || v.error)); out.replaceChildren(); return; }
    const gap = isNum(price) && price > 0 ? v.perShare / price - 1 : null;
    // 민감도: 할인율 × 5년 뒤 이익률
    const ws = [-0.02, -0.01, 0, 0.01, 0.02].map((d) => cc.wacc + d), ms = [-0.1, -0.05, 0, 0.05, 0.1].map((d) => inputs.margin + d);
    const heat = h('div', {}, h('h3', {}, '할인율(세로)과 5년 뒤 이익률(가로)에 따른 주당 가치'), h('p', { class: 'small' }, '원. 파란 칸은 현재 주가보다 높고 붉은 칸은 낮습니다. 테두리는 지금 가정입니다.'),
      h('div', { class: 'scroll' }, h('table', { class: 'num heat' }, h('thead', {}, h('tr', {}, h('th', {}, '할인율'), ms.map((x) => h('th', { scope: 'col', style: 'text-align:center' }, pct(x))))),
        h('tbody', {}, ws.map((w, i) => h('tr', {}, h('th', { scope: 'row' }, pct(w)), ms.map((x, j) => { const c = valueWith(m, inputs, { wacc: w, margin: x }); return h('td', { class: `${isNum(price) && isNum(c.perShare) ? (c.perShare >= price ? 'up' : 'down') : ''} ${i === 2 && j === 2 ? 'on' : ''}` }, isNum(c.perShare) ? (c.perShare > 0 ? num(c.perShare >= 1e5 ? Math.round(c.perShare / 1000) * 1000 : Math.round(c.perShare / 100) * 100) : '0 아래') : '불가'); })))))));
    top.replaceChildren(
      h('div', { class: 'result' },
        h('div', { class: 'lead' }, h('span', {}, m.prefBasis === 'none' ? '계산한 주당 가치' : '계산한 보통주 주당 가치'), h('b', {}, v.perShare > 0 ? won(Math.round(v.perShare / 100) * 100) : '0원 아래'), h('small', {}, v.perShare <= 0 ? '이 가정에서는 사업가치가 갚을 돈보다 작습니다' : isNum(gap) ? `현재 주가 ${won(price)}과 ${signedPct(gap, 0)} 차이` : '주가를 넣으면 비교합니다')),
        h('div', {}, h('span', {}, '할인율 (WACC)'), h('b', {}, pct(cc.wacc)), h('small', {}, `자기자본비용 ${pct(cc.ke)} = ${pct(inputs.rf, 2)} + ${num(inputs.beta, 2)} × ${pct(inputs.mrp, 2)}`)),
        h('div', {}, h('span', {}, '주가에 담긴 이익률'), h('b', {}, isNum(im) ? pct(im) : '범위 밖'), h('small', {}, '나머지 가정을 그대로 둘 때 주가와 같아지는 5년 뒤 영업이익률'))));
    out.replaceChildren(...[heat, rangeChart(m),
      h('details', {}, h('summary', {}, '5년치 현금흐름 계산 과정 보기'),
        table(['', ...v.rows.map((r) => `${r.year}년차`)], [['매출', 'revenue'], ['영업이익', 'operatingProfit'], ['세후영업이익', 'nopat'], ['+ 상각비', 'da'], ['− 투자', 'capex'], ['− 운전자본 증가', 'dNwc'], ['= 잉여현금흐름', 'fcf'], ['현재가치', 'pv']].map(([n, k]) => [n, ...v.rows.map((r) => jo(r[k]))])),
        h('p', { class: 'note' }, `5년 현재가치 ${jo(v.pvSum, 0)} + 이후 가치 ${jo(v.pvTv, 0)}(전체의 ${pct(v.tvShare, 0)}) = 사업가치 ${jo(v.ev, 0)}. 여기에${m.claims < 0 ? ` 순금융자산 ${josa(jo(-m.claims, 0), '을', '를')} 더하고` : `서 순차입금 ${josa(jo(m.claims, 0), '을', '를')} 빼고`} 비지배지분 ${josa(jo(m.last.y.nonControlling, 0), '을', '를')} 빼면 주주 몫은 ${jo(v.equity, 0)}, ${m.prefBasis === 'market' ? '우선주를 가격 비율대로 보통주로 환산한 ' : ''}주식 ${num(m.diluted / 1e8, 1)}억 주로 나눕니다. 6년째부터의 순투자는 고정자산이 영구성장률만큼 커지는 데 필요한 금액(연 ${jo(v.tNet, 1)})으로 뒀습니다.`),
        m.c.market.postBalanceNote ? h('p', { class: 'small' }, `순금융자산에서는 ${josa(m.c.market.postBalanceNote, '을', '를')} 미리 뺐습니다. ${m.c.market.adjustNote || ''}`) : null),
      leftOut(m.c).length ? h('p', { class: 'small note' }, `자료를 구하지 않아 평가에 넣지 않은 항목: ${leftOut(m.c).join(', ')}. 금액이 0이라는 뜻이 아니며, 아래 입력표에 넣으면 계산에 들어갑니다.`) : null,
      shareNote(m, inputs) ? h('p', { class: 'small note' }, shareNote(m, inputs, true)) : null].filter(Boolean));
  };
  sync(); drawOut();
  return section('value', '가치평가', '5년 뒤 이익률과 투자 비중이 과거 평균으로 돌아가는 경우, 지금 수준을 지키는 경우, 그 중간을 비교합니다. 매출은 과거로 복귀에서만 직전 연도 수준으로 줄고 나머지는 지금 수준에 머뭅니다. 모든 가정은 바꿀 수 있습니다.', choose, top, form, out,
    peersBlock(), h('p', { class: 'small note' }, '잉여현금흐름을 5년치와 그 이후로 나눠 주당 가치까지 구하는 절차는 수업에서 배운 FCF, WACC, 영구성장 공식을 이어 붙인 확장입니다. 계산 결과는 가정의 결과일 뿐 목표주가나 매매 의견이 아닙니다.'));
}

/** 평가에 꼭 필요한데 비어 있는 항목을 이름으로 알려 준다. */
function missing(m) {
  const y = m.last.y, a = anchors(m), list = [['매출액', y.revenue], ['영업이익', y.operatingProfit], ['감가상각비', y.depreciation], ['무형자산상각비', y.amortisation], ['유형자산 취득', y.capex], ['무형자산 취득', y.capexIntangible], ['유형자산', y.ppe], ['무형자산', y.intangibles], ['매출채권', y.receivables], ['재고자산', y.inventories], ['매입채무', y.payables], ['현금및현금성자산', y.cash], ['단기금융상품', y.shortTermInstruments], ['기타 단기금융자산', y.shortTermFinancialAssets], ['단기차입금', y.shortTermBorrowings], ['유동성장기부채', y.currentPortionLTD], ['사채', y.debentures], ['장기차입금', y.longTermBorrowings], ['비지배지분', y.nonControlling], ['주가', m.c.market.price], ['보통주 수', m.c.market.common], ['우선주 수', m.c.market.pref], ...Object.entries(ADJUST).filter(([k, n]) => !leftOut(m.c).includes(n)).map(([k, n]) => [n, m.c.market[k]]), ['과거 연도의 이익률', a.margin[0]]].filter(([, v]) => !isNum(v)).map(([n]) => n);
  return list.length ? `${yr(m.last.label)} 자료에서 비어 있는 항목: ${list.join(', ')}. 없는 금액은 0으로 넣어 주세요.` : null;
}

/** 비교 기업 배수. ref가 붙은 회사는 이 페이지에 담긴 자료로 직접 계산해 화면마다 값이 같게 한다. */
const peersOf = (c) => (c.peers || []).map((p) => (p.ref && known(p.name) ? { ...p, ...buildModel(company(p.name)).mult } : p));

function rangeChart(m) {
  const at = (k) => valueWith(m, { ...inputs, ...scenario(m, k) }).perShare, dc = [at('down'), at('keep')], ri = [3, 9].map((n) => rimWith(m, inputs, n)?.perShare);
  const core = peersOf(m.c).filter((p) => p.core && isNum(p.per)).map((p) => (p.per * m.earnings * 1e6) / m.units), mk = m.c.market;
  const rows = [['할인현금흐름', '과거로 복귀 ~ 현재 유지', dc], ['초과이익모형', '초과이익이 3년 ~ 9년에 걸쳐 소멸', ri], ['동종업계 PER', '같은 업종 비교 기업의 PER 적용', core.length ? [Math.min(...core), Math.max(...core)] : []], ['52주 주가 범위', '장중 최저 ~ 최고', [mk.low52, mk.high52]]]
    .filter(([, , v]) => v.length === 2 && v.every(isNum)).map(([a, b, v]) => [a, b, [Math.max(0, Math.min(...v)), Math.max(...v)]]).filter(([, , v]) => v[1] > 0); // 0원 아래는 0에서 자른다
  if (!rows.length) return null;
  const max = Math.max(...rows.map((r) => r[2][1]), mk.price || 0) * 1.12, lo = Math.min(0, ...rows.map((r) => r[2][0])), X = (v) => ((v - lo) / (max - lo)) * 100;
  const roe = m.last.r.roe, hot = roe > 0.5 ? h('p', { class: 'small note' }, `초과이익모형은 최근 ROE ${pct(roe, 0)}에서 출발합니다. ROE가 이렇게 높으면 값이 크게 부풀 수 있으니 참고만 하세요.`) : null;
  return h('div', {}, h('h3', {}, '방법별 주당 가치 범위'), h('p', { class: 'small', style: 'margin-bottom:12px' }, `원. 세로선은 현재 주가 ${num(mk.price)}원입니다.`),
    h('div', { class: 'range' }, rows.map(([a, b, v], i) => h('div', { class: `row ${i === rows.length - 1 ? 'last' : ''}` }, h('div', {}, h('b', {}, a), h('small', { style: 'display:block' }, b)),
      h('div', { class: 'track', tabindex: 0, 'aria-label': `${a} ${num(v[0])}원에서 ${num(v[1])}원`, onpointermove: (e) => showTip(e.clientX, e.clientY, a, [{ name: '낮은 값', value: won(v[0]) }, { name: '높은 값', value: won(v[1]) }]), onpointerleave: hideTip },
        h('span', { class: 'span', style: `left:${X(v[0])}%;width:${X(v[1]) - X(v[0])}%` }), h('span', { class: 'lab', style: X(v[0]) > 55 ? `right:${100 - X(v[1])}%` : `left:${X(v[0])}%` }, `${v[0] > 0 ? `${num(Math.round(v[0] / 1000) / 10, 1)}만` : '0 이하'} ~ ${num(Math.round(v[1] / 1000) / 10, 1)}만`), isNum(mk.price) ? h('span', { class: 'px', style: `left:${X(mk.price)}%` }) : null)))), hot);
}

function peersBlock() {
  const c = company(), x = model.mult;
  if (!c.peers?.length) return null;
  return h('div', { style: 'margin-top:32px' }, h('h3', {}, '비교 기업 배수'), table(['', 'PER', 'PBR', 'EV/EBITDA'], [[c.name, times(x.per, 1), times(x.pbr, 1), times(x.evEbitda, 1)], ...peersOf(c).map((p) => [p.name, times(p.per, 1), times(p.pbr, 1), times(p.evEbitda, 1)])]),
    h('p', { class: 'small note' }, c.peersNote || ''),
    c.consensus ? h('p', { class: 'small' }, `참고로 증권사 평균 전망(${c.consensus.source}, ${c.consensus.date})은 ${c.consensus.rows.map((r) => `${r.year}년 영업이익 ${jo(r.operatingProfit, 0)}(이익률 ${pct(div(r.operatingProfit, r.revenue), 0)})`).join(', ')}입니다. 위 계산에는 쓰지 않았습니다.`) : null);
}

// ---------- 두 회사 비교 ----------
let rival = null;
/** 주가가 얼마나 흔들렸는지, 그리고 베타를 정확히 모른다는 사실이 주당 가치를 얼마나 바꾸는지 */
function secRisk() {
  const c = company(), k = c.risk, id = 'risk', title = '주가 위험';
  if (!k) return section(id, title, '1년 치 주가 기록이 없는 회사라 계산하지 않았습니다.');
  const day = (d) => `${+d.slice(5, 7)}월 ${+d.slice(8)}일`, w = k.weekly, cats = w.map((x) => x[0]);
  const tick = (d, i) => (i === 0 || d.slice(0, 7) !== cats[i - 1].slice(0, 7) ? `${+d.slice(5, 7)}월` : null);
  const line = (t, note, a, b, extra) => chart({ title: t, note, kind: 'line', cats, tick, fmt: (v) => pct(v), axis: pctAxis, series: [{ name: c.name, color: S1, values: w.map((x) => x[a]) }, { name: k.index, color: S2, values: w.map((x) => x[b]) }], ...extra });
  const s = { ...c.assumptions, ...scenario(model, 'mid') }, b = k.beta, rows = betaRange(model, s), per = (v) => (!isNum(v) ? '계산 불가' : v > 0 ? won(Math.round(v / 100) * 100) : '0원 아래');
  const own = { name: '지금 가정', raw: null, beta: s.beta, wacc: costOfCapital(model, s).wacc, perShare: valueWith(model, s).perShare ?? null };
  const ends = rows ? [rows[2].perShare, rows[0].perShare] : [], moves = ['down', 'keep'].map((key) => valueWith(model, { ...c.assumptions, ...scenario(model, key) }).perShare);
  const spread = (v) => (v.every((x) => isNum(x) && x > 0) ? Math.abs(v[0] - v[1]) : null), byBeta = spread(ends), byMargin = spread(moves);
  const loose = b && b.lo <= 0 && b.hi >= 0;
  const say = !b ? '수익률이 모자라 베타를 추정하지 않았습니다.'
    : ends.every(isNum) && ends.every((x) => x > 0) ? `베타가 오차범위 안에서만 움직여도 주당 가치는 ${per(ends[0])}에서 ${per(ends[1])}까지 달라집니다.${byBeta != null && byMargin != null ? ` 이익률 시나리오를 바꿀 때의 폭(${per(byMargin)})${byBeta < byMargin ? '보다는 작습니다' : '보다도 큽니다'}.` : ''}`
      : '중간 시나리오에서 주당 가치가 0원 아래이거나 계산되지 않아, 할인율이 움직이는 폭만 봅니다.';
  return section(id, title, `최근 1년 동안 고점에서 최대 ${pct(-k.mdd)} 떨어졌습니다. 같은 기간 ${k.index}의 최대 하락은 ${pct(-k.indexMdd)}입니다.`,
    facts([['변동성 (연)', pct(k.vol), `${k.index} ${pct(k.indexVol)}`], ['최대낙폭', pct(k.mdd), `${day(k.peak)} 고점, ${day(k.trough)} 저점`],
      ['하루 VaR (95%)', pct(k.var95), `이보다 더 떨어진 날의 평균 ${pct(k.cvar95)}`], ['베타', b ? num(b.b, 2) : DASH, b ? `95% 오차범위 ${num(b.lo, 2)}~${num(b.hi, 2)}` : null]], 'four'),
    h('p', { class: 'small note' }, `${k.from}부터 ${k.to}까지 거래일 ${k.days}일의 실제 하루 수익률로 구했습니다. 하루 VaR는 20거래일에 하루꼴로 이보다 더 떨어졌다는 뜻입니다. 지난 1년의 기록이며 앞으로의 손실 한도가 아닙니다.`),
    h('div', { class: 'grid', style: 'margin-top:28px' }, line('고점에서 얼마나 내려왔나', '1년 안의 최고 종가 대비. 한 주에서 가장 낮은 값', 1, 2, { zero: true }), line('변동성은 어떻게 변했나', '직전 60거래일로 구한 연 변동성', 3, 4, { zero: true })),
    h('div', { style: 'margin-top:36px' }, h('h3', {}, '베타 오차가 주당 가치에 주는 폭'), h('p', { style: 'margin-top:6px;max-width:46em' }, say),
      rows ? table(['', '회귀 베타', '넣은 베타', '할인율', '주당 가치'], [...rows, own].map((r) => [r.name, r.raw == null ? '' : num(r.raw, 2), num(r.beta, 2), pct(r.wacc), per(r.perShare)]), 'num beta') : null,
      h('p', { class: 'small note' }, `중간 시나리오에서 베타만 바꾼 값입니다. 회귀 베타를 시장 평균 1 쪽으로 3분의 1 당긴 수정베타를 넣었고, 마지막 줄은 가치평가에서 쓰는 가정입니다.${rows && (s.beta < rows[0].beta || s.beta > rows[2].beta) ? ' 그 베타는 수정하지 않았거나 다른 방법으로 구한 값이라 이 범위 밖에 있습니다.' : ''}`),
      loose ? h('p', { class: 'note' }, '오차범위에 0이 들어 있습니다. 지난 1년은 시장과 거의 따로 움직여서, 이 베타로 구한 할인율은 믿기 어렵습니다. 가치평가에서 베타를 1로 바꾼 결과도 함께 보세요.') : null,
      h('details', {}, h('summary', {}, '계산 방법 보기'), h('ul', { class: 'limits small' }, [
        '변동성은 하루 수익률의 표준편차에 √252를 곱했습니다. 배당은 수익률에 넣지 않았습니다.',
        '최대낙폭은 종가 기준이라 장중 저점은 들어 있지 않습니다. 1년 전보다 더 이른 고점도 보지 않습니다.',
        `VaR는 실제 수익률의 하위 5% 경계이고, 옆에 적은 평균은 그 경계 아래만 평균한 CVaR입니다. 1년 치라 하위 5%는 ${Math.ceil(k.days * 0.05)}일 남짓뿐입니다.`,
        ...(b ? [`베타는 ${k.index} 주간 수익률 ${b.n}개에 회귀한 기울기입니다. 이 회사 주가 움직임의 ${pct(b.r2, 0)}를 ${k.index}로 설명합니다. 오차범위는 이분산에 강건한 White 표준오차 ${num(b.se, 2)}로 구한 95% 신뢰구간입니다.`] : []),
      ].map((t) => h('li', {}, t))))));
}

function secCompare() {
  const others = names().filter((n) => n !== store.current);
  if (!others.includes(rival)) rival = others[0] ?? null;
  if (!rival) return section('compare', '비교', '회사를 하나 더 넣으면 나란히 비교합니다.');
  const body = h('div', {}), draw = () => {
    // 색은 회사 목록 순서로 정한다. 어느 쪽을 보고 있어도 같은 회사는 같은 색이다.
    const pair = names().filter((n) => n === store.current || n === rival).map((n, i) => { const m = n === store.current ? model : buildModel(company(n)), s = { ...m.c.assumptions, ...scenario(m, 'mid') }; return { n, m, r: m.last.r, color: [S2, S1][i], im: impliedMargin(m, s), v: valueWith(m, s).perShare, w: costOfCapital(m, s).wacc }; });
    const cats = [...new Set(pair.flatMap((p) => p.m.annual.map((x) => x.label)))].sort().concat(pair.some((p) => p.m.last.isLatest) ? ['최근 4분기'] : []);
    const line = (title, note, f, fmt, axis) => chart({ title, note, kind: 'line', zero: true, cats: cats.map((c) => c.replace(' ', '')), fmt, axis, series: pair.map((p) => ({ name: p.n, color: p.color, values: cats.map((c) => { const x = p.m.periods.find((q) => q.label === c); return x ? f(x.r) ?? null : null; }) })) });
    const day = (v) => (isNum(v) ? `${num(v, 0)}일` : DASH), price = (p) => p.m.c.market.price;
    const rows = [
      ['주가에 담긴 5년 뒤 이익률', (p) => (isNum(p.im) ? pct(p.im) : DASH)], ['지금 영업이익률', (p) => pct(p.r.operatingMargin)], ['과거 평균 영업이익률', (p) => pct(anchors(p.m).margin[0])],
      ['중간 시나리오 가치 ÷ 주가', (p) => (isNum(p.v) && price(p) > 0 ? times(p.v / price(p)) : DASH)], ['시가총액', (p) => jo(p.m.mult.marketCap, 0)], ['PER', (p) => times(p.m.mult.per, 1)], ['PBR', (p) => times(p.m.mult.pbr, 1)], ['EV/EBITDA', (p) => times(p.m.mult.evEbitda, 1)],
      ['ROE', (p) => pct(p.r.roe)], ['ROIC', (p) => pct(p.r.roic)], ['할인율 (WACC)', (p) => pct(p.w)], ['부채비율 (자본 기준)', (p) => pct(p.r.debtToEquity, 0)], ['순현금', (p) => jo(isNum(p.r.netDebt) ? -p.r.netDebt : null, 0)],
      ['최대낙폭 (1년)', (p) => pct(p.m.c.risk?.mdd)], ['변동성 (연)', (p) => pct(p.m.c.risk?.vol)], ['현금전환주기', (p) => day(p.r.ccc)], ['투자 ÷ 매출', (p) => pct(p.r.capexToRevenue)], ['잉여현금흐름', (p) => jo(p.r.fcf, 0)],
    ];
    const same = pair[0].m.last.label === pair[1].m.last.label;
    const top = pair.every((p) => isNum(p.im)) ? h('p', { class: 'lead2' }, `지금 주가에 담긴 5년 뒤 영업이익률은 ${pair.map((p) => `${p.n} ${pct(p.im)}`).join(', ')}입니다. 지금 이익률은 각각 ${pair.map((p) => pct(p.r.operatingMargin)).join(', ')}입니다.`) : null;
    body.replaceChildren(...[top, h('div', { class: 'grid', style: 'margin-top:24px' }, line('영업이익률', null, (r) => r.operatingMargin, (v) => pct(v), pctAxis), line('투자 ÷ 매출', '설비와 무형자산에 매출의 얼마를 썼는지', (r) => r.capexToRevenue, (v) => pct(v), pctAxis)),
      h('div', { style: 'margin-top:28px' }, table(['', ...pair.map((p) => p.n)], rows.map(([n, f]) => [n, ...pair.map(f)]), 'num pair')),
      h('p', { class: 'small note' }, `${same ? '' : `기준 시점이 다릅니다: ${pair.map((p) => `${p.n} ${p.m.last.label}`).join(', ')}. `}할인율은 회사마다 저장된 가정을 쓰고, 가치는 중간 시나리오로 계산했습니다.`)].filter(Boolean));
  };
  draw();
  const pick = others.length > 1 ? h('div', { style: 'margin-bottom:20px' }, h('label', { class: 'field', style: 'max-width:320px' }, '비교할 회사', h('select', { id: 'rival', onchange: (e) => { rival = e.target.value; draw(); } }, others.map((n) => h('option', { value: n, selected: n === rival }, n))))) : null;
  return section('compare', others.length > 1 ? '다른 회사와 비교' : `${rival}${josa(rival, '과', '와').slice(rival.length)} 비교`, null, pick, body);
}

// ---------- 자료 편집 ----------
const GROUPS = [
  ['손익계산서', { revenue: '매출액', cogs: '매출원가', grossProfit: '매출총이익', sga: '판매비와관리비', rnd: '연구개발비(판관비 안)', otherOperating: '그 밖의 영업손익', operatingProfit: '영업이익', interestIncome: '이자수익', interestExpense: '이자비용', pretaxIncome: '세전이익', incomeTax: '법인세비용', discontinued: '중단사업 손익', netIncome: '당기순이익', netIncomeOwners: '지배기업 순이익' }],
  ['재무상태표', { currentAssets: '유동자산', cash: '현금및현금성자산', shortTermInstruments: '단기금융상품', shortTermFinancialAssets: '기타 단기금융자산', receivables: '매출채권', inventories: '재고자산', nonCurrentAssets: '비유동자산', ppe: '유형자산', intangibles: '무형자산', heldAssets: '매각예정자산(위 두 합계 밖)', totalAssets: '자산총계', currentLiabilities: '유동부채', payables: '매입채무', shortTermBorrowings: '단기차입금', currentPortionLTD: '유동성장기부채', debentures: '사채', longTermBorrowings: '장기차입금', nonCurrentLiabilities: '비유동부채', heldLiabilities: '매각예정부채(위 두 합계 밖)', totalLiabilities: '부채총계', capitalStock: '자본금', retainedEarnings: '이익잉여금', equityOwners: '지배기업 지분', nonControlling: '비지배지분', totalEquity: '자본총계' }],
  ['현금흐름표 (지출은 양수로)', { cfo: '영업활동현금흐름', cfi: '투자활동현금흐름', cff: '재무활동현금흐름', capex: '유형자산 취득', capexIntangible: '무형자산 취득', depreciation: '감가상각비', amortisation: '무형자산상각비', dividendsPaid: '배당금 지급', buybacks: '자기주식 취득', interestPaid: '영업활동에 든 이자 지급', interestReceived: '영업활동에 든 이자 수취', dividendsReceived: '영업활동에 든 배당금 수취' }],
];
const MARKET = { price: '주가(원)', prefPrice: '우선주 주가(원)', common: '보통주 수(자기주식 제외)', pref: '우선주 수', high52: '52주 최고(원)', low52: '52주 최저(원)', postBalanceOutflow: '결산일 뒤 확정 지출(백만원)', otherFinancial: '장기 금융자산(백만원)', otherDebtLike: '미납 법인세 등(백만원)', dilutive: '임직원에게 줄 주식 수' };
const cellKeys = () => ({ row: GROUPS.flatMap(([, f]) => Object.keys(f)), market: Object.keys(MARKET) });
/** 빈칸은 null, 숫자가 아니면 undefined. '-' 하나는 공시 관행대로 0으로 읽는다. */
const parse = (s) => { const t = s.trim().replace(/,|원$/g, '').replace('−', '-').replace(/^\((.*)\)$/, '-$1'); if (t === '') return null; if (t === '-') return 0; const v = /\s/.test(t) ? NaN : Number(t); return Number.isFinite(v) ? v : undefined; };

function blankCompany(name) {
  const y = new Date().getFullYear(), row = (label) => ({ label, ...Object.fromEntries(GROUPS.flatMap(([, f]) => Object.keys(f)).map((k) => [k, null])) });
  return { name, ticker: '', basis: '단위 백만원', periods: [5, 4, 3, 2, 1].map((d) => row(String(y - d))), market: { ...Object.fromEntries(Object.keys(MARKET).map((k) => [k, null])), excluded: Object.keys(ADJUST) }, assumptions: { ...DEFAULT_COMPANY.assumptions, beta: 1 }, presets: { mrp: DEFAULT_COMPANY.presets.mrp }, peers: [], cautions: [], sources: [] };
}
/** 불러온 파일을 믿지 않고 모양을 확인한다. 숫자 자리에 숫자가 아닌 것이 오면 비운다. */
function validate(o) {
  if (!o || typeof o.name !== 'string' || !o.name.trim() || !Array.isArray(o.periods) || !o.periods.length || typeof o.market !== 'object' || !o.market || typeof o.assumptions !== 'object' || !o.assumptions) throw new Error('이 페이지에서 저장한 파일이 아닙니다.');
  const keys = GROUPS.flatMap(([, f]) => Object.keys(f)), n = (v) => (isNum(v) ? v : null), row = (p) => ({ label: String(p?.label ?? ''), ...Object.fromEntries(keys.map((k) => [k, n(p?.[k])])) });
  const base = blankCompany(o.name.trim()), same = builtin(o.name) ? clone(builtin(o.name)) : {};
  const out = { ...base, ...same, name: o.name.trim(), ticker: String(o.ticker ?? ''), periods: o.periods.map(row), market: savedMarket(o.market, same.market ?? { excluded: Object.keys(ADJUST) }, Object.keys(MARKET)), assumptions: Object.fromEntries(Object.entries(base.assumptions).map(([k, d]) => [k, n(o.assumptions[k]) ?? d])) };
  delete out.latest; delete out.latestPrev;
  if (o.latest) { out.latest = row(o.latest); out.latestPrev = row(o.latestPrev || {}); }
  return out;
}

let timer, syncEdit = () => {};
const later = (skip) => { clearTimeout(timer); timer = setTimeout(() => refresh(skip), 250); };
function secEdit() {
  const c = company(), msg = h('p', { class: 'small', role: 'status' }, ''), say = (t, bad) => { msg.textContent = t; msg.className = bad ? 'err' : 'small'; };
  const cols = [...c.periods.map((_, i) => ['periods', i]), ...(c.latest ? [['latest']] : [])], at = (o, [a, i]) => (a === 'periods' ? o.periods[i] : o.latest);
  const where = ([a, i]) => (a === 'periods' ? `periods.${c.periods[i].label}` : 'latest');
  const change = (row, k, label) => (e) => {
    const v = parse(e.target.value);
    if (v === undefined) { e.target.setAttribute('aria-invalid', 'true'); say(`${label}에 숫자가 아닌 글자가 있습니다. 이 칸은 반영하지 않았습니다.`, true); return; }
    e.target.removeAttribute('aria-invalid'); put(row, k, v); save(); e.target.value = v == null ? '' : num(v);
    say(saveFailed ? '반영했지만 이 브라우저에 저장하지 못했습니다. 파일로 저장해 두세요.' : '반영하고 이 브라우저에 저장했습니다.', saveFailed);
    later(['edit']);
  };
  const cell = (get, row, k, label) => h('input', { inputmode: 'numeric', 'aria-label': label, value: isNum(get(c)[k]) ? num(get(c)[k]) : '', onchange: change(row, k, label) });
  const cellName = (path) => { const i = path.lastIndexOf('.'), k = path.slice(i + 1), a = path.slice(0, i).replace(/^periods\./, ''); return a === 'market' ? MARKET[k] : `${a === 'latest' ? c.latest?.label ?? '최근' : a} ${GROUPS.map(([, f]) => f[k]).find(Boolean)}`; };
  const total = h('p', {}), mine = h('p', { class: 'small' }), undo = h('button', { type: 'button', onclick: () => { if (!confirm(isDefault ? '고친 숫자를 지우고 원래 공시 숫자로 되돌릴까요?' : `${store.current} 자료를 이 브라우저에서 지울까요? 되돌릴 수 없습니다.`)) return; for (const part of ['companies', 'edits', 'notices', 'assumptions']) delete store[part][store.current]; if (!isDefault) store.current = DEFAULT_COMPANY.name; save(); start(); } });
  syncEdit = () => {
    const bad = model.periods.flatMap((p) => p.checks.filter((x) => x.status === 'bad').map((x) => `${p.label} ${x.name} (${num(x.gap)} 차이)`)), okCount = model.periods.flatMap((p) => p.checks).filter((x) => x.status === 'ok').length;
    total.className = bad.length ? 'err' : 'small';
    total.textContent = bad.length ? `합계가 맞지 않는 곳: ${bad.join(', ')}` : okCount ? `합계 검산 ${okCount}건이 모두 맞습니다.` : '숫자를 넣으면 합계를 검산합니다.';
    undo.hidden = !store.companies[store.current] && !store.edits[store.current]; undo.textContent = isDefault ? '원래 숫자로 되돌리기' : '이 회사 지우기';
    const e = store.edits[store.current], stale = e ? applyEdits(builtin(store.current), e).stale : [];
    mine.textContent = isDefault && store.companies[store.current] ? '연도 구성이 기본 자료와 다른 저장본을 보고 있습니다. 새로 고친 공시 숫자를 보려면 원래 숫자로 되돌리세요.'
      : e ? `직접 고친 칸 ${Object.keys(e).length}개를 쓰고, 나머지는 최신 공시 숫자를 씁니다.${stale.length ? ` 이 가운데 ${stale.length}칸은 고친 뒤에 공시 숫자가 바뀌었습니다: ${stale.slice(0, 5).map(cellName).join(', ')}${stale.length > 5 ? ' 등' : ''}.` : ''}` : '';
    mine.hidden = !mine.textContent;
  };
  /** 엑셀·다트에서 여러 칸을 복사해 붙이면 그 칸부터 오른쪽·아래로 채운다. */
  const paste = (e) => {
    const text = e.clipboardData?.getData('text') ?? '', from = e.target.closest('td');
    if (!from || !/[\t\n]/.test(text.trim())) return;
    e.preventDefault();
    const rows = [...from.closest('tbody').rows].filter((r) => !r.classList.contains('grp')), r0 = rows.indexOf(from.parentElement), c0 = from.cellIndex;
    text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').forEach((line, i) => line.split('\t').forEach((v, j) => { const box = rows[r0 + i]?.cells[c0 + j]?.querySelector('input'); if (box) { box.value = v; box.dispatchEvent(new Event('change')); } }));
  };
  const name = h('input', { id: 'newname', placeholder: '예: 현대자동차', autocomplete: 'off' });
  const file = h('input', { type: 'file', id: 'file', accept: '.json,application/json', style: 'position:absolute;width:1px;height:1px;opacity:0', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; try { const raw = JSON.parse(await f.text()), o = validate(raw); if ((store.companies[o.name] || store.edits[o.name]) && !confirm(`${o.name} 자료가 이미 있습니다. 불러온 파일로 바꿀까요?`)) return; delete store.assumptions[o.name]; store.current = keep(raw); save(); start(); } catch (err) { say(err instanceof SyntaxError ? 'JSON 파일을 읽지 못했습니다.' : err.message, true); } finally { e.target.value = ''; } } });
  const download = () => { const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ ...company(), ...(builtin(store.current) && !store.companies[store.current] ? { edits: store.edits[store.current] || {} } : {}) }, null, 1)], { type: 'application/json' })), download: `${company().name}_기업분석.json` }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  const isDefault = !!builtin(store.current);
  const wasOpen = $('#edit details')?.open;
  syncEdit();
  return section('edit', '숫자 고치기와 다른 회사 분석', '단위는 백만원입니다. 엑셀이나 다트에서 여러 칸을 복사해 붙여 넣을 수 있고, 쉼표와 괄호 음수도 읽습니다. 빈칸은 모르는 값으로 보고 계산하지 않으니, 정말 없는 항목에는 0이나 -를 넣으세요. 고친 내용은 이 브라우저에만 저장됩니다.',
    total, mine,
    h('form', { class: 'tools', style: 'margin:16px 0', onsubmit: (e) => { e.preventDefault(); const n = name.value.trim(); if (!n) { say('회사 이름을 넣어 주세요.', true); name.focus(); return; } if (known(n)) { say('이미 있는 회사입니다. 맨 위 목록에서 고르세요.', true); return; } store.companies[n] = blankCompany(n); store.current = n; save(); start(); $('#edit details').open = true; $('#edit').scrollIntoView(); } },
      h('div', { class: 'field' }, h('label', { for: 'newname' }, '새 회사 이름'), name), h('button', { type: 'submit' }, '빈 표로 시작'),
      h('button', { type: 'button', onclick: download }, '파일로 저장'), h('label', { class: 'filebtn' }, '파일 불러오기', file),
      undo), msg,
    h('details', { class: 'big', open: wasOpen }, h('summary', {}, '재무제표와 주가 입력표'),
      h('div', { class: 'controls edit', style: 'margin:12px 0 20px' }, Object.entries(MARKET).map(([k, n]) => h('label', {}, n, cell((o) => o.market, 'market', k, n)))),
      h('div', { class: 'scroll edit', onpaste: paste }, h('table', { class: 'num' }, h('thead', {}, h('tr', {}, h('th', {}, '백만원'), cols.map((x) => h('th', { scope: 'col' }, at(c, x).label)))),
        h('tbody', {}, GROUPS.flatMap(([g, f]) => [h('tr', { class: 'grp' }, h('th', { colspan: cols.length + 1 }, g)), ...Object.entries(f).map(([k, n]) => h('tr', {}, h('th', { scope: 'row' }, n), cols.map((x) => h('td', {}, cell((o) => at(o, x), where(x), k, `${at(c, x).label} ${n}`)))))]))))));
}

function secSources() {
  const c = company(), subs = model.periods.filter((p) => p.r.tax.substituted && isNum(p.y.pretaxIncome)).map((p) => p.label);
  return section('sources', '한계와 출처', c.latestNote || null,
    h('ul', { class: 'limits' }, [...(c.cautions || []), '현금은 영업에 꼭 필요한 돈과 여유 자금을 나눌 공시 기준이 없어 모두 금융자산으로 봤습니다.', ...(subs.length && !c.cautions?.length ? [`${subs.map(yr).join(', ')}은 실효세율이 0~50%를 벗어나 입력한 법인세율을 썼습니다.`] : [])].map((t) => h('li', {}, t))),
    c.sources?.length ? h('details', { style: 'margin-top:12px' }, h('summary', {}, `출처 ${c.sources.length}건 보기`), h('ul', { class: 'src' }, c.sources.map((s) => h('li', {}, /^https?:\/\//.test(s.url) ? h('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer' }, s.title) : s.title)))) : null);
}

// ---------- 그리기 ----------
const SECTIONS = [['results', '실적', secResults], ['profit', '수익성', secProfit], ['safety', '안정성', secSafety], ['activity', '활동성', secActivity], ['cash', '현금흐름', secCash], ['breakeven', '손익분기점', secBreakeven], ['value', '가치평가', secValue], ['risk', '주가 위험', secRisk], ['compare', '비교', secCompare], ['edit', '자료 편집', secEdit], ['sources', '출처', secSources]];
/** skip에 든 섹션은 건드리지 않는다. 입력 중인 칸의 초점과 표의 스크롤 위치를 지키기 위해서다. */
function render(skip = []) {
  hideTip(); renderTop(); document.title = `${company().name} 기업 분석`;
  if (!$('.tabs').children.length) $('.tabs').append(...SECTIONS.map(([id, n]) => h('a', { href: `#${id}` }, n)));
  SECTIONS.forEach(([id, , make], i) => {
    const old = $(`#${id}`);
    if (old && skip.includes(id)) return;
    const node = make(); node.classList.toggle('alt', i % 2 === 1);
    if (old) old.replaceWith(node); else $('#main').append(node);
  });
}
/** 자료나 할인율이 바뀐 뒤 나머지 화면을 맞춘다. 사용자가 직접 바꾼 영업 가정(scen = null)은 남긴다. */
function refresh(skip) {
  const y = scrollY;
  model = buildModel(company());
  inputs = { ...(scen ? scenario(model, scen) : inputs), ...(skip.includes('value') ? Object.fromEntries(RATE_KEYS.map((k) => [k, inputs[k]])) : company().assumptions) };
  render(skip); syncEdit(); scrollTo({ top: y, behavior: 'instant' });
}
function start() { clearTimeout(timer); if (!known(store.current)) store.current = DEFAULT_COMPANY.name; model = buildModel(company()); resetValuation(); render(); }
loadStore();
start();
