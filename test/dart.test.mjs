import test from 'node:test';
import assert from 'node:assert/strict';
import { readStatement, fillFromNotes, noteTables, usesLumpedDebt, addLumpedDebt, isDebt, settleCombined } from '../tools/dart.mjs';
import { trailing, shareClasses } from '../tools/add.mjs';
import { breakEven } from '../src/calc.js';
import { buildModel } from '../src/model.js';
import { readFileSync, readdirSync } from 'node:fs';
import { beta } from '../tools/quote.mjs';

const COL = { flow: ['thstrm_add_amount', 'thstrm_amount'], stock: ['thstrm_amount'] };
const row = (sj_div, account_nm, 백만, account_id = '-표준계정코드 미사용-') => ({ sj_div, account_nm, account_id, thstrm_amount: String(백만 * 1e6) });
const sheet = (short, long) => [
  row('BS', '유동자산', 100), row('BS', '현금및현금성자산', 60), row('BS', '재고자산', 40), row('BS', '비유동자산', 200), row('BS', '유형자산', 200), row('BS', '매각예정자산', 10), row('BS', '자산총계', 310),
  row('BS', '유동부채', 50), ...short, row('BS', '비유동부채', 80), ...long, row('BS', '부채총계', 130), row('BS', '자본총계', 180),
];
const income = (tax, net) => [row('IS', '매출액', 1000), row('IS', '매출원가', 600), row('IS', '매출총이익', 400), row('IS', '판매비와관리비', 300), row('IS', '기타영업수익', 25), row('IS', '영업이익', 125), row('IS', '법인세비용차감전순이익', 120), row('IS', '법인세비용', tax), row('IS', '중단영업이익(손실)', -15), row('IS', '당기순이익', net)];

test('표준계정이 없어도 이름으로 읽고, 차입금을 네 칸으로 나눈다', () => {
  const { y } = readStatement([...sheet([row('BS', '단기차입금', 20), row('BS', '유동성장기부채', 5), row('BS', '매입채무', 25)], [row('BS', '사채', 50), row('BS', '장기차입금', 20), row('BS', '비유동리스부채', 10)]), ...income(30, 75)], COL);
  assert.deepEqual([y.shortTermBorrowings, y.currentPortionLTD, y.debentures, y.longTermBorrowings], [20, 5, 50, 30]);
  assert.deepEqual([y.heldAssets, y.otherOperating, y.discontinued], [10, 25, -15]);
});
test('법인세를 음수로 적은 회사는 부호를 바로잡고, 설명되지 않는 차이는 남긴다', () => {
  assert.equal(readStatement([...sheet([], []), ...income(-30, 75)], COL).y.incomeTax, 30);
  assert.equal(readStatement([...sheet([], []), ...income(30, 60)], COL).y.discontinued, 0);
});
test('금융부채로 묶은 차입금은 이자가 붙을 때만 차입금으로 본다', () => {
  const { y } = readStatement([...sheet([row('BS', '기타유동금융부채', 30)], [row('BS', '기타비유동금융부채', 70)]), ...income(30, 75)], COL);
  assert.equal(usesLumpedDebt({ ...y, interestExpense: 0.5 }), false);
  assert.equal(usesLumpedDebt({ ...y, interestExpense: 4 }), true);
  addLumpedDebt(y); assert.equal(y.shortTermBorrowings + y.longTermBorrowings, 100);
});
test('주석은 본문 합계와 같은 열에서만, 단위를 맞춰 읽는다', () => {
  const t = (vals) => `<TABLE>${vals.map((r) => `<TR>${r.map((c) => `<TD>${c}</TD>`).join('')}</TR>`).join('')}</TABLE>`;
  const xml = t([['당기순이익', '1,000', '9'], ['법인세비용', '77,000', '5'], ['감가상각비', '1', '2']]) + t([['당기순이익', '75,000', '60,000'], ['법인세비용 조정', '30,000', '20,000'], ['감가상각비에 대한 조정', '40,000', '39,000'], ['사용권자산감가상각비', '2,000', '1,000'], ['무형자산상각비', '3,000', '2,000'], ['이자비용', '(4,000)', '1,000']]);
  const y = fillFromNotes({ incomeTax: 30, netIncome: 75, depreciation: null, amortisation: null, interestExpense: null, interestIncome: null }, noteTables(xml));
  assert.deepEqual([y.depreciation, y.amortisation, y.interestExpense], [42, 3, 4]);
});
test('최근 4분기는 세 값이 모두 있을 때만 계산한다', () => {
  const r = trailing({ revenue: 100, cfo: 10 }, { revenue: 90, cfo: null }, { revenue: 70, cfo: 5 });
  assert.equal(r.revenue, 120); assert.equal(r.cfo, null);
});
test('지수보다 두 배로 움직이는 주식의 베타는 2', () => {
  const idx = new Map(), st = new Map(); let a = 100, b = 100;
  for (let i = 0; i < 40; i++) { const r = Math.sin(i) / 50; a *= 1 + r; b *= 1 + 2 * r; idx.set(`d${i}`, a); st.set(`d${i}`, b); }
  assert.ok(Math.abs(beta(st, idx, 1) - 2) < 1e-9);
});
test('유동성이라는 말만으로 차입금이 되지 않는다 (실제 공시 계정)', () => {
  const debt = [['유동성장기부채및단기차입금', 'ifrs-full_CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings'], ['유동성장기채무', 'ifrs-full_CurrentPortionOfLongtermBorrowings'], ['리스유동부채', 'ifrs-full_CurrentLeaseLiabilities'], ['차입금', 'ifrs-full_PaymentsOfIncomeTaxesPayable'], ['사채및차입금', 'dart_OtherNoncurrentFinancialLiabilities'], ['유동성장기부채', '-표준계정코드 미사용-']];
  const other = [['유동성판매보증충당부채', 'dart_CurrentProvisionsForProductWarranties'], ['유동성충당부채', 'ifrs-full_CurrentProvisions'], ['유동성파생상품부채', 'ifrs-full_CurrentDerivativeFinancialLiabilities'], ['유동성당기손익-공정가치측정금융부채', 'ifrs-full_CurrentFinancialLiabilitiesAtFairValueThroughProfitOrLoss'], ['유동성장기미지급금', 'dart_CurrentPortionOfLongtermOtherPayables'], ['유동성파생금융부채', '-표준계정코드 미사용-']];
  for (const [account_nm, account_id] of debt) assert.equal(isDebt({ account_nm, account_id }), true, account_nm);
  for (const [account_nm, account_id] of other) assert.equal(isDebt({ account_nm, account_id }), false, account_nm);
  const { y } = readStatement([...sheet([row('BS', '유동성리스부채', 20), row('BS', '유동성판매보증충당부채', 30)], [row('BS', '장기차입금', 80)]), ...income(30, 75)], COL);
  assert.deepEqual([y.shortTermBorrowings, y.currentPortionLTD, y.debentures, y.longTermBorrowings], [0, 20, 0, 80]);
});
test('읽지 못한 줄이 있으면 없는 항목을 0으로 채우지 않는다', () => {
  const full = readStatement([...sheet([row('BS', '단기차입금', 50)], [row('BS', '장기차입금', 80)]), ...income(30, 75)], COL).y, part = readStatement([...sheet([row('BS', '단기차입금', 20)], [row('BS', '장기차입금', 80)]), ...income(30, 75)], COL).y;
  assert.deepEqual([full.debentures, full.payables, full.intangibles], [0, 0, 0]);
  assert.deepEqual([part.debentures, part.payables, part.intangibles, part.shortTermBorrowings], [null, null, null, 20]);
});
test('종류주와 1종 우선주도 세고, 공시한 합계와 맞춰 본다', () => {
  const s = (se, distb_stock_co) => ({ se, distb_stock_co, stlm_dt: '2026-09-30' });
  assert.deepEqual(shareClasses([s('보통주', '58,403,591'), s('종류주', '10,557,129'), s('합계', '68,960,720'), s('비고', '-')]), { common: 58403591, pref: 10557129, date: '2026-09-30', gap: 0 });
  assert.equal(shareClasses([s('의결권 있는 주식(보통주)', '100'), s('의결권 없는 주식(우선주)', '10'), s('제1종 우선주', '5'), s('합계', '-')]).pref, 15);
  assert.equal(shareClasses([s('보통주', '100'), s('합계', '130')]).gap, 30); assert.equal(shareClasses([s('합계', '-')]), null);
});
test('이자와 배당은 영업활동으로 분류된 금액만 담는다', () => {
  const cash = (rows) => readStatement([...sheet([], []), ...income(30, 75), ...rows], COL).y, items = (y) => [y.interestPaid, y.interestReceived, y.dividendsReceived], op = 'ifrs-full_InterestPaidClassifiedAsOperatingActivities', fin = 'ifrs-full_InterestPaidClassifiedAsFinancingActivities';
  assert.deepEqual(items(cash([row('CF', '영업활동현금흐름', 100), row('CF', '이자의 지급', -9, op), row('CF', '이자수익수취', 4), row('CF', '배당금의 수취', 2)])), [9, 4, 2]);
  // 셀트리온처럼 재무·투자활동으로 분류한 회사. 표준계정이 없는 줄은 소제목으로 가른다.
  assert.deepEqual(items(cash([row('CF', '영업활동현금흐름', 100), row('CF', '투자활동현금흐름', -50), row('CF', '이자의 수취', 4), row('CF', '배당의 수취', 2), row('CF', '재무활동현금흐름', -20), row('CF', '이자의 지급', -9, fin), row('CF', '신종자본증권 이자지급', -3)])), [0, 0, 0]);
  // 이자는 따로 적으면서 배당 수취만 없으면 0, 이자 줄이 하나도 없으면 모르는 것이다.
  assert.deepEqual(items(cash([row('CF', '영업활동현금흐름', 100), row('CF', '이자지급', -9), row('CF', '이자수취', 4)])), [9, 4, 0]);
  assert.deepEqual(items(cash([row('CF', '영업활동현금흐름', 100)])), [null, null, null]);
  // 배당 계정을 잘못 붙인 운전자본 줄은 세지 않는다.
  assert.equal(cash([row('CF', '영업활동현금흐름', 100), row('CF', '이자지급', -9), row('CF', '순운전자본의 변동', 70, 'ifrs-full_DividendsReceivedClassifiedAsOperatingActivities')]).dividendsReceived, 0);
});
test('조정 항목 표에 무형자산상각비가 없으면 감가상각비에 합쳐 적은 것으로 표시한다', () => {
  const table = (rows) => `<TABLE>${rows.map((r) => `<TR>${r.map((x) => `<TD>${x}</TD>`).join('')}</TR>`).join('')}</TABLE>`, blank = () => ({ incomeTax: 30, netIncome: 75, depreciation: null, amortisation: null, interestExpense: null, interestIncome: null });
  const joined = fillFromNotes(blank(), noteTables(table([['법인세비용', '30'], ['이자비용', '4'], ['감가상각비', '40']]))), unsure = fillFromNotes(blank(), noteTables(table([['법인세비용', '30'], ['감가상각비', '40']])));
  assert.deepEqual([joined.depreciation, joined.amortisation, joined.daCombined], [40, 0, true]); assert.equal(unsure.amortisation, null);
  // 자산별 표의 합이 합친 금액과 같으면 나눠 담는다 (에코프로).
  const split = fillFromNotes(blank(), noteTables(table([['법인세비용', '30,000'], ['감가상각비', '40,000']]) + table([['감가상각비, 유형자산', '30,000'], ['감가상각비, 사용권자산', '3,000'], ['무형자산상각비', '7,000']])));
  assert.deepEqual([split.depreciation, split.amortisation, split.daCombined], [33, 7, undefined]);
  const always = [{ depreciation: 40, amortisation: 0, daCombined: true }, { depreciation: 41, amortisation: null }], mixed = [...structuredClone(always), { depreciation: 30, amortisation: 7 }];
  settleCombined(always); settleCombined(mixed); assert.equal(always[1].amortisation, 0); assert.equal(mixed[1].amortisation, null);
});
const stored = readdirSync(new URL('../data/dart/', import.meta.url)).map((f) => JSON.parse(readFileSync(new URL(`../data/dart/${f}`, import.meta.url), 'utf8')));
test('저장된 자동 수집 자료: 손익분기점의 영업이익이 공시한 영업이익과 같고, 비지배지분이 자본총계와 맞는다', () => {
  for (const co of stored) {
    const { y } = buildModel(co).last;
    assert.ok(Math.abs(breakEven({ revenue: y.revenue, operatingCost: y.revenue - y.operatingProfit, interest: y.interestExpense, fixedShare: 0.5 }).ebit - y.operatingProfit) < 1e-6, co.name);
    if (y.equityOwners != null) assert.ok(Math.abs(y.totalEquity - y.equityOwners - y.nonControlling) <= 2, co.name);
  }
});
test('저장된 자동 수집 자료: 리뷰에서 찾은 오류가 고쳐진 채로 남아 있다', () => {
  const of = (t) => stored.find((x) => x.ticker === t);
  assert.equal(of('012330').latest.currentPortionLTD < 1.2e6, true); // 현대모비스: 판매보증충당부채 1.29조가 섞이면 2조를 넘는다
  assert.equal(of('090430').market.pref, 10557129); assert.ok(of('090430').market.prefPrice > 0);
  for (const t of ['068270', '097950', '086520', '247540']) assert.equal(of(t).latest.interestPaid, 0, t); // 이자 지급을 재무활동으로 분류한 회사
});
test('당기법인세부채와 예치금은 회사마다 다른 이름으로도 읽고, 줄이 없으면 0으로 보지 않는다', () => {
  const y = (ca, cl) => readStatement([...sheet(cl, [row('BS', '장기차입금', 80)], ca), ...income(30, 75)], COL).y;
  assert.equal(y([], [row('BS', '유동 당기 법인세부채', 50, 'ifrs-full_CurrentTaxLiabilitiesCurrent')]).currentTax, 50);
  assert.equal(y([], [row('BS', '기타의유동부채', 50)]).currentTax, null);
});
test('저장된 자동 수집 자료: 예치금과 당기법인세부채를 읽었다', () => {
  const of = (t) => stored.find((x) => x.ticker === t);
  assert.equal(of('003550').latest.shortTermInstruments, 1842186); assert.equal(of('028260').market.otherDebtLike, 302492);
  assert.equal(of('034730').market.otherDebtLike, null); assert.ok(of('034730').market.excluded.includes('otherDebtLike')); // SK는 다른 부채에 섞어 공시한다
});
