import { ratios, restructure, multiples, capm, wacc, dcf, rim, solve, path, distress, checkIdentities, div, adjustBeta } from './calc.js';

import { isNum } from './format.js';

export const YEARS = 5; // 예측 기간
const sum = (rows, k) => (rows.length && rows.every((r) => isNum(r[k])) ? rows.reduce((s, r) => s + r[k], 0) : null);
const mid = (a, b) => (isNum(a) && isNum(b) ? (a + b) / 2 : null);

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
  const netDebt = isNum(last.r.netDebt) ? last.r.netDebt + (m.postBalanceOutflow || 0) : null;
  const shares = isNum(m.common) ? m.common + (m.pref || 0) : null;
  // 평가용 조정: 영업이익에 안 잡히는 장기 금융자산은 더하고, 차입금은 아니지만 곧 나갈 돈은 빼고, 임직원에게 줄 주식은 주식 수에 넣는다.
  const claims = netDebt == null ? null : netDebt - (m.otherFinancial || 0) + (m.otherDebtLike || 0), diluted = shares == null ? null : shares + (m.dilutive || 0);
  const mult = multiples({ ...m, earnings, book: isNum(book) ? book - (m.postBalanceOutflow || 0) : null, revenue: last.y.revenue, ebitda: last.r.ebitda, netDebt, minority: last.y.nonControlling });
  return { c, periods, annual, last, earnings, book, netDebt, claims, shares, diluted, mult, eps: shares && isNum(earnings) ? (earnings * 1e6) / shares : null, distress: distress(last.y, mult.marketCap) };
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

/** 가정(s)으로 주당 가치를 구한다. margin·wacc를 따로 주면 그 값으로 덮어쓴다(민감도·역산용). */
export function valueWith(m, s, over = {}) {
  const w = over.wacc ?? costOfCapital(m, s).wacc, target = over.margin ?? s.margin, r = m.last.r, y = m.last.y;
  return dcf({
    revenue: y.revenue, growth: Array(YEARS).fill(s.growth), margin: path(r.operatingMargin, target, YEARS), tax: s.tax,
    da: path(div(r.da, y.revenue), s.da, YEARS), capex: path(r.capexToRevenue, s.capex, YEARS), nwc: s.nwc,
    wacc: w, g: s.g, netDebt: m.claims, minority: y.nonControlling, shares: m.diluted,
    fixedAssets: isNum(y.ppe) ? y.ppe + (y.intangibles || 0) : null,
  });
}

/** 현재 주가를 정당화하는 5년 뒤 영업이익률 */
export const impliedMargin = (m, s) => (isNum(m.c.market.price) ? solve((x) => { const v = valueWith(m, s, { margin: x }).perShare; return isNum(v) ? v - m.c.market.price : null; }, -0.3, 1) : null);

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
  const bookValue = isNum(m.book) ? m.book - (m.c.market.postBalanceOutflow || 0) : null;
  return isNum(roe) && isNum(ke) ? rim({ bookValue, roe: path(roe, ke, years), payout, ke, shares: m.diluted }) : null;
}
