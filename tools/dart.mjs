// DART 오픈API에서 연결재무제표를 받아 앱이 쓰는 이름으로 바꾼다. 받은 응답은 .cache에 남겨 다시 받지 않는다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const CACHE = new URL('../.cache/dart/', import.meta.url), API = 'https://opendart.fss.or.kr/api/';
export const REPORT = { q1: '11013', q2: '11012', q3: '11014', year: '11011' };

/** 오류 문구에 주소가 섞이면 키가 드러나므로, 실패는 항상 이 안에서 새 문구로 바꿔 던진다. */
async function fetchDart(path, query) {
  const key = process.env.DART_API_KEY;
  if (!key) throw new Error('.env 파일에 DART_API_KEY가 없습니다. README의 "회사 불러오기"를 보세요.');
  const file = new URL(`${path.replace('.', '_')}_${Object.values(query).join('_') || 'all'}`, CACHE);
  if (existsSync(file)) return readFileSync(file);
  let body;
  try { body = Buffer.from(await (await fetch(`${API}${path}?${new URLSearchParams({ crtfc_key: key, ...query })}`, { signal: AbortSignal.timeout(60000) })).arrayBuffer()); }
  catch (e) { throw new Error(`DART 연결 실패 (${path}, ${e.name})`); }
  if (path.endsWith('.json')) {
    const { status, message } = JSON.parse(body);
    if (status === '013') return body; // 자료 없음은 나중에 공시될 수 있으므로 저장하지 않는다
    if (status !== '000') throw new Error(`DART 응답 ${status}: ${message}`);
  } else if (body.subarray(0, 2).toString() !== 'PK') throw new Error(`DART가 파일을 주지 않았습니다 (${path}): ${body.toString().match(/<message>([^<]*)/)?.[1] ?? ''}`);
  mkdirSync(CACHE, { recursive: true }); writeFileSync(file, body);
  return body;
}
const json = async (path, query) => JSON.parse(await fetchDart(`${path}.json`, query)).list ?? [];

/** ZIP에서 조건에 맞는 첫 파일을 꺼낸다. */
export function unzip(buf, want = () => true) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  for (let i = 0, p = buf.readUInt32LE(end + 16); i < buf.readUInt16LE(end + 10); i++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), n = buf.readUInt16LE(p + 28), at = buf.readUInt32LE(p + 42), name = buf.toString('utf8', p + 46, p + 46 + n);
    if (want(name)) { const s = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), raw = buf.subarray(s, s + size); return method === 8 ? inflateRawSync(raw) : raw; }
    p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return null;
}

let listed;
/** 종목코드나 회사 이름으로 상장사를 찾는다. */
export async function findCompany(query) {
  if (!listed) {
    const xml = unzip(await fetchDart('corpCode.xml', {})).toString('utf8'), get = (b, tag) => b.match(new RegExp(`<${tag}>([^<]*)`))?.[1].trim() ?? '';
    listed = [...xml.matchAll(/<list>([\s\S]*?)<\/list>/g)].map(([, b]) => ({ corp: get(b, 'corp_code'), name: get(b, 'corp_name').replace(/&amp;/g, '&'), ticker: get(b, 'stock_code') })).filter((c) => /^\w{6}$/.test(c.ticker));
  }
  const q = query.replace(/\s/g, '').toLowerCase(), hit = listed.find((c) => c.ticker.toLowerCase() === q || c.name.replace(/\s/g, '').toLowerCase() === q);
  if (hit) return hit;
  const near = listed.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 8);
  throw new Error(near.length ? `이름이 정확히 같은 상장사가 없습니다. 이 가운데 있나요? ${near.map((c) => `${c.name}(${c.ticker})`).join(', ')}` : 'DART 상장사 목록에서 찾지 못했습니다.');
}
export const companyInfo = async (corp) => JSON.parse(await fetchDart('company.json', { corp_code: corp }));
export const statements = (corp, year, report, basis = 'CFS') => json('fnlttSinglAcntAll', { corp_code: corp, bsns_year: String(year), reprt_code: report, fs_div: basis });
export const shareCount = (corp, year, report) => json('stockTotqySttus', { corp_code: corp, bsns_year: String(year), reprt_code: report });
export const filing = async (receipt) => { const b = unzip(await fetchDart('document.xml', { rcept_no: receipt }), (n) => n === `${receipt}.xml`); const s = b.toString('utf8'); return s.includes('\ufffd') ? new TextDecoder('euc-kr').decode(b) : s; };

// ---------- 재무제표 ----------
const amount = (s) => { const t = String(s ?? '').replace(/[,\s]/g, ''); return t === '' || t === '-' ? null : Number.isFinite(+t) ? +t : null; };
const tidy = (s) => String(s ?? '').replace(/[\sㆍ·,]/g, '').replace(/^[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩIVX\d]+\.|^\(\d+\)|\((손실|주석[^)]*)\)/g, '');
const million = (v) => (v == null ? null : Math.round(v / 1e6));

// 항목마다 [재무제표, 표준계정 이름들, 계정명 패턴]. 표준계정이 먼저고, 회사가 표준계정을 안 쓰면 이름으로 찾는다.
const IS = {
  revenue: [['Revenue'], /^(매출액|매출|영업수익|수익\(매출액\)|매출및지분법손익)$/], cogs: [['CostOfSales'], /^매출원가$/], grossProfit: [['GrossProfit'], /^매출총이익$/],
  sga: [['TotalSellingGeneralAdministrativeExpenses', 'SellingGeneralAndAdministrativeExpense'], /^(판매비와관리비|판매비와일반관리비|판매및일반관리비|판매관리비)$/], operatingProfit: [['OperatingIncomeLoss', 'ProfitLossFromOperatingActivities'], /^영업(이익|손익|손실)$/],
  pretaxIncome: [['ProfitLossBeforeTax'], /^법인세비용(차감)?전(계속영업)?(순)?(이익|손익|손실)/], incomeTax: [['IncomeTaxExpenseContinuingOperations'], /^(계속영업)?법인세(비용|수익|등)(?!차감)/],
  netIncome: [['ProfitLoss'], /^(연결)?(당기|분기|반기)순(이익|손익|손실)$/], netIncomeOwners: [['ProfitLossAttributableToOwnersOfParent'], /^지배기업(의)?(소유주|소유지분|주주)/],
  financeCosts: [['FinanceCosts'], /^금융(비용|원가)$/], financeIncome: [['FinanceIncome'], /^금융수익$/],
};
const BS = {
  currentAssets: [['CurrentAssets'], /^유동자산$/], cash: [['CashAndCashEquivalents'], /^현금및현금성자산$/], receivables: [['CurrentTradeReceivables', 'TradeAndOtherCurrentReceivables'], /^(유동|단기)?매출채권/], inventories: [['Inventories'], /^(유동)?재고자산$/],
  nonCurrentAssets: [['NoncurrentAssets'], /^비유동자산$/], ppe: [['PropertyPlantAndEquipmentIncludingRightofuseAssets', 'PropertyPlantAndEquipment'], /^유형자산$/], intangibles: [['IntangibleAssetsAndGoodwill', 'IntangibleAssetsOtherThanGoodwill'], /^(무형자산|영업권및무형자산|무형자산및영업권)$/],
  totalAssets: [['Assets'], /^자산총계$/], currentLiabilities: [['CurrentLiabilities'], /^유동부채$/], payables: [['TradeAndOtherCurrentPayablesToTradeSuppliers', 'TradeAndOtherCurrentPayables'], /^(유동|단기)?매입채무/],
  nonCurrentLiabilities: [['NoncurrentLiabilities'], /^비유동부채$/], totalLiabilities: [['Liabilities'], /^부채총계$/], capitalStock: [['IssuedCapital'], /^자본금$/], retainedEarnings: [['RetainedEarnings'], /^이익잉여금/],
  equityOwners: [['EquityAttributableToOwnersOfParent'], /^지배기업(의)?(소유주|소유지분|주주)/], nonControlling: [['NoncontrollingInterests'], /^비지배지분$/], totalEquity: [['Equity'], /^자본총계$/],
};
const CF = {
  cfo: [['CashFlowsFromUsedInOperatingActivities'], /^영업활동(으로인한)?(순)?현금흐름$/], cfi: [['CashFlowsFromUsedInInvestingActivities'], /^투자활동(으로인한)?(순)?현금흐름$/], cff: [['CashFlowsFromUsedInFinancingActivities'], /^재무활동(으로인한)?(순)?현금흐름$/],
  adjustments: [['AdjustmentsForReconcileProfitLoss'], /^(당기순이익)?조정(을위한가감)?$/],
  depreciation: [['AdjustmentsForDepreciationExpense'], /^감가상각비$/], amortisation: [['AdjustmentsForAmortisationExpense'], /^무형자산(감가)?상각비$/], interestExpense: [['AdjustmentsForInterestExpense'], /^이자비용$/], interestIncome: [['AdjustmentsForInterestIncome'], /^이자수익$/],
};
// 지출은 회사마다 부호가 달라(취득액을 양수로도 음수로도 적음) 크기만 쓴다.
const OUT = {
  capex: [['PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities'], /^유형자산(의)?(취득|증가)/], capexIntangible: [['PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities'], /^무형자산(의)?(취득|증가)/],
  dividendsPaid: [['DividendsPaidClassifiedAsFinancingActivities'], /^(현금)?배당금(의)?(지급|지불)/], buybacks: [['AcquisitionOfTreasuryShares', 'PaymentsToAcquireOrRedeemEntitysShares'], /^자기주식(의)?(취득|매입)/],
};

/** col: 응답에서 읽을 금액 칸 이름을 앞에서부터 찾는다. */
function pick(rows, map, col, { add = false } = {}) {
  const val = (r) => col.map((c) => amount(r[c])).find((v) => v != null) ?? null;
  return Object.fromEntries(Object.entries(map).map(([k, [ids, name]]) => {
    for (const id of ids) { const hit = rows.filter((r) => r.account_id?.replace(/^(ifrs-full|ifrs|dart)_/, '') === id && val(r) != null); if (hit.length) return [k, million(add ? hit.reduce((s, r) => s + Math.abs(val(r)), 0) : val(hit[0]))]; }
    const hit = rows.filter((r) => name.test(tidy(r.account_nm)) && val(r) != null);
    return [k, hit.length ? million(add ? hit.reduce((s, r) => s + Math.abs(val(r)), 0) : val(hit[0])) : null];
  }));
}

// 이자와 배당의 수취·지급은 회사가 영업·투자·재무활동 가운데 골라 분류한다.
const CASH_ITEMS = {
  interestReceived: [/^InterestReceivedClassified/, /이자(수익)?(의)?(수취|수입|수령)/], interestPaid: [/^InterestPaidClassified/, /이자(비용)?(의)?(지급|지불|납부)/],
  dividendsReceived: [/^DividendsReceivedClassified/, /배당(금|수익)?(의)?(수취|수입|수령)/],
};
const plainId = (r) => String(r.account_id ?? '').replace(/^(ifrs-full|ifrs|dart)_/, '');
/** 현금흐름표 줄마다 어느 활동인지 붙인다. 표준계정에 분류가 적혀 있으면 그대로 쓰고, 없으면 위에 나온 소제목을 따른다. */
export function cashSections(cf) {
  let now = 'Operating';
  return cf.map((r) => {
    const id = plainId(r), head = id.match(/^CashFlowsFromUsedIn(Operating|Investing|Financing)Activities$/)?.[1] ?? { 영업: 'Operating', 투자: 'Investing', 재무: 'Financing' }[tidy(r.account_nm).match(/^(영업|투자|재무)활동.*현금흐름/)?.[1]];
    if (head) now = head;
    return { r, position: now, section: id.match(/ClassifiedAs(Operating|Investing|Financing)Activities/)?.[1] ?? now };
  });
}
/**
 * 이자와 배당 가운데 영업활동현금흐름에 들어 있는 금액. 투자·재무활동으로 분류한 금액은 이미 영업현금흐름 밖에 있으므로 0이다.
 * 이자 줄이 하나도 없으면 읽지 못한 것으로 보고 비운다. 이자는 따로 적으면서 배당 수취만 없으면 받은 배당이 없는 것이다.
 */
export function operatingCashItems(cf, val) {
  const rows = cashSections(cf), of = ([id, name]) => rows.filter(({ r }) => name.test(tidy(r.account_nm)) || (id.test(plainId(r)) && /이자|배당/.test(tidy(r.account_nm)))).filter(({ r }) => !/신종자본증권/.test(r.account_nm));
  const got = Object.fromEntries(Object.entries(CASH_ITEMS).map(([k, re]) => { const hit = of(re); return [k, hit.length ? hit.filter((x) => x.section === 'Operating').reduce((s, { r }) => s + Math.abs(million(val(r)) ?? 0), 0) : null]; }));
  if (got.interestReceived != null || got.interestPaid != null) got.dividendsReceived ??= 0;
  return got;
}

/** 재무상태표 줄을 유동·비유동 자산과 부채로 나눈다. 소제목이 위에 오는 회사와 아래에 오는 회사가 있어, 합이 소제목 금액과 맞는 쪽을 고른다. */
export function groups(rows, col) {
  const HEAD = { CurrentAssets: 'ca', NoncurrentAssets: 'na', CurrentLiabilities: 'cl', NoncurrentLiabilities: 'nl' }, STOP = /^(Assets|Liabilities|Equity|EquityAndLiabilities|EquityAttributableToOwnersOfParent)$/;
  const id = (r) => r.account_id?.replace(/^(ifrs-full|ifrs|dart)_/, ''), val = (r) => amount(r[col]) ?? 0;
  const name = { 유동자산: 'ca', 비유동자산: 'na', 유동부채: 'cl', 비유동부채: 'nl' }, headOf = (r) => HEAD[id(r)] ?? name[tidy(r.account_nm)], stops = (r) => STOP.test(id(r)) || /^(자산|부채|자본|부채및자본|부채와자본)총계$|^(자산|부채|자본)$/.test(tidy(r.account_nm));
  const walk = (list) => { const out = {}; let now = null; for (const r of list) { const g = headOf(r); if (g) { now = g; out[g] = { total: val(r), rows: [] }; } else if (stops(r)) now = null; else if (now) out[now].rows.push(r); } return out; };
  const score = (g) => ['ca', 'na', 'cl', 'nl'].filter((k) => g[k] && Math.abs(g[k].rows.reduce((s, r) => s + val(r), 0) - g[k].total) <= Math.abs(g[k].total) * 1e-4 + 2e6).length;
  const a = walk(rows), b = walk([...rows].reverse()), at = (re) => rows.findIndex((r) => re.test(id(r)) || re.test(tidy(r.account_nm))), headFirst = at(/^(CurrentAssets|유동자산)$/) < at(/^(CashAndCashEquivalents|현금및현금성자산)$/);
  const best = score(a) === score(b) ? (headFirst ? a : b) : score(a) > score(b) ? a : b;
  // 줄의 합이 소제목보다 작으면 읽지 못한 줄이 있다는 뜻이다. (소계 줄까지 함께 적는 회사는 합이 더 크다)
  const complete = ['ca', 'na', 'cl', 'nl'].every((k) => best[k] && best[k].rows.reduce((s, r) => s + val(r), 0) >= best[k].total - Math.abs(best[k].total) * 1e-4 - 2e6);
  return { ...best, matched: score(best), complete };
}
// 차입금으로 볼 줄. 표준계정을 먼저 보고, 표준계정을 안 쓰거나 엉뚱한 계정을 붙인 회사는 이름으로 찾는다. '유동성'이라는 말만으로는 차입금이 아니다.
const DEBT_ID = /Borrowings|LoansReceived|BondsIssued|PortionOfBonds|LeaseLiabilities|Debentures|CommercialPaper/, DEBT_NAME = /차입|사채|리스.*부채|유동성장기(부채|채무)/, NOT_DEBT = /충당|파생|미지급|매입채무/;
export const isDebt = (r) => !NOT_DEBT.test(tidy(r.account_nm)) && (DEBT_ID.test(plainId(r)) || DEBT_NAME.test(tidy(r.account_nm)));
const shortFinancial = /단기금융|단기투자|유동.*금융자산|금융자산|금융상품/, longFinancial = /관계기업|공동기업|지분법|공정가치|장기금융|장기투자|상각후원가|금융상품|투자자산|매도가능|금융기관예치금/;

export function readStatement(list, { flow, stock }) {
  const of = (...d) => list.filter((r) => d.includes(r.sj_div)), bs = of('BS'), is = of('IS').length ? of('IS') : of('CIS'), cf = of('CF');
  const cash = (r) => stock.map((c) => amount(r[c])).find((v) => v != null) ?? null;
  const y = { ...pick(is, IS, flow), ...pick(cf, CF, stock), ...operatingCashItems(cf, cash), ...pick(cf, OUT, stock, { add: true }), ...pick(bs, BS, stock) };
  // 비용을 음수로 적는 회사가 있어 부호를 맞추고, 영업비용 전체를 매출원가 계정에 넣은 경우는 매출원가로 보지 않는다.
  for (const k of ['cogs', 'sga']) if (y[k] < 0) y[k] = -y[k];
  if (y.cogs != null && y.grossProfit == null && y.operatingProfit != null && Math.abs(y.revenue - y.cogs - y.operatingProfit) <= 2) y.cogs = null;
  const g = groups(bs, stock[0]), val = (r) => amount(r[stock[0]]) ?? 0, sum = (rows, re, no) => million((rows ?? []).filter((r) => re.test(tidy(r.account_nm)) && !no?.test(tidy(r.account_nm))).reduce((s, r) => s + val(r), 0));
  if (g.ca && g.na && g.cl && g.nl) {
    const cl = g.cl.rows.filter(isDebt), nl = g.nl.rows.filter(isDebt), notShort = /유동성|사채|리스/, bond = /^(?!.*차입금).*사채/;
    y.shortTermBorrowings = sum(cl, /./, notShort); y.currentPortionLTD = sum(cl, notShort); y.debentures = sum(nl, bond); y.longTermBorrowings = sum(nl, /./, bond);
    const instruments = /단기금융상품|단기예금|금융기관예치금/;
    y.shortTermInstruments = sum(g.ca?.rows, instruments); y.shortTermFinancialAssets = sum(g.ca?.rows, shortFinancial, /단기금융상품|단기예금|^기타(?!포괄손익)|리스|채권|파생|현금및현금성|계약/);
    // 줄을 빠짐없이 읽었을 때만, 없는 줄을 정말 없는 것(0)으로 본다. 읽지 못한 줄이 있으면 비워 둔다.
    const absent = g.complete ? 0 : null;
    for (const k of ['inventories', 'receivables', 'payables', 'intangibles']) y[k] ??= absent;
    if (!g.complete) for (const k of ['shortTermBorrowings', 'currentPortionLTD', 'debentures', 'longTermBorrowings', 'shortTermInstruments', 'shortTermFinancialAssets']) y[k] ||= null;
    y.nonControlling ??= y.equityOwners != null && y.totalEquity != null ? y.totalEquity - y.equityOwners : absent; // 지배기업 지분이 자본총계와 같으면 비지배지분은 0이다
    y.otherFinancial = sum(g.na?.rows, longFinancial, /^기타(비유동)?금융자산|리스|채권|파생|부동산|계약/);
    if (!g.complete) y.otherFinancial ||= null;
    // '기타금융자산'에는 예금과 미수금이 섞여 있어 금융자산에 넣지 않고, 뺀 금액만 따로 적어 둔다.
    y.unsortedFinancial = sum([...g.ca.rows, ...g.na.rows], /^(장기)?기타(유동|비유동)?금융자산/);
  }
  // 차입금을 '금융부채' 한 줄로 묶어 공시하는 회사가 있어 따로 모아 두고, settleDebt에서 쓸지 정한다.
  const lump = (rows) => sum(rows, /금융부채/, /파생|리스|당기손익|보증/);
  y.lumped = [lump(g.cl?.rows), lump(g.nl?.rows)];
  y.currentTax = million(bs.filter((r) => /CurrentTaxLiabilities(Current)?$/.test(r.account_id) || /^(유동)?(당기|미지급)법인세부채$|^미지급법인세$/.test(tidy(r.account_nm))).map(val)[0]); // 줄이 없으면 다른 부채에 섞여 있을 수 있어 0으로 보지 않는다
  for (const k of ['capexIntangible', 'dividendsPaid', 'buybacks']) if (y.capex != null) y[k] ??= 0;
  // 합계식에서 벗어나는 금액이 공시의 어느 줄과 똑같으면 그 줄로 설명된 것으로 본다. 설명되지 않으면 그대로 두어 검산에 걸리게 한다.
  const flowVal = (r) => million(flow.map((c) => amount(r[c])).find((v) => v != null) ?? null), near = (a, b) => a != null && b != null && Math.abs(a - b) <= 2;
  const lines = is.filter((r) => !/주당/.test(r.account_nm)).map((r) => ({ name: tidy(r.account_nm), v: flowVal(r) })).filter((r) => r.v), stop = lines.filter((r) => /중단/.test(r.name));
  y.discontinued = 0; y.otherOperating = 0; y.heldAssets = 0; y.heldLiabilities = 0;
  if ([y.netIncome, y.pretaxIncome, y.incomeTax].every((v) => v != null)) {
    const explain = (tax) => { const gap = y.netIncome - (y.pretaxIncome - tax); return Math.abs(gap) <= 2 ? 0 : stop.find((r) => near(r.v, gap))?.v ?? null; };
    const plain = explain(y.incomeTax), flipped = explain(-y.incomeTax); // 법인세비용을 음수로 적는 회사가 있다
    if (plain != null) y.discontinued = plain; else if (flipped != null) { y.incomeTax = -y.incomeTax; y.discontinued = flipped; }
  }
  if ([y.operatingProfit, y.grossProfit, y.sga].every((v) => v != null)) {
    const gap = y.operatingProfit - (y.grossProfit - y.sga), other = lines.filter((r) => /기타.*(영업)?(수익|비용|손익|이익|손실)|연구|개발|대손|손상|지분법/.test(r.name) && !/영업외|포괄|금융/.test(r.name));
    if (Math.abs(gap) > 2) for (const a of other) for (const b of [{ v: 0 }, ...other]) if (a !== b && [a.v + b.v, a.v - b.v, -a.v - b.v].some((v) => near(v, gap))) y.otherOperating = gap;
  }
  const held = (total, x, z, re) => { const gap = total - x - z; return [total, x, z].every((v) => v != null) && Math.abs(gap) > 2 && bs.some((r) => re.test(tidy(r.account_nm)) && near(million(val(r)), gap)) ? gap : 0; };
  y.heldAssets = held(y.totalAssets, y.currentAssets, y.nonCurrentAssets, /매각예정|처분자산|처분집단|소유주분배/); y.heldLiabilities = held(y.totalLiabilities, y.currentLiabilities, y.nonCurrentLiabilities, /매각예정|처분부채|처분집단|소유주분배/);
  return { y, groupsMatched: g.matched };
}

// ---------- 주석의 상각비와 이자 ----------
const cellText = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const cellNumber = (s) => { const t = s.replace(/[,\s원]/g, '').replace(/^[△▲−]/, '-').replace(/^\((.+)\)$/, '-$1'); return /^-?\d+(\.\d+)?$/.test(t) ? +t : null; };
const NOTE = {
  depreciation: /^(유형자산|사용권자산|투자부동산|유형자산및사용권자산|유형자산등)?(의)?감가상각비$|^(유형자산|사용권자산|투자부동산)(의)?상각비$|^감가상각비(유형자산|사용권자산|투자부동산)$/,
  amortisation: /^무형자산(의)?(감가)?상각비?$/, both: /^(감가상각비(및|와)(무형자산)?상각비|유무형자산상각비|감가상각비및무형자산상각비등?)$/,
  interestExpense: /^이자비용/, interestIncome: /^이자수익/, incomeTax: /^법인세(비용|수익|등)(?!차감)/, pretax: /^법인세비용차감전/, profit: /^(연결)?(당기|분기|반기)순(이익|손익|손실)/,
};
/** 보고서 원문의 표를 {label, vals} 줄로 읽는다. 상각비나 이자가 나오는 표만 남긴다. */
export function noteTables(xml) {
  const out = [];
  for (const [t] of xml.matchAll(/<TABLE[\s\S]*?<\/TABLE>/gi)) {
    if (!/상각|이자/.test(t)) continue;
    const rows = [...t.matchAll(/<TR[\s\S]*?<\/TR>/gi)].map(([r]) => [...r.matchAll(/<(T[DHEU])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => cellText(m[2]))).filter((r) => r.length > 1);
    out.push(rows.map((r) => ({ label: tidy(r.findLast((c, i) => i < r.length - 1 && c && cellNumber(c) == null && r.slice(i + 1).some((x) => cellNumber(x) != null)) ?? r[0]).replace(/\(주.*$/, '').replace(/(에대한)?조정$/, ''), vals: r.map(cellNumber).filter((v) => v != null) })));
  }
  return out;
}
/**
 * 표에서 target과 같은 금액이 든 칸을 찾고, 같은 열에서 want 항목을 읽는다.
 * 별도재무제표나 3개월치 표를 집지 않도록, 연결재무제표 본문의 합계와 맞는 열만 쓴다.
 */
export function readColumn(tables, target, anchor, want) {
  if (!target) return {};
  let best = {}, score = 0;
  for (const rows of tables) for (const row of rows) if (anchor.test(row.label)) row.vals.forEach((v, c) => [1, 1e-3, 1e-6].forEach((unit) => {
    if (Math.abs(Math.abs(v * unit) - Math.abs(target)) > Math.max(1, Math.abs(target) * 1e-6)) return;
    const n = row.vals.length, get = (re) => { const hit = rows.filter((r) => re.test(r.label) && r.vals.length === n); return hit.length ? Math.round(hit.reduce((a, r) => a + Math.abs(r.vals[c]), 0) * unit) : null; };
    const got = Object.fromEntries(want.map((k) => [k, get(NOTE[k])])), k = Object.values(got).filter((x) => x != null).length;
    if (k > score) { best = got; score = k; }
  }));
  return best;
}
/** 감가상각비 한 줄에 합쳐 적은 금액을, 자산별 상각비를 나눠 적은 다른 표로 가른다. 나눠 적은 금액의 합이 합친 금액과 같을 때만 쓴다. */
export function splitAmortisation(tables, joined) {
  for (const rows of tables) for (const n of new Set(rows.map((r) => r.vals.length))) for (let c = 0; c < n; c++) {
    const same = rows.filter((r) => r.vals.length === n), total = (re) => { const hit = same.filter((r) => re.test(r.label)); return hit.length ? hit.reduce((s, r) => s + Math.abs(r.vals[c]), 0) : null; }, dep = total(NOTE.depreciation), am = total(NOTE.amortisation);
    if (!(dep > 0) || !(am > 0)) continue;
    for (const unit of [1, 1e-3, 1e-6]) if (Math.abs((dep + am) * unit - joined) <= 2) return Math.round(am * unit);
  }
  return null;
}
/** 재무제표 본문에 없는 상각비와 이자를 주석에서 채운다. 못 찾으면 비워 둔다. */
export function fillFromNotes(y, tables) {
  const put = (o) => { for (const [k, v] of Object.entries(o)) if (k !== 'both') y[k] ??= v; };
  const want = ['depreciation', 'amortisation', 'both', 'interestExpense', 'interestIncome'], some = tables.filter((t) => t.some((r) => /상각/.test(r.label)));
  // 중단사업이 있으면 주석의 법인세가 본문과 달라, 순이익, 세전이익, 조정 합계로도 찾는다. 마지막은 성격별 비용 표(합계 = 매출 − 영업이익)다.
  const tries = [[y.incomeTax, NOTE.incomeTax], [y.netIncome, NOTE.profit], [y.pretaxIncome, NOTE.pretax], [y.adjustments, /./], [y.revenue != null && y.operatingProfit != null ? y.revenue - y.operatingProfit : null, /./]];
  for (const [target, anchor] of tries) {
    if (y.depreciation != null) break;
    const cf = readColumn(some, target, anchor, want);
    if (cf.depreciation == null && cf.both != null) { cf.depreciation = cf.both; cf.amortisation ??= 0; }
    // 조정 항목 표에는 현금이 나가지 않은 비용이 모두 나온다. 이자비용까지 있는 표에 무형자산상각비만 없으면 감가상각비에 합쳐 적은 것이다.
    if (cf.depreciation != null && cf.amortisation == null) {
      const am = splitAmortisation(some, cf.depreciation);
      if (am != null) { cf.amortisation = am; cf.depreciation -= am; } else if (cf.interestExpense != null) { cf.amortisation = 0; y.daCombined = true; }
    }
    if (cf.depreciation != null) put(cf);
  }
  const any = /./;
  if (y.interestExpense == null) put(readColumn(tables, y.financeCosts, any, ['interestExpense']));
  if (y.interestIncome == null) put(readColumn(tables, y.financeIncome, any, ['interestIncome']));
  return y;
}
/** 다른 해에는 상각비를 늘 합쳐 적고 따로 적은 해가 한 번도 없는 회사라면, 증거가 모자라 비워 둔 해도 합쳐 적은 것으로 본다. */
export function settleCombined(list) {
  if (!list.some((y) => y.daCombined) || list.some((y) => y.amortisation > 0)) return;
  for (const y of list) if (y.depreciation != null && y.amortisation == null) { y.amortisation = 0; y.daCombined = true; }
}
/**
 * 차입금 항목이 하나도 없는데 금융부채가 있는 회사: 이자비용이 그 금액의 1%를 넘으면 금융부채를 차입금으로 본다.
 * 해마다 판정이 달라지면 추세가 끊기므로, 가장 최근 재무상태표로 한 번 정해 모든 기간에 똑같이 쓴다.
 */
export const usesLumpedDebt = (y) => { const [a, b] = y.lumped ?? []; return y.shortTermBorrowings + y.debentures + y.longTermBorrowings === 0 && a + b > 0 && y.interestExpense > (a + b) * 0.01; };
export function addLumpedDebt(y) {
  if (y?.lumped && y.shortTermBorrowings + y.debentures + y.longTermBorrowings === 0) { y.shortTermBorrowings = y.lumped[0]; y.longTermBorrowings = y.lumped[1]; }
}
