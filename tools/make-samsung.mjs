// data/raw의 수집 원본(삼성전자 공시·시장 데이터)을 앱이 읽는 data/samsung.json으로 바꾼다.
// 현금흐름 항목은 공시 부호(유출은 음수)를 지출액 양수로 바꿔 담는다.
import { readFileSync, writeFileSync } from 'node:fs';
const load = (n) => JSON.parse(readFileSync(new URL(`../data/raw/samsung_${n}.json`, import.meta.url), 'utf8'));
const fs = load('fs'), ttm = load('ttm'), mk = load('market');

const FLOW = { revenue: 'revenue', cogs: 'costOfSales', grossProfit: 'grossProfit', sga: 'sgaTotal', operatingProfit: 'operatingProfit', interestIncome: 'interestIncome', interestExpense: 'interestExpense', pretaxIncome: 'profitBeforeTax', incomeTax: 'incomeTaxExpense', netIncome: 'netIncome', netIncomeOwners: 'netIncomeOwnersOfParent', rnd: 'rdExpense', cfo: 'operatingCashFlow', cfi: 'investingCashFlow', cff: 'financingCashFlow', interestReceived: 'interestReceived', dividendsReceived: 'dividendsReceived', depreciation: 'depreciation', amortisation: 'amortisation' };
const OUTFLOW = { capex: 'acquisitionOfPpe', capexIntangible: 'acquisitionOfIntangibles', dividendsPaid: 'dividendsPaid', buybacks: 'treasurySharePurchases', interestPaid: 'interestPaid' };
const STOCK = { currentAssets: 'totalCurrentAssets', cash: 'cashAndCashEquivalents', shortTermInstruments: 'shortTermFinancialInstruments', receivables: 'tradeReceivables', inventories: 'inventories', nonCurrentAssets: 'totalNonCurrentAssets', ppe: 'propertyPlantEquipment', intangibles: 'intangibleAssets', totalAssets: 'totalAssets', currentLiabilities: 'totalCurrentLiabilities', payables: 'tradePayables', shortTermBorrowings: 'shortTermBorrowings', currentPortionLTD: 'currentPortionOfLongTermLiabilities', debentures: 'debentures', longTermBorrowings: 'longTermBorrowings', nonCurrentLiabilities: 'totalNonCurrentLiabilities', totalLiabilities: 'totalLiabilities', capitalStock: 'capitalStock', retainedEarnings: 'retainedEarnings', equityOwners: 'equityOwnersOfParent', nonControlling: 'nonControllingInterests', totalEquity: 'totalEquity' };

const pick = (map, src, sign = 1) => Object.fromEntries(Object.entries(map).map(([to, from]) => {
  const v = src[from];
  if (v === undefined) throw new Error(`원본에 ${from}이 없습니다.`);
  return [to, v == null ? null : v === 0 ? 0 : v * sign];
}));
const flows = (s) => ({ ...pick(FLOW, s), ...pick(OUTFLOW, s, -1) });
const stocks = (s) => ({ ...pick(STOCK, s), shortTermFinancialAssets: (s.shortTermAmortisedCostFinancialAssets ?? 0) + (s.shortTermFvtplFinancialAssets ?? 0) });

const years = Object.keys(fs.years);
const seg = (s) => Object.fromEntries(['ds', 'dx', 'sdc', 'harman'].map((k) => [k, { revenue: s.revenue[k], operatingProfit: s.operatingProfit[k] }]));
const v = (o) => o.value;
const src = (id, title, url) => ({ title, url: url ?? mk.sources.find((s) => s.id === id)?.url ?? (() => { throw new Error(id); })() });
const con = (p) => `https://images.samsung.com/is/content/samsung/assets/global/ir/docs/${p}_all.pdf`;

const out = {
  name: '삼성전자', ticker: '005930', basis: '연결 K-IFRS, 단위 백만원',
  periods: years.map((y) => { const s = { ...fs.years[y], ...ttm.annualAdditions[y] }; return { label: y, ...flows(s), ...stocks(s) }; }),
  latest: { label: '최근 4분기', ...flows(ttm.ttm), ...stocks(ttm.balance2026q3) },
  latestPrev: stocks(ttm.balance2025q3),
  latestNote: '2025년 4분기부터 2026년 3분기까지 합계, 재무상태표는 2026년 9월 말. 분기 보고서는 감사가 아닌 검토를 받은 숫자입니다.',
  quarters: ttm.quarters.map((q) => ({ label: `${q.q.slice(2, 4)}.${q.q.slice(5)}분기`, revenue: q.revenue, operatingProfit: q.operatingProfit, netIncome: q.netIncome })),
  segments: {
    names: { ds: 'DS (반도체)', dx: 'DX (모바일·가전)', sdc: 'SDC (디스플레이)', harman: '하만' },
    rows: [...years.map((y) => ({ label: y, ...seg(fs.segments.years[y]) })), { label: '최근 4분기', ...seg(ttm.segments.ttm) }],
    note: '부문 매출은 부문끼리의 거래를 포함해 합계가 연결 매출보다 큽니다. 2020년 DS·DX는 1억원 단위로 반올림된 재작성 수치입니다.',
  },
  market: {
    price: v(mk.price.common.close), priceDate: mk.price.common.close.asOf, prefPrice: v(mk.price.preferred.close),
    common: v(mk.shares.latest.commonIssued) - v(mk.shares.latest.commonTreasury), pref: v(mk.shares.latest.preferredIssued) - v(mk.shares.latest.preferredTreasury),
    high52: v(mk.price.common.high52w), low52: v(mk.price.common.low52w),
    // 9월 말 재무상태표에 아직 빠지지 않은 확정 지출: 3분기 배당 30조 30억 + 10월 자사주 매입 2조 4,712억
    postBalanceOutflow: 30003025 + 2471212,
    postBalanceNote: '2026년 3분기 배당 30.0조와 9월 말 이후 자사주 매입 2.5조',
    // 2026년 9월 말 재무상태표: FVOCI 24,648,280 + 비유동 FVTPL 1,570,889 + 관계기업·공동기업 투자 13,976,715
    otherFinancial: 24648280 + 1570889 + 13976715,
    otherDebtLike: 24387753, // 당기법인세부채
    dilutive: 5868591000 - 5757216000, // 2026년 3분기 희석 − 기본 가중평균 보통주 수 (주석 23)
    adjustNote: '장기 지분·채무증권과 관계기업 투자 40.2조를 더하고, 아직 내지 않은 법인세 24.4조를 뺐습니다. 임직원에게 줄 주식 1.1억 주도 주식 수에 넣었습니다.',
  },
  assumptions: { rf: 0.03642, beta: 1.29, mrp: 0.0481, kd: 0.04143, tax: 0.275, g: 0.02 },
  presets: {
    mrp: [{ label: '다모다란 4.81%', value: 0.0481 }, { label: '공인회계사회 설문 8.17%', value: 0.08167 }],
    beta: [{ label: '1년 주간 1.29', value: 1.29 }, { label: '5년 월간 1.24', value: 1.24 }, { label: 'StockAnalysis 1.62', value: 1.62 }],
  },
  peers: [['hynix', 'SK하이닉스', true], ['micron', '마이크론', true], ['tsmc_twse', 'TSMC', false], ['apple', '애플', false]].map(([k, name, core]) => ({ name, core, per: v(mk.peers[k].per), pbr: v(mk.peers[k].pbr), evEbitda: v(mk.peers[k].evEbitda) })),
  peersNote: '비교 기업은 StockAnalysis의 최근 12개월 기준(2026-12-24). 회사마다 결산 월과 회계기준이 다르고, 마이크론·애플은 장중 가격입니다. 삼성전자는 이 페이지에서 직접 계산했습니다.',
  consensus: { date: '2026-12-23', source: 'WiseReport 3개월 평균', rows: ['2026', '2027'].map((y) => ({ year: y, revenue: v(mk.consensus[y].revenue) * 100, operatingProfit: v(mk.consensus[y].operatingProfit) * 100 })) },
  cautions: [
    '2026년 영업이익의 거의 전부가 반도체(DS)에서 나왔습니다. 3분기에는 DS가 106.5조를 벌었고 DX는 0.8조 적자였습니다.',
    '최근 4분기 잉여현금흐름은 실제 부담보다 좋아 보입니다. 임직원에게 주식으로 주기로 한 보상 28.3조가 현금 지출 없이 비용에 잡혔고, 법인세도 비용 59.2조 가운데 22.9조만 냈습니다. 대신 회사는 2026년 9개월 동안 자사주를 25.8조 샀습니다.',
    '2026년에 산 장기 금융상품 39.3조는 9월 말 잔액이 따로 공시되지 않아 계산에 넣지 않았습니다. 주당 가치가 그만큼 낮게 나올 수 있습니다.',
    '2022년과 2023년은 법인세비용이 음수라 실효세율을 쓸 수 없습니다. 두 해의 세후영업이익은 2026년 최고세율 27.5%를 대신 넣어 계산했습니다.',
    'ROIC의 투하자본에는 아직 가동하지 않은 건설중인자산이 들어 있습니다. 수업 4주차 방식대로 빼면 ROIC는 더 높아집니다.',
    '우선주는 보통주와 같은 몫을 갖는다고 보고 주당 가치를 구했습니다. 시장에서는 우선주가 더 싸게 거래됩니다.',
  ],
  sources: [
    ...years.map((y) => ({ title: `삼성전자 ${y}년 연결감사보고서`, url: con(`${y}_con_quarter04`) })),
    { title: '삼성전자 2026년 3분기 연결검토보고서', url: con('2026_con_quarter03') }, { title: '삼성전자 2025년 3분기 연결검토보고서', url: con('2025_con_quarter03') },
    src('dart_h1_26', '2026년 반기보고서 (주식 수)'), src('press9_buyback', '자기주식 매입 완료 보도, 2026-10-12'), src('jkn_close', '보통주 종가 183,700원, 2026-12-24'), src('yahoo_pref', '우선주 종가 157,000원, 2026-12-24'),
    src('specialtimes', '국고채 10년 3.642%, 2026-12-24'), src('dailypop', '회사채 AA- 3년 4.143%, 2026-12-24'), src('wise', '52주 베타 1.29, WiseReport'), src('damo_jul', '한국 주식위험프리미엄 4.81%, 다모다란 2026년 7월'), src('kicpa', '시장위험프리미엄 설문 8.167%, 한국공인회계사회 2026년'), src('taxnet', '법인세 최고세율 27.5%(지방세 포함), 2026년'), src('wise_cons', '증권사 전망 평균, WiseReport'),
    src('sa_hynix', 'SK하이닉스 배수, StockAnalysis'), src('sa_micron', '마이크론 배수, StockAnalysis'), src('sa_tsmc_twse', 'TSMC 배수, StockAnalysis'), src('sa_apple', '애플 배수, StockAnalysis'),
  ],
};
writeFileSync(new URL('../data/samsung.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(`${out.periods.length}개 연도 + 최근 4분기, 출처 ${out.sources.length}건`);
