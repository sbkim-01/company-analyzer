import { ratios, restructure, multiples, capm, wacc, dcf, rim, solve, path, distress, checkIdentities, div, adjustBeta } from './calc.js';

import { isNum } from './format.js';

export const YEARS = 5; // 예측 기간
const sum = (rows, k) => (rows.length && rows.every((r) => isNum(r[k])) ? rows.reduce((s, r) => s + r[k], 0) : null);
const mid = (a, b) => (isNum(a) && isNum(b) ? (a + b) / 2 : null);

/** 평가에 더하거나 빼는 조정 항목. market.excluded에 적힌 항목은 자료를 구하지 않아 평가에서 뺀 것이라 0으로 계산하고 화면에 알린다. */
export const ADJUST = { postBalanceOutflow: '결산일 뒤 확정 지출', otherFinancial: '장기 금융자산', otherDebtLike: '미납 법인세 등', dilutive: '임직원에게 줄 주식' };
const adjust = (m, k) => (isNum(m[k]) ? m[k] : m.excluded?.includes(k) ? 0 : null);
/** 평가에서 뺀 조정 항목의 이름. 값을 직접 넣으면 목록에서 빠지고 계산에 들어간다. */
export const leftOut = (c) => Object.keys(ADJUST).filter((k) => !isNum(c.market[k]) && c.market.excluded?.includes(k)).map((k) => ADJUST[k]);

/** 회사 자료 → 기간별 원자료(y)와 비율(r). 마지막 항목이 분석의 기준 시점이다. */
export function buildModel(c) {
  const t = c.assumptions.tax;
  const periods = c.periods.map((y, i) => ({ label: y.label, y, r: ratios(y, c.periods[i - 1], t), checks: checkIdentities(y) }));
  if (c.latest) periods.push({ label: c.latest.label, y: c.latest, r: ratios(c.latest, c.latestPrev, t), checks: checkIdentities(c.latest), isLatest: true });
  // 아직 채우지 않은 연도는 뺀다. 비율은 바로 앞 연도와 짝지어 이미 계산했으므로 빼도 섞이지 않는다.
  const filled = periods.filter((p) => isNum(p.y.revenue) || isNum(p.y.totalAssets));
  periods.splice(0, periods.length, ...(filled.length ? filled : periods.slice(-1)));
  const annual = periods.filter((p) => !p.isLatest), last = periods.at(-1), m = c.market;
  const earnings = isNum(last.y.netIncomeOwners) ? last.y.netIncomeOwners : last.y.netIncome;
  const book = isNum(last.y.equityOwners) ? last.y.equityOwners : last.y.totalEquity;
  const [post, fin, owed, extra] = Object.keys(ADJUST).map((k) => adjust(m, k)), plus = (...v) => (v.every(isNum) ? v.reduce((s, x) => s + x, 0) : null);
  const netDebt = plus(last.r.netDebt, post);
  const shares = isNum(m.common) && isNum(m.pref) ? m.common + m.pref : null;
  // 평가용 조정: 영업이익에 안 잡히는 장기 금융자산은 더하고, 차입금은 아니지만 곧 나갈 돈은 빼고, 임직원에게 줄 주식은 주식 수에 넣는다.
  const claims = plus(netDebt, isNum(fin) ? -fin : null, owed), bookAfter = plus(book, isNum(post) ? -post : null);
  const mult = multiples({ ...m, earnings, book: bookAfter, revenue: last.y.revenue, ebitda: last.r.ebitda, netDebt, minority: last.y.nonControlling });
  // 주당 가치는 보통주 한 주의 값이다. 우선주는 시장 가격 비율만큼만 세어 보통주로 환산한다. 그래야 주당 가치가 주가와 같을 때 주주 몫이 시가총액(+임직원에게 줄 주식의 값)과 같다.
  // 우선주 가격이나 주가를 모르면 비율을 알 수 없어 보통주와 같은 값으로 본다(prefBasis가 'equal').
  const prefBasis = !(m.pref > 0) ? 'none' : m.prefPrice > 0 && m.price > 0 ? 'market' : 'equal';
  const units = shares == null ? null : m.common + m.pref * (prefBasis === 'market' ? m.prefPrice / m.price : 1), diluted = plus(units, extra), dilutedEqual = plus(shares, extra);
  return { c, periods, annual, last, earnings, book, bookAfter, netDebt, claims, shares, units, diluted, dilutedEqual, extra, prefBasis, mult, eps: shares && isNum(earnings) ? (earnings * 1e6) / shares : null, distress: distress(last.y, mult.marketCap) };
}

/** 저장해 둔 시장 자료를 되살린다. 주가를 직접 바꾸면 날짜가 지워지는데, 이때 기본 자료의 종가 날짜를 다시 붙이지 않는다. */
export function savedMarket(saved, base, keys) {
  const out = { ...base, ...Object.fromEntries(keys.map((k) => [k, isNum(saved[k]) ? saved[k] : null])) };
  if (typeof saved.priceDate === 'string') out.priceDate = saved.priceDate; else delete out.priceDate;
  return out;
}

/** 분기별 실적 네 개를 더한 값과 최근 4분기 실적이 다른 항목. 반올림(4백만원)을 넘는 차이만 낸다. 원인을 모르므로 어느 쪽도 고치지 않는다. */
export function quarterGaps(c) {
  const q = (c.quarters || []).slice(-4);
  if (!c.latest || q.length < 4) return [];
  return [['revenue', '매출'], ['operatingProfit', '영업이익'], ['netIncome', '순이익']].map(([key, name]) => { const total = sum(q, key), ttm = c.latest[key]; return isNum(total) && isNum(ttm) ? { key, name, total, ttm, gap: total - ttm, pct: ttm ? (total - ttm) / Math.abs(ttm) : null } : null; })
    .filter((g) => g && Math.abs(g.gap) > 4);
}

/** 과거 평균과 현재 수준. 평균은 기간 합계끼리 나눈 값이라 매출이 큰 해가 더 반영된다. */
export function anchors(m) {
  const rows = m.annual.map((p) => ({ ...p.y, da: p.r.da, capexTotal: p.r.capexTotal })).filter((r) => [r.revenue, r.operatingProfit, r.da, r.capexTotal].every(isNum));
  const rev = sum(rows, 'revenue'), ly = m.last.y, lr = m.last.r;
  const nwc = isNum(ly.receivables) && isNum(ly.inventories) && isNum(ly.payables) ? ly.receivables + ly.inventories - ly.payables : null;
  return {
    margin: [div(sum(rows, 'operatingProfit'), rev), lr.operatingMargin], capex: [div(sum(rows, 'capexTotal'), rev), lr.capexToRevenue], da: [div(sum(rows, 'da'), rev), div(lr.da, ly.revenue)],
    nwc: div(nwc, ly.revenue), baseRevenue: ly.revenue, yearRevenue: m.annual.at(-1)?.y.revenue ?? null, n: rows.length,
  };
}

export const SCENARIOS = { down: '과거로 복귀', mid: '중간', keep: '현재 유지' };
/** 시나리오 규칙: 이익률과 투자 비중은 과거 평균 / 중간 / 현재로 간다. 매출은 '과거로 복귀'만 직전 연도 수준으로 줄고 나머지는 지금 수준에 머문다. */
export function scenario(m, key) {
  const a = anchors(m), pick = ([past, now]) => (key === 'down' ? past : key === 'keep' ? now : mid(past, now));
  const back = isNum(a.yearRevenue) && isNum(a.baseRevenue) && a.baseRevenue > 0 && a.yearRevenue > 0 ? (a.yearRevenue / a.baseRevenue) ** (1 / YEARS) - 1 : null;
  return { growth: key === 'down' ? back : 0, margin: pick(a.margin), capex: pick(a.capex), da: pick(a.da), nwc: a.nwc };
}

/** 자본비용. 가중치는 시가총액과 총차입금을 쓴다. */
export function costOfCapital(m, s) {
  const ke = capm(s.rf, s.beta, s.mrp);
  return { ke, wacc: wacc({ equity: m.mult.marketCap, debt: m.last.r.debt, ke, kd: s.kd, tax: s.tax }) };
}

/** 가정(s)으로 보통주 한 주의 가치를 구한다. margin·wacc·shares를 따로 주면 그 값으로 덮어쓴다(민감도·역산용). */
export function valueWith(m, s, over = {}) {
  const w = over.wacc ?? costOfCapital(m, s).wacc, target = over.margin ?? s.margin, r = m.last.r, y = m.last.y;
  return dcf({
    revenue: y.revenue, growth: Array(YEARS).fill(s.growth), margin: path(r.operatingMargin, target, YEARS), tax: s.tax,
    da: path(div(r.da, y.revenue), s.da, YEARS), capex: path(r.capexToRevenue, s.capex, YEARS), nwc: s.nwc,
    wacc: w, g: s.g, netDebt: m.claims, minority: y.nonControlling, shares: over.shares ?? m.diluted,
    fixedAssets: isNum(y.ppe) && isNum(y.intangibles) ? y.ppe + y.intangibles : null,
  });
}

/** 현재 주가를 정당화하는 5년 뒤 영업이익률 */
export const impliedMargin = (m, s, shares = m.diluted) => (isNum(m.c.market.price) ? solve((x) => { const v = valueWith(m, s, { margin: x, shares }).perShare; return isNum(v) ? v - m.c.market.price : null; }, -0.3, 1) : null);

/** 비교용: 우선주도 보통주와 한 주의 값이 같다고 보고 푼 이익률. 우선주를 시장 가격대로 친 회사에만 있다. */
export const impliedEqualPref = (m, s) => (m.prefBasis === 'market' ? impliedMargin(m, s, m.dilutedEqual) : null);

/** 베타 오차범위가 할인율과 주당 가치를 얼마나 움직이는지. 낮은 쪽, 추정값, 높은 쪽을 모두 수정베타로 바꿔 넣는다. */
export function betaRange(m, s) {
  const b = m.c.risk?.beta;
  if (!b) return null;
  return [['낮은 쪽', b.lo], ['추정값', b.b], ['높은 쪽', b.hi]].map(([name, raw]) => {
    const beta = adjustBeta(raw), t = { ...s, beta };
    return { name, raw, beta, wacc: costOfCapital(m, t).wacc, perShare: valueWith(m, t).perShare ?? null };
  });
}

/** 초과이익모형: 최근 ROE가 n년에 걸쳐 자기자본비용까지 내려온다고 본다. */
export function rimWith(m, s, years) {
  const { ke } = costOfCapital(m, s), roe = m.last.r.roe;
  const rows = m.annual.map((p) => p.y).filter((y) => isNum(y.dividendsPaid) && isNum(y.netIncome));
  const paid = sum(rows, 'dividendsPaid'), ni = sum(rows, 'netIncome');
  const payout = Math.min(1, Math.max(0, div(paid, ni) ?? NaN));
  return isNum(roe) && isNum(ke) ? rim({ bookValue: m.bookAfter, roe: path(roe, ke, years), payout, ke, shares: m.diluted }) : null;
}
