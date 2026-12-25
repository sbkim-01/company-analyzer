import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as c from '../src/calc.js';
import { betaRange, buildModel, costOfCapital, scenario, valueWith } from '../src/model.js';
import { riskOf } from '../tools/risk.mjs';

const near = (a, b, tol = 1e-9) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= tol, `${a} ≠ ${b}`);

test('분위수는 numpy percentile과 같고 VaR는 손실을 양수로 적는다', () => {
  near(c.quantile([4, 1, 3, 2], 0.05), 1.15);
  const r = Array.from({ length: 100 }, (_, i) => (i - 50) / 100), v = c.valueAtRisk(r);
  near(v.var, 0.4505); near(v.cvar, 0.48); assert.ok(v.cvar >= v.var);
});

test('최대낙폭: 고점과 저점의 자리까지 찾는다', () => {
  const d = c.drawdown([100, 120, 90, 110, 130, 117]);
  near(d.mdd, -0.25); assert.deepEqual([d.peak, d.trough], [1, 2]); near(d.path.at(-1), -0.1);
  assert.equal(c.drawdown([1, 2, 3]).mdd, 0);
});

test('t값: 표에 있는 값과 맞는다', () => { near(c.t95(30), 2.0423, 5e-4); near(c.t95(46), 2.0129, 5e-4); near(c.t95(58), 2.0017, 5e-4); });

test('회귀: 완전한 직선이면 기울기가 맞고 오차가 0이다', () => {
  const x = Array.from({ length: 40 }, (_, i) => Math.sin(i) / 20), r = c.regress(x, x.map((v) => 0.001 + 1.3 * v));
  near(r.b, 1.3); near(r.se, 0, 1e-12); near(r.r2, 1);
  assert.equal(c.regress(x.slice(0, 29), x.slice(0, 29)), null);
});

test('회귀: White 표준오차가 행렬식으로 구한 값과 같다', () => {
  const n = 40, x = Array.from({ length: n }, (_, i) => Math.sin(i * 1.7)), y = x.map((v, i) => 0.8 * v + Math.cos(i * 2.3) * (0.1 + Math.abs(v))), r = c.regress(x, y);
  // (X'X)⁻¹ X'diag(e²)X (X'X)⁻¹ · n/(n−2)
  const s = (f) => x.reduce((t, v, i) => t + f(v, y[i], i), 0), sx = s((v) => v), sxx = s((v) => v * v), det = n * sxx - sx * sx;
  const b = (n * s((v, w) => v * w) - sx * s((v, w) => w)) / det, a = (s((v, w) => w) - b * sx) / n, g = (v) => (n * v - sx) / det;
  near(r.b, b); near(r.se, Math.sqrt((s((v, w) => (g(v) * (w - a - b * v)) ** 2) * n) / (n - 2)));
});

test('주가 기록이 짧으면 1년 위험을 내지 않는다', () => {
  const m = new Map(Array.from({ length: 100 }, (_, i) => [new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), 100 + (i % 7)]));
  assert.equal(riskOf(m, m, '코스피'), null);
});

test('저장된 21곳: 값의 범위와 그래프가 서로 맞는다', () => {
  const all = Object.entries(JSON.parse(readFileSync(new URL('../data/risk.json', import.meta.url), 'utf8')));
  assert.ok(all.length >= 21);
  for (const [t, k] of all) {
    near(Math.min(...k.weekly.map((w) => w[1])), k.mdd, 1e-9); near(Math.min(...k.weekly.map((w) => w[2])), k.indexMdd, 1e-9);
    assert.ok(k.peak < k.trough && k.cvar95 >= k.var95 && k.vol > 0 && k.beta.lo < k.beta.b && k.beta.b < k.beta.hi, t);
    assert.equal(k.weekly.at(-1)[0], k.to);
  }
});

test('베타 범위: 베타가 높을수록 할인율이 높고 주당 가치는 낮다', () => {
  const read = (p) => JSON.parse(readFileSync(new URL(`../data/${p}`, import.meta.url), 'utf8')), co = { ...read('samsung.json'), risk: read('risk.json')['005930'] };
  const m = buildModel(co), s = { ...co.assumptions, ...scenario(m, 'mid') }, [lo, est, hi] = betaRange(m, s);
  assert.ok(lo.wacc < est.wacc && est.wacc < hi.wacc && lo.perShare > est.perShare && est.perShare > hi.perShare);
  near(est.beta, (2 * co.risk.beta.b + 1) / 3); near(est.perShare, valueWith(m, { ...s, beta: est.beta }).perShare); near(est.wacc, costOfCapital(m, { ...s, beta: est.beta }).wacc);
  assert.equal(betaRange(buildModel(read('samsung.json')), s), null);
});
