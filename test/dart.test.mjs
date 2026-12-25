import test from 'node:test';
import assert from 'node:assert/strict';
import { readStatement, fillFromNotes, noteTables, usesLumpedDebt, addLumpedDebt } from '../tools/dart.mjs';
import { trailing } from '../tools/add.mjs';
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
