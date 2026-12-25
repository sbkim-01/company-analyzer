import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../src/calc.js';

const near = (a, b, tol = 1e-6) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test('교안 예제: CAPM과 WACC', () => {
  near(c.capm(0.06, 2.15, 0.04), 0.146);
  near(c.capm(0.04, 1.5, 0.08), 0.16);
  near(c.wacc({ debt: 40, equity: 60, kd: 0.05, tax: 0.2, ke: 0.115 }), 0.085);
  near(c.wacc({ debt: 30, equity: 70, kd: 0.06, tax: 0.25, ke: 0.12 }), 0.0975);
  near(c.wacc({ debt: 500, equity: 1140, kd: 0.06, tax: 0.24, ke: 0.1133333 }), 0.092683, 1e-5);
});

test('경로: 1년차부터 움직여 마지막 해에 목표에 닿는다', () => assert.deepEqual(c.path(0, 10, 5), [2, 4, 6, 8, 10]));

test('교안 예제(5주차): 재무제표 재구성과 ROE 분해', () => {
  const y = { revenue: 3520, operatingProfit: 210, pretaxIncome: 180, incomeTax: 54, netIncome: 126, shortTermBorrowings: 400, currentPortionLTD: 0, debentures: 0, longTermBorrowings: 0, cash: 0, shortTermInstruments: 0, shortTermFinancialAssets: 0, totalEquity: 930 };
  const r = c.ratios(y, y, 0.25);
  near(r.nopat, 147); near(r.ic, 1330); near(r.roic, 0.110526, 1e-6); near(r.roe, 0.135484, 1e-6);
  near(r.leverageEffect, 0.024958, 1e-6); near(r.afterTaxFinancing / r.netDebt, 0.0525);
});

test('교안 예제(13주차): Altman 가중치와 K1', () => {
  const y = { totalAssets: 1000, currentAssets: 350, currentLiabilities: 150, totalLiabilities: 500, totalEquity: 500, retainedEarnings: 100, revenue: 1200, operatingProfit: 80 };
  const d = c.distress(y, 500);
  near(d.z, 1.2 * 0.2 + 1.4 * 0.1 + 3.3 * 0.08 + 0.6 * 1 + 1.2); near(d.k1, -4.1394, 1e-4);
});

test('손익분기점: 정의 관계가 성립한다', () => {
  const b = c.breakEven({ revenue: 100, operatingCost: 80, fixedShare: 0.25, interest: 4 });
  near(b.fixed, 20); near(b.contribution, 40); near(b.dol, 2); near(b.dfl, 1.25); near(b.dcl, 2.5); near(b.bep, 50); near(b.safety, 0.5);
  assert.equal(c.breakEven({ revenue: 100, operatingCost: 120, fixedShare: 0.5 }).dol, null);
});

test('듀폰 세 요소의 곱은 ROE와 같다', () => {
  const p = { revenue: 90, netIncome: 8, totalAssets: 180, totalEquity: 100 }, y = { revenue: 100, netIncome: 10, totalAssets: 220, totalEquity: 120 };
  const r = c.ratios(y, p, 0.25);
  near(r.netMargin * r.assetTurnover * r.equityMultiplier, r.roe, 1e-12);
});

test('세율이 비정상이면 법정세율로 바꾸고 표시한다', () => {
  assert.deepEqual(c.effectiveTax({ pretaxIncome: 100, incomeTax: -40 }, 0.25), { rate: 0.25, substituted: true, raw: -0.4 });
  assert.equal(c.effectiveTax({ pretaxIncome: 100, incomeTax: 20 }, 0.25).substituted, false);
  assert.equal(c.effectiveTax({ pretaxIncome: -100, incomeTax: -20 }, 0.25).substituted, true);
});

const flat = (n, v) => Array(n).fill(v);
const base = { revenue: 1000, growth: flat(5, 0.03), margin: flat(5, 0.2), tax: 0.25, da: flat(5, 0.1), capex: flat(5, 0.12), nwc: 0.1, wacc: 0.09, g: 0.03, netDebt: -50, minority: 10, shares: 1e6, fixedAssets: 1030 * 0.02 / 0.03 }; // 고정자산도 매출처럼 3%씩 큰다
test('DCF: 모든 해가 g로 크면 영구성장 공식과 같다', () => {
  const r = c.dcf(base), fcf1 = 1030 * (0.15 + 0.1 - 0.12) - 30 * 0.1;
  near(r.ev, fcf1 / (0.09 - 0.03), 1e-6); near(r.equity, r.ev + 50 - 10, 1e-9); near(r.perShare, r.equity, 1e-9);
});
test('DCF: 할인율이 성장률 이하이면 계산하지 않는다', () => { assert.ok(c.dcf({ ...base, wacc: 0.03 }).error); assert.ok(c.dcf({ ...base, revenue: null }).error); });
test('DCF: 할인율이 오르면 가치가 내려간다', () => assert.ok(c.dcf({ ...base, wacc: 0.1 }).perShare < c.dcf(base).perShare));

test('역산: 찾은 이익률을 넣으면 주가가 나온다', () => {
  const f = (m) => c.dcf({ ...base, margin: flat(5, m) }).perShare - 3000, m = c.solve(f, 0, 1);
  near(f(m), 0, 1e-3); assert.equal(c.solve((x) => x + 5, 0, 1), null);
});

test('RIM: ROE가 요구수익률과 같으면 가치는 장부가다', () => {
  near(c.rim({ bookValue: 100, roe: flat(5, 0.1), payout: 0.3, ke: 0.1, shares: 1e6 }).value, 100);
  assert.ok(c.rim({ bookValue: 100, roe: flat(5, 0.15), payout: 0.3, ke: 0.1, shares: 1e6 }).value > 100);
});

test('자료가 비면 0이 아니라 null이다', () => {
  const r = c.ratios({ revenue: 100 }, null, 0.25);
  for (const k of ['roe', 'currentRatio', 'ccc', 'fcf', 'newCfo', 'revenueGrowth']) assert.equal(r[k], null, k);
  assert.ok(Object.entries(r).every(([, v]) => typeof v !== 'number' || Number.isFinite(v)));
});

import { readFileSync } from 'node:fs';
import * as m from '../src/model.js';
import { josa, jo } from '../src/format.js';
const samsung = JSON.parse(readFileSync(new URL('../data/samsung.json', import.meta.url), 'utf8'));

test('삼성전자: 공시 합계가 모두 맞고, 2021년 현금전환주기가 수업 자료의 101.88일과 같다', () => {
  const model = m.buildModel(samsung);
  assert.ok(model.periods.every((p) => p.checks.every((c) => c.status === 'ok')));
  near(model.periods[1].r.ccc, 101.88, 0.01);
});
test('삼성전자: 역산한 이익률을 넣으면 현재 주가가 나오고, 시나리오 순서가 맞다', () => {
  const model = m.buildModel(samsung), s = (k) => ({ ...samsung.assumptions, ...m.scenario(model, k) }), im = m.impliedMargin(model, s('mid'));
  near(m.valueWith(model, s('mid'), { margin: im }).perShare, samsung.market.price, 0.5);
  const [a, b, c] = ['down', 'mid', 'keep'].map((k) => m.valueWith(model, s(k)).perShare);
  assert.ok(a < b && b < c);
});
test('빈 회사 자료로도 멈추지 않는다', () => {
  const model = m.buildModel({ name: 'x', periods: [{ label: '2025' }], market: {}, assumptions: samsung.assumptions });
  assert.equal(m.impliedMargin(model, { ...samsung.assumptions, ...m.scenario(model, 'mid') }), null);
});
test('조사', () => { assert.equal(josa(jo(201e6, 0), '이', '가'), '201조가'); assert.equal(josa('500억', '을', '를'), '500억을'); });
test('DCF: 고정자산을 주면 영구구간 순투자는 고정자산 × g다', () => {
  const r = c.dcf({ ...base, growth: flat(5, 0), g: 0.02, fixedAssets: 500 }); // 매출 1000 고정, 순투자 매년 20
  near(r.tNet, (500 + 5 * 20) * 0.02, 1e-9); near(r.tFcf, 1020 * 0.15 - 12 - 2, 1e-9);
});
test('자본잠식이면 적자가 양의 ROE로 뒤집히지 않는다', () => {
  const y = { netIncome: -55, totalEquity: -35, totalAssets: 65, revenue: 70 };
  assert.equal(c.ratios(y, { ...y, totalEquity: 20 }, 0.25).roe, null);
});
const hynix = JSON.parse(readFileSync(new URL('../data/hynix.json', import.meta.url), 'utf8'));
test('SK하이닉스: 공시 합계가 모두 맞고, 역산한 이익률이 현재 주가로 돌아온다', () => {
  const model = m.buildModel(hynix), s = { ...hynix.assumptions, ...m.scenario(model, 'mid') };
  assert.ok(model.periods.every((p) => p.checks.every((c) => c.status === 'ok')));
  near(m.valueWith(model, s, { margin: m.impliedMargin(model, s) }).perShare, hynix.market.price, 5);
});
test('두 회사 자료의 항목 구성이 같다', () => {
  for (const pick of [(c) => c.latest, (c) => c.latestPrev, (c) => c.periods[0], (c) => c.assumptions]) assert.deepEqual(Object.keys(pick(hynix)).sort(), Object.keys(pick(samsung)).sort());
});
test('DCF: 고정자산이나 비지배지분을 모르면 다른 공식으로 바꾸지 않고 멈춘다', () => {
  for (const k of ['fixedAssets', 'minority']) assert.ok(c.dcf({ ...base, [k]: null }).error, k);
  assert.ok(c.dcf({ ...base, fixedAssets: 10, capex: flat(5, 0) }).error);
  const co = structuredClone(samsung); co.latest.ppe = null;
  const model = m.buildModel(co), s = { ...co.assumptions, ...m.scenario(model, 'mid') };
  assert.ok(m.valueWith(model, s).error); assert.equal(m.impliedMargin(model, s), null);
});
test('빈칸은 0이 아니다: 하나라도 모르면 그 합계를 내지 않는다', () => {
  const y = { ...samsung.latest }, p = samsung.latestPrev, r = (k) => c.ratios({ ...y, [k]: null }, p, 0.275);
  assert.equal(r('debentures').debt, null); assert.equal(r('shortTermInstruments').netDebt, null); assert.equal(r('amortisation').da, null);
  assert.equal(r('capexIntangible').fcf, null); assert.equal(r('dividendsReceived').newCfo, null);
  const b = c.breakEven({ revenue: 100, operatingCost: 80, fixedShare: 0.25, interest: null });
  assert.equal(b.dfl, null); assert.equal(b.dcl, null); near(b.dol, 2);
  const mk = { price: 100, common: 1e6, pref: 1e6, prefPrice: null };
  assert.equal(c.multiples(mk).prefMissing, true); near(c.multiples(mk).marketCap, 100); assert.equal(c.multiples({ ...mk, pref: null }).marketCap, null);
});
test('분기 합계와 최근 4분기가 다르면 차이를 알리고 고치지 않는다', () => {
  const q = [10, 20, 30, 40].map((v) => ({ revenue: v * 100, operatingProfit: v, netIncome: v })), co = { quarters: q, latest: { revenue: 10003, operatingProfit: 125, netIncome: null } };
  const g = m.quarterGaps(co);
  assert.deepEqual(g.map((x) => [x.key, x.gap]), [['operatingProfit', -25]]); near(g[0].pct, -0.2); assert.equal(co.latest.operatingProfit, 125);
  assert.deepEqual(m.quarterGaps(samsung), []); assert.deepEqual(m.quarterGaps(hynix), []);
});
test('직접 넣은 주가에 예전 종가 날짜를 다시 붙이지 않는다', () => {
  const base1 = { price: 183700, priceDate: '2026-12-24', postBalanceNote: '배당' };
  assert.deepEqual(m.savedMarket({ price: 100000 }, base1, ['price']), { price: 100000, postBalanceNote: '배당' });
  assert.equal(m.savedMarket({ price: 183700, priceDate: '2026-12-24' }, base1, ['price']).priceDate, '2026-12-24');
});
