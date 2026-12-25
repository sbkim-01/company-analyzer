// 계산 엔진. 화면과 무관한 순수 함수만 둔다. 금액은 백만원, 비율은 소수(20% → 0.2).
// 입력이 비어 있거나 분모가 0이면 숫자를 지어내지 않고 null을 돌려준다.

const has = (...v) => v.every((x) => typeof x === 'number' && Number.isFinite(x));
export const div = (a, b) => (has(a, b) && b !== 0 ? a / b : null);
export const add = (...v) => (has(...v) ? v.reduce((a, b) => a + b, 0) : null);
export const sub = (a, b) => (has(a, b) ? a - b : null);
export const mul = (a, b) => (has(a, b) ? a * b : null);
const avg = (a, b) => (has(a, b) ? (a + b) / 2 : null);
const orZero = (v) => (has(v) ? v : 0);

/** 실효세율. 적자·환급 등으로 0~50%를 벗어나면 법정세율로 대신하고 표시를 남긴다. */
export function effectiveTax(y, statutory) {
  const t = y.pretaxIncome > 0 ? div(y.incomeTax, y.pretaxIncome) : null;
  return t != null && t >= 0 && t <= 0.5 ? { rate: t, substituted: false, raw: t } : { rate: statutory, substituted: true, raw: div(y.incomeTax, y.pretaxIncome) };
}

/** 영업/재무 재구성. 현금은 영업용·여유분을 나눌 공시 기준이 없어 전액 재무자산으로 본다. */
export function restructure(y, statutory) {
  const debt = add(y.shortTermBorrowings, y.currentPortionLTD, y.debentures, y.longTermBorrowings);
  const financialAssets = add(y.cash, y.shortTermInstruments, y.shortTermFinancialAssets);
  const netDebt = sub(debt, financialAssets);
  const tax = effectiveTax(y, statutory);
  const nopat = mul(y.operatingProfit, 1 - tax.rate);
  return { debt, financialAssets, netDebt, ic: add(netDebt, y.totalEquity), tax, nopat, afterTaxFinancing: sub(nopat, y.netIncome) };
}

/** 한 해의 모든 비율. p는 전년도(없으면 평균을 쓰는 비율은 null). */
export function ratios(y, p, statutory) {
  const r = restructure(y, statutory);
  const q = p ? restructure(p, statutory) : {};
  const av = (k) => avg(y[k], p?.[k]);
  const avgIC = avg(r.ic, q.ic), avgEquity = av('totalEquity'), avgND = avg(r.netDebt, q.netDebt);
  const da = add(y.depreciation, y.amortisation), capexTotal = add(y.capex, y.capexIntangible);
  const fcf = sub(y.cfo, capexTotal);
  // New CFO: 회계기준 CFO에 들어 있는 이자·배당 수취와 이자 지급(세후)을 재무활동으로 옮긴다. 세 금액은 영업활동으로 분류된 것만 담는다.
  const newCfo = has(y.cfo, y.interestPaid, y.interestReceived, y.dividendsReceived)
    ? y.cfo + (y.interestPaid - y.interestReceived - y.dividendsReceived) * (1 - r.tax.rate) : null;

  const dio = mul(div(av('inventories'), y.cogs), 365);
  const dso = mul(div(av('receivables'), y.revenue), 365);
  const dpo = mul(div(av('payables'), y.cogs), 365);
  // 자본이나 투하자본이 0 이하이면 적자가 양의 수익률로 뒤집혀 보이므로 계산하지 않는다.
  const over = (a, b) => (b > 0 ? div(a, b) : null);
  const roe = over(y.netIncome, avgEquity), roic = over(r.nopat, avgIC);
  const payout = y.netIncome > 0 ? div(y.dividendsPaid, y.netIncome) : null;
  const growth = (k) => (p && p[k] > 0 ? div(sub(y[k], p[k]), p[k]) : null);

  return {
    ...r, da, avgIC, avgEquity, capexTotal, fcf, newCfo,
    ebitda: add(y.operatingProfit, da),
    // 수익성
    grossMargin: div(y.grossProfit, y.revenue), operatingMargin: div(y.operatingProfit, y.revenue), netMargin: div(y.netIncome, y.revenue),
    nopatMargin: div(r.nopat, y.revenue), rndRatio: div(y.rnd, y.revenue), sgaRatio: div(y.sga, y.revenue),
    roaOperating: div(y.operatingProfit, av('totalAssets')), roa: div(y.netIncome, av('totalAssets')), roe, roic,
    // 듀폰: 세 값을 곱하면 ROE와 같다 (모두 평균 잔액)
    assetTurnover: div(y.revenue, av('totalAssets')), equityMultiplier: over(av('totalAssets'), avgEquity),
    icTurnover: over(y.revenue, avgIC), leverageEffect: sub(roe, roic), avgND,
    // 유동성·안정성
    currentRatio: div(y.currentAssets, y.currentLiabilities), quickRatio: div(sub(y.currentAssets, y.inventories), y.currentLiabilities),
    cashRatio: div(r.financialAssets, y.currentLiabilities),
    debtToAssets: div(y.totalLiabilities, y.totalAssets), debtToEquity: div(y.totalLiabilities, y.totalEquity), equityRatio: div(y.totalEquity, y.totalAssets),
    financialDebtRatio: div(r.debt, y.totalEquity), netDebtRatio: div(r.netDebt, y.totalEquity),
    interestCoverage: div(add(y.pretaxIncome, y.interestExpense), y.interestExpense), interestCoverageOP: div(y.operatingProfit, y.interestExpense),
    fixedRatio: div(add(y.ppe, y.intangibles), y.totalEquity),
    // 활동성
    inventoryTurnover: div(y.cogs, av('inventories')), receivableTurnover: div(y.revenue, av('receivables')), ppeTurnover: div(y.revenue, av('ppe')),
    dio, dso, dpo, ccc: has(dio, dso, dpo) ? dio + dso - dpo : null,
    // 현금흐름
    cfoMargin: div(y.cfo, y.revenue), cfoToNetIncome: y.netIncome > 0 ? div(y.cfo, y.netIncome) : null, sloanAccrual: div(sub(y.netIncome, y.cfo), av('totalAssets')),
    earningsQuality: r.nopat > 0 ? div(newCfo, r.nopat) : null, selfFunding: div(y.cfo, capexTotal), cfoToDebt: div(y.cfo, y.totalLiabilities),
    capexToRevenue: div(capexTotal, y.revenue), capexToDa: div(capexTotal, da),
    // 성장성
    revenueGrowth: growth('revenue'), operatingProfitGrowth: growth('operatingProfit'), netIncomeGrowth: growth('netIncome'),
    assetGrowth: growth('totalAssets'), equityGrowth: growth('totalEquity'),
    payout, sustainableGrowth: payout == null || roe == null ? null : roe * (1 - payout),
  };
}

/** 공시 숫자끼리 맞는지 검산. 허용 오차는 반올림 수준(2백만원). */
export function checkIdentities(y, tolerance = 2) {
  const rules = [
    ['자산총계 = 부채총계 + 자본총계', y.totalAssets, add(y.totalLiabilities, y.totalEquity)],
    ['자산총계 = 유동자산 + 비유동자산', y.totalAssets, add(y.currentAssets, y.nonCurrentAssets, orZero(y.heldAssets))],
    ['부채총계 = 유동부채 + 비유동부채', y.totalLiabilities, add(y.currentLiabilities, y.nonCurrentLiabilities, orZero(y.heldLiabilities))],
    ['매출총이익 = 매출액 − 매출원가', y.grossProfit, sub(y.revenue, y.cogs)],
    ['영업이익 = 매출총이익 − 판관비', y.operatingProfit, add(sub(y.grossProfit, y.sga), orZero(y.otherOperating))],
    ['당기순이익 = 세전이익 − 법인세', y.netIncome, add(sub(y.pretaxIncome, y.incomeTax), orZero(y.discontinued))],
  ];
  return rules.map(([name, a, b]) => ({ name, status: has(a, b) ? (Math.abs(a - b) <= tolerance ? 'ok' : 'bad') : 'unknown', gap: sub(a, b) }));
}

/** 부실예측 점수. 계수와 구간은 수업 13주차 기준. */
export function distress(y, marketCap) {
  const ta = y.totalAssets;
  const x = [div(sub(y.currentAssets, y.currentLiabilities), ta), div(y.retainedEarnings, ta), div(y.operatingProfit, ta), div(marketCap, y.totalLiabilities), div(y.revenue, ta)];
  const w = [1.2, 1.4, 3.3, 0.6, 1.0];
  const z = has(...x) ? x.reduce((s, v, i) => s + v * w[i], 0) : null;
  const k1 = has(ta, y.revenue, x[1]) && ta > 0 && y.revenue > 0 && has(div(y.totalEquity, y.totalLiabilities))
    ? -17.862 + 1.472 * Math.log(ta) + 3.041 * Math.log(y.revenue / ta) + 14.839 * x[1] + 1.516 * (y.totalEquity / y.totalLiabilities) : null;
  return { x, z, zone: z == null ? null : z < 1.81 ? 'distress' : z <= 2.99 ? 'grey' : 'safe', k1 };
}

/** 손익분기점. operatingCost는 매출에서 영업이익을 뺀 금액, fixedShare는 그 가운데 고정비 비중 가정이다. 이자를 모르면 재무레버리지도를 내지 않는다. */
export function breakEven({ revenue, operatingCost, interest, fixedShare }) {
  if (!has(revenue, operatingCost, fixedShare) || revenue <= 0) return null;
  const fixed = operatingCost * fixedShare, variable = operatingCost - fixed;
  const contribution = revenue - variable, cmr = contribution / revenue, ebit = contribution - fixed;
  const bep = cmr > 0 ? fixed / cmr : null;
  const dol = ebit > 0 ? contribution / ebit : null, dfl = ebit > 0 && has(interest) && ebit > interest ? ebit / (ebit - interest) : null;
  return { fixed, variable, contribution, cmr, ebit, bep, safety: bep == null ? null : 1 - bep / revenue, dol, dfl, dcl: mul(dol, dfl) };
}

// ---------- 자본비용 ----------
export const capm = (rf, beta, mrp) => (has(rf, beta, mrp) ? rf + beta * mrp : null);
export function wacc({ equity, debt, ke, kd, tax }) {
  if (!has(equity, debt, ke, kd, tax) || equity + debt <= 0) return null;
  const v = equity + debt;
  return (equity / v) * ke + (debt / v) * kd * (1 - tax);
}

// ---------- 가치평가 ----------
/** 현재값에서 출발해 n년째에 목표값에 닿도록 같은 폭으로 옮겨 간다(1년차부터). */
export const path = (from, to, n) => Array.from({ length: n }, (_, i) => (has(from, to) ? from + ((to - from) * (i + 1)) / n : null));

/**
 * 잉여현금흐름 할인. FCF = NOPAT + 상각비 − 자본지출 − 순운전자본 증가
 * a: { revenue, growth[], margin[], tax, da[], capex[], nwc, wacc, g, netDebt, minority, shares, fixedAssets } (da·capex·nwc는 매출 대비)
 * 영구구간의 순투자는 '그때의 고정자산(유·무형자산) × g'다. 자산이 g로 크는 데 꼭 필요한 만큼이다. 고정자산을 모르면 다른 공식으로 바꾸지 않고 멈춘다.
 */
export function dcf(a) {
  if (!has(a.revenue, a.tax, a.nwc, a.wacc, a.g, a.netDebt, a.minority, a.shares, a.fixedAssets) || a.shares <= 0) return { error: '입력이 비어 있습니다.' };
  if (![...a.growth, ...a.margin, ...a.da, ...a.capex].every((v) => has(v))) return { error: '입력이 비어 있습니다.' };
  if (a.wacc <= a.g) return { error: '할인율이 영구성장률보다 커야 계산할 수 있습니다.' };
  const rows = [];
  let rev = a.revenue, pvSum = 0, fixed = a.fixedAssets;
  a.growth.forEach((gr, i) => {
    const prev = rev; rev = prev * (1 + gr);
    const nopat = rev * a.margin[i] * (1 - a.tax), da = rev * a.da[i], capex = rev * a.capex[i], dNwc = (rev - prev) * a.nwc;
    const fcf = nopat + da - capex - dNwc, pv = fcf / (1 + a.wacc) ** (i + 1);
    fixed += capex - da;
    pvSum += pv; rows.push({ year: i + 1, revenue: rev, operatingProfit: rev * a.margin[i], nopat, da, capex, dNwc, fcf, pv });
  });
  // 영구구간은 마지막 해 매출을 g만큼 키우고 같은 구조로 다시 계산한다(운전자본 증가가 g에 맞게 바뀐다).
  const n = rows.length, tRev = rev * (1 + a.g);
  if (fixed < 0) return { error: '투자가 상각비보다 적게 이어져 고정자산이 0 아래로 내려갑니다. 투자 비중을 올려 주세요.' };
  const tNet = fixed * a.g;
  const tFcf = tRev * a.margin[n - 1] * (1 - a.tax) - tNet - (tRev - rev) * a.nwc;
  const tv = tFcf / (a.wacc - a.g), pvTv = tv / (1 + a.wacc) ** n;
  const ev = pvSum + pvTv, equity = ev - a.netDebt - a.minority;
  return { rows, pvSum, tFcf, tNet, tv, pvTv, ev, equity, perShare: (equity * 1e6) / a.shares, tvShare: ev > 0 ? pvTv / ev : null };
}

/** 단조 함수 f의 근을 이분법으로 찾는다. 구간 안에 없으면 null. */
export function solve(f, lo, hi) {
  let a = f(lo), b = f(hi);
  if (!has(a, b) || a * b > 0) return null;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2, v = f(m); if (v * a > 0) { lo = m; a = v; } else hi = m; }
  return (lo + hi) / 2;
}

/** 초과이익모형: V = BV₀ + Σ(ROE_t − r_e)·BV_{t−1}/(1+r_e)^t. 예측 구간 뒤 초과이익은 0으로 둔다. */
export function rim({ bookValue, roe, payout, ke, shares }) {
  if (!has(bookValue, payout, ke, shares) || !roe.every((v) => has(v)) || shares <= 0) return null;
  let bv = bookValue, value = bookValue;
  const rows = roe.map((r, i) => {
    const open = bv, income = open * r, excess = (r - ke) * open, pv = excess / (1 + ke) ** (i + 1);
    value += pv; bv = open + income * (1 - (income > 0 ? payout : 0));
    return { year: i + 1, open, roe: r, income, excess, pv };
  });
  return { rows, value, perShare: (value * 1e6) / shares };
}

/** 시가총액(백만원)과 배수. 자기주식은 뺀 유통주식수를 쓴다. 우선주가 있는데 가격이 없으면 보통주만 세고 prefMissing으로 알린다. */
export function multiples({ price, prefPrice, common, pref, earnings, book, revenue, ebitda, netDebt, minority }) {
  const marketCap = has(price, common, pref) ? (price * common + orZero(prefPrice) * pref) / 1e6 : null;
  const ev = has(marketCap, netDebt) ? add(marketCap, netDebt, minority) : null;
  const pos = (a, b) => (b > 0 ? div(a, b) : null);
  return { marketCap, prefMissing: pref > 0 && !has(prefPrice), ev, per: pos(marketCap, earnings), pbr: pos(marketCap, book), psr: pos(marketCap, revenue), evEbitda: pos(ev, ebitda) };
}

// ---------- 주가 위험 ----------
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
/** 표본 표준편차 (n−1) */
export const stdev = (v) => { if (v.length < 2) return null; const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1)); };
/** 단순수익률. 가격이 n개면 n−1개가 나온다. */
export const returns = (prices) => prices.slice(1).map((p, i) => p / prices[i] - 1);
/** 분위수. 사이 값은 직선으로 잇는다(numpy percentile과 같은 방식). */
export function quantile(v, q) {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b), k = (s.length - 1) * q, i = Math.floor(k);
  return s[i] + (k - i) * ((s[i + 1] ?? s[i]) - s[i]);
}
/** 역사적 VaR와 CVaR. 손실을 양수로 적는다. */
export function valueAtRisk(r, level = 0.95) {
  const q = quantile(r, 1 - level);
  return q == null ? null : { var: -q, cvar: -mean(r.filter((x) => x <= q)) };
}
/** 그때까지의 최고가에서 얼마나 내려와 있는지. mdd는 그 가운데 가장 깊은 값이고 peak·trough는 그 고점과 저점의 자리다. */
export function drawdown(prices) {
  let top = 0, mdd = 0, peak = 0, trough = 0;
  const path = prices.map((p, i) => { if (p > prices[top]) top = i; const d = p / prices[top] - 1; if (d < mdd) { mdd = d; peak = top; trough = i; } return d; });
  return { path, mdd, peak, trough };
}
/** 95% 신뢰구간에 쓰는 t값. 자유도 30 이상에서 소수 셋째 자리까지 맞는 근사식이다. */
export const t95 = (df) => { const z = 1.959964; return z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2); };
/** 시장수익률(x)에 주식수익률(y)을 회귀한다. 표준오차는 이분산에 강건한 White 방식(HC1)이다. 관측치가 30개에 못 미치면 null. */
export function regress(x, y) {
  const n = x.length;
  if (n < 30 || y.length !== n) return null;
  const mx = mean(x), my = mean(y), sxx = x.reduce((s, v) => s + (v - mx) ** 2, 0);
  if (!(sxx > 0)) return null;
  const b = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / sxx, e = x.map((v, i) => y[i] - my - b * (v - mx));
  const se = Math.sqrt((x.reduce((s, v, i) => s + ((v - mx) * e[i]) ** 2, 0) * n) / (n - 2)) / sxx, half = t95(n - 2) * se;
  return { n, b, se, lo: b - half, hi: b + half, r2: 1 - e.reduce((s, v) => s + v * v, 0) / y.reduce((s, v) => s + (v - my) ** 2, 0) };
}
/** 수정베타: 과거 베타를 시장 평균 1 쪽으로 3분의 1 당긴다. */
export const adjustBeta = (b) => (has(b) ? (b * 2 + 1) / 3 : null);
