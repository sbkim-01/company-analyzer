// 수집 원본(data/raw)의 항목 이름을 앱이 쓰는 이름으로 바꾸는 공통 도구.
// 현금흐름 항목은 공시 부호(유출은 음수)를 지출액 양수로 바꿔 담는다.
import { readFileSync, writeFileSync } from 'node:fs';
export const load = (name) => JSON.parse(readFileSync(new URL(`../data/raw/${name}.json`, import.meta.url), 'utf8'));
export function save(name, out) {
  writeFileSync(new URL(`../data/${name}.json`, import.meta.url), JSON.stringify(out, null, 1) + '\n');
  console.log(`${out.name}: ${out.periods.length}개 연도 + 최근 4분기, 출처 ${out.sources.length}건`);
}

const FLOW = { revenue: 'revenue', cogs: 'costOfSales', grossProfit: 'grossProfit', sga: 'sgaTotal', operatingProfit: 'operatingProfit', interestIncome: 'interestIncome', interestExpense: 'interestExpense', pretaxIncome: 'profitBeforeTax', incomeTax: 'incomeTaxExpense', netIncome: 'netIncome', netIncomeOwners: 'netIncomeOwnersOfParent', rnd: 'rdExpense', cfo: 'operatingCashFlow', cfi: 'investingCashFlow', cff: 'financingCashFlow', interestReceived: 'interestReceived', dividendsReceived: 'dividendsReceived', depreciation: 'depreciation', amortisation: 'amortisation' };
const OUTFLOW = { capex: 'acquisitionOfPpe', capexIntangible: 'acquisitionOfIntangibles', dividendsPaid: 'dividendsPaid', buybacks: 'treasurySharePurchases', interestPaid: 'interestPaid' };
const STOCK = { currentAssets: 'totalCurrentAssets', cash: 'cashAndCashEquivalents', shortTermInstruments: 'shortTermFinancialInstruments', receivables: 'tradeReceivables', inventories: 'inventories', nonCurrentAssets: 'totalNonCurrentAssets', ppe: 'propertyPlantEquipment', intangibles: 'intangibleAssets', totalAssets: 'totalAssets', currentLiabilities: 'totalCurrentLiabilities', payables: 'tradePayables', shortTermBorrowings: 'shortTermBorrowings', currentPortionLTD: 'currentPortionOfLongTermLiabilities', debentures: 'debentures', longTermBorrowings: 'longTermBorrowings', nonCurrentLiabilities: 'totalNonCurrentLiabilities', totalLiabilities: 'totalLiabilities', capitalStock: 'capitalStock', retainedEarnings: 'retainedEarnings', equityOwners: 'equityOwnersOfParent', nonControlling: 'nonControllingInterests', totalEquity: 'totalEquity' };

const pick = (map, src, sign = 1) => Object.fromEntries(Object.entries(map).map(([to, from]) => {
  const v = src[from];
  if (v === undefined) throw new Error(`원본에 ${from}이 없습니다.`);
  return [to, v == null ? null : v === 0 ? 0 : v * sign];
}));
export const flows = (s) => ({ ...pick(FLOW, s), ...pick(OUTFLOW, s, -1) });
export const stocks = (s) => ({ ...pick(STOCK, s), shortTermFinancialAssets: (s.shortTermAmortisedCostFinancialAssets ?? 0) + (s.shortTermFvtplFinancialAssets ?? 0) });
export const v = (o) => o.value;
export const quarter = (q) => ({ label: `${q.q.slice(2, 4)}.${q.q.slice(5)}분기`, revenue: q.revenue, operatingProfit: q.operatingProfit, netIncome: q.netIncome });
