import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { editsFrom, applyEdits, putEdit, cleanEdits } from '../src/saved.js';
import * as m from '../src/model.js';

const J = (p) => JSON.parse(readFileSync(new URL(`../data/${p}`, import.meta.url), 'utf8'));
const samsung = J('samsung.json'), amore = J('dart/090430.json'), legacy = J('legacy.json');
const keys = { row: ['revenue', 'operatingProfit', 'ppe', 'currentPortionLTD', 'longTermBorrowings', 'shortTermInstruments', 'dividendsReceived'], market: ['price', 'pref', 'prefPrice', 'common', 'otherFinancial', 'otherDebtLike', 'postBalanceOutflow', 'dilutive'] };
/** 고치기 전 버전이 통째로 저장하던 모양을 되살린다. */
const oldCopy = (c) => { const o = structuredClone(c); for (const [path, v] of Object.entries(legacy[c.name])) { const i = path.lastIndexOf('.'), at = path.slice(0, i), row = at.startsWith('periods.') ? o.periods.find((p) => p.label === at.slice(8)) : o[at]; row[path.slice(i + 1)] = v; } return o; };

test('예전 저장본: 사용자가 고친 칸은 남기고, 잘못 읽었던 숫자는 새 숫자로 바꾼다', () => {
  const old = oldCopy(amore); assert.equal(old.market.pref, 0);
  old.market.price += 100; old.latest.revenue = 5000000; delete old.market.priceDate;
  const r = editsFrom(old, amore, keys, legacy[amore.name]);
  assert.deepEqual(Object.keys(r.edits).sort(), ['latest.revenue', 'market.price']); assert.ok(r.replaced > 10);
  const { company, stale } = applyEdits(amore, r.edits);
  assert.equal(company.market.pref, 10557129); assert.equal(company.market.price, amore.market.price + 100); assert.equal(company.market.priceDate, undefined); assert.equal(company.latest.revenue, 5000000);
  assert.deepEqual(stale, []); assert.equal(amore.market.priceDate != null, true); // 기본 자료는 건드리지 않는다
});
test('예전 저장본: 고친 칸이 잘못 읽었던 칸이어도 사용자의 값을 지키고, 연도가 다르면 짝짓지 않는다', () => {
  const old = oldCopy(amore); old.market.pref = 123; old.latest.ppe = null;
  const r = editsFrom(old, amore, keys, legacy[amore.name]);
  assert.deepEqual(r.edits['market.pref'], { v: 123, was: 10557129 }); assert.deepEqual(r.edits['latest.ppe'], { v: null, was: amore.latest.ppe });
  const other = structuredClone(amore); other.periods.pop(); assert.equal(editsFrom(other, amore, keys), null);
  const lacking = structuredClone(amore); delete lacking.latest.ppe; assert.deepEqual(editsFrom(lacking, amore, keys).edits, {}); // 없는 칸은 비운 것이 아니다
});
test('고친 칸만 저장하면 나중에 바뀐 기본 숫자가 반영되고, 고친 칸의 원래 숫자가 바뀌면 알린다', () => {
  let e = putEdit(undefined, samsung, 'latest.revenue', 1); e = putEdit(e, samsung, 'periods.2025.ppe', 2);
  const next = structuredClone(samsung); next.latest.revenue += 5; next.latest.ppe = 777;
  const { company, stale } = applyEdits(next, e);
  assert.equal(company.latest.revenue, 1); assert.equal(company.latest.ppe, 777); assert.deepEqual(stale, ['latest.revenue']);
  assert.deepEqual(putEdit(putEdit({}, samsung, 'latest.ppe', 5), samsung, 'latest.ppe', samsung.latest.ppe), {}); // 원래 숫자로 돌아오면 기록을 지운다
  assert.deepEqual(applyEdits(samsung, { 'periods.1999.ppe': { v: 1, was: 2 } }).stale, ['periods.1999.ppe']);
  assert.deepEqual(cleanEdits({ 'market.price': { v: 'x' }, 'market.__proto__': { v: 1 }, 'latest.revenue': { v: 3 }, 'sources.url': { v: 1 } }, keys), { 'latest.revenue': { v: 3, was: null } });
});
test('평가에서 뺀 항목은 0으로 계산해 알리고, 모르는 항목은 계산을 멈춘다', () => {
  for (const k of Object.keys(m.ADJUST)) {
    const c = structuredClone(samsung); c.market[k] = null;
    const run = () => { const x = m.buildModel(c); return m.impliedMargin(x, { ...c.assumptions, ...m.scenario(x, 'mid') }); };
    assert.equal(run(), null, k); assert.deepEqual(m.leftOut(c), []);
    c.market.excluded = [k]; assert.ok(run() > 0, k); assert.deepEqual(m.leftOut(c), [m.ADJUST[k]]);
    c.market[k] = 0; assert.deepEqual(m.leftOut(c), []);
  }
});
test('저장된 21곳: 비어 있는 조정 항목은 모두 평가에서 뺀 것으로 표시돼 있다', () => {
  for (const c of [samsung, J('hynix.json'), ...readdirSync(new URL('../data/dart/', import.meta.url)).map((f) => J(`dart/${f}`))]) for (const k of Object.keys(m.ADJUST)) assert.ok(c.market[k] != null || c.market.excluded?.includes(k), `${c.name} ${k}`);
});
const all = [samsung, J('hynix.json'), ...readdirSync(new URL('../data/dart/', import.meta.url)).map((f) => J(`dart/${f}`))];
const at = (c, k = 'mid') => { const x = m.buildModel(c); return { x, s: { ...c.assumptions, ...m.scenario(x, k) } }; };
const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} ≠ ${b}`);
test('21곳 세 시나리오: 역산한 이익률을 넣으면 주당 가치가 주가와 같고, 주주 몫은 시가총액 + 임직원에게 줄 주식의 값이다', () => {
  for (const c of all) for (const k of ['down', 'mid', 'keep']) {
    const { x, s } = at(c, k), v = m.valueWith(x, s, { margin: m.impliedMargin(x, s) }), missing = x.prefBasis === 'equal' ? c.market.pref : 0;
    close(v.perShare, c.market.price, 1); close(v.equity / (x.mult.marketCap + ((x.extra + missing) * c.market.price) / 1e6), 1, 1e-5);
  }
});
test('우선주 기준: 없으면 그대로, 가격이 있으면 시장 가격 비율, 가격이나 주가가 없으면 보통주와 같은 값', () => {
  const basis = (c) => m.buildModel(c).prefBasis, hy = at(all[1]);
  assert.equal(hy.x.prefBasis, 'none'); assert.equal(hy.x.diluted, hy.x.dilutedEqual); assert.equal(m.impliedEqualPref(hy.x, hy.s), null);
  const a = at(amore); assert.equal(a.x.prefBasis, 'market'); close(a.x.units, amore.market.common + (amore.market.pref * amore.market.prefPrice) / amore.market.price, 1e-6); assert.ok(m.impliedMargin(a.x, a.s) < m.impliedEqualPref(a.x, a.s));
  const mobis = J('dart/012330.json'); assert.equal(basis(mobis), 'equal'); assert.equal(m.buildModel(mobis).diluted, mobis.market.common + mobis.market.pref);
  assert.equal(basis({ ...amore, market: { ...amore.market, price: null } }), 'equal');
  const same = structuredClone(amore); same.market.prefPrice = same.market.price; const y = at(same); close(m.impliedMargin(y.x, y.s), m.impliedEqualPref(y.x, y.s), 1e-9);
});
test('자기 PER로 되돌린 주당 가치가 주가와 같다 (비교 기업 PER도 같은 주식 수로 나눈다)', () => {
  for (const c of all) { const { x } = at(c); if (x.mult.per && x.prefBasis !== 'equal') close((x.mult.per * x.earnings * 1e6) / x.units, c.market.price, 1e-3); }
});
