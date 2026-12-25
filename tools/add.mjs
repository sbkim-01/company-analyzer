// 종목코드로 DART 재무제표와 주가를 받아 data/dart/<종목코드>.json을 만든다. 예: npm run add -- 005380 035420
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as D from './dart.mjs';
import { quote, prefQuote } from './quote.mjs';
import { quarterGaps } from '../src/model.js';
import { updateRisk } from './risk.mjs';

const BASE = JSON.parse(readFileSync(new URL('../data/samsung.json', import.meta.url), 'utf8')); // 금리와 위험프리미엄은 삼성전자 자료와 같은 값을 쓴다
const YEARS = 6, OWN = { flow: ['thstrm_add_amount', 'thstrm_amount'], stock: ['thstrm_amount'] }, PRIOR = { flow: ['frmtrm_amount'], stock: ['frmtrm_amount'] }, QUARTER = { flow: ['thstrm_amount'], stock: ['thstrm_amount'] };
const FLOWS = ['revenue', 'cogs', 'grossProfit', 'sga', 'operatingProfit', 'interestIncome', 'interestExpense', 'pretaxIncome', 'incomeTax', 'netIncome', 'netIncomeOwners', 'rnd', 'cfo', 'cfi', 'cff', 'interestReceived', 'dividendsReceived', 'depreciation', 'amortisation', 'capex', 'capexIntangible', 'dividendsPaid', 'buybacks', 'interestPaid', 'discontinued', 'otherOperating'];
const STOCKS = ['currentAssets', 'cash', 'shortTermInstruments', 'shortTermFinancialAssets', 'receivables', 'inventories', 'nonCurrentAssets', 'ppe', 'intangibles', 'totalAssets', 'currentLiabilities', 'payables', 'shortTermBorrowings', 'currentPortionLTD', 'debentures', 'longTermBorrowings', 'nonCurrentLiabilities', 'totalLiabilities', 'capitalStock', 'retainedEarnings', 'equityOwners', 'nonControlling', 'totalEquity', 'heldAssets', 'heldLiabilities'];
const NAMES = { revenue: '매출액', operatingProfit: '영업이익', cogs: '매출원가', interestExpense: '이자비용', depreciation: '감가상각비', amortisation: '무형자산상각비', capex: '유형자산 취득', receivables: '매출채권', payables: '매입채무', cash: '현금', shortTermBorrowings: '차입금' };
const only = (keys, o) => Object.fromEntries(keys.map((k) => [k, o?.[k] ?? null]));
const jo = (v) => `${(v / 1e6).toFixed(1)}조`;
const viewer = (no) => `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${no}`;

async function read(list, cols, notes = true) {
  const { y } = D.readStatement(list, cols);
  if (notes) D.fillFromNotes(y, D.noteTables(await D.filing(list[0].rcept_no)));
  return y;
}
/** 유통주식 수를 보통주와 그 밖의 주식으로 나눈다. 회사마다 우선주, 종류주, 의결권 없는 주식으로 달리 적으므로 이름을 가리지 않고 보통주가 아닌 줄을 모두 더한다. */
export function shareClasses(rows) {
  const num = (s) => +String(s ?? '').replace(/[,\s-]/g, '') || 0, name = (x) => String(x.se ?? '').replace(/\s/g, ''), count = (x) => num(x.distb_stock_co) || num(x.istc_totqy) - num(x.tesstk_co);
  const sum = (list) => list.reduce((s, x) => s + count(x), 0), total = rows.filter((x) => /합계|총계/.test(name(x))), kinds = rows.filter((x) => name(x) && !/합계|총계|비고/.test(name(x))), isCommon = (x) => /보통|의결권이?있는/.test(name(x));
  const common = sum(kinds.filter(isCommon)), pref = sum(kinds.filter((x) => !isCommon(x))), stated = sum(total);
  return common > 0 ? { common, pref, date: rows[0].stlm_dt, gap: stated > 0 ? stated - common - pref : 0 } : null;
}
/** 최근 4분기 = 직전 연도 + 올해 누적 − 작년 같은 기간 누적. 셋 중 하나라도 없으면 비운다. */
export const trailing = (annual, now, before) => Object.fromEntries(FLOWS.map((k) => [k, [annual, now, before].every((o) => o?.[k] != null) ? annual[k] + now[k] - before[k] : null]));

export async function build({ corp, ticker }) {
  if (['005930', '000660'].includes(ticker)) throw new Error('이미 직접 대조한 자료가 들어 있는 회사입니다.');
  const info = await D.companyInfo(corp), thisYear = new Date().getFullYear();
  let basis = 'CFS', end = null;
  for (const b of ['CFS', 'OFS']) { for (const y of [thisYear - 1, thisYear - 2]) if (!end && (await D.statements(corp, y, D.REPORT.year, b)).length) { basis = b; end = y; } }
  if (!end) throw new Error('최근 2년 안의 사업보고서 재무제표가 DART API에 없습니다.');
  const years = Array.from({ length: YEARS }, (_, i) => end - YEARS + 1 + i), annual = await Promise.all(years.map((y) => D.statements(corp, y, D.REPORT.year, basis)));
  const own = await Promise.all(annual.map((l) => (l.length ? read(l, OWN) : null)));
  if (own.at(-1).currentAssets == null || own.at(-1).revenue == null) throw new Error('유동자산이나 매출액이 없는 재무제표입니다. 은행·보험·증권 같은 금융회사는 이 분석 방식이 맞지 않습니다.');
  // 과거 연도는 다음 해 보고서에 실린 전기 숫자를 먼저 쓴다. 회계정책이 바뀌면 회사가 전기 숫자를 다시 쓰기 때문이다.
  const restated = await Promise.all(years.map((_, i) => (annual[i + 1]?.length ? read(annual[i + 1], PRIOR) : null)));
  // 최근 분기까지 이어 붙인다.
  const qs = [['q1', 1], ['q2', 2], ['q3', 3]], q = {};
  await Promise.all([end, end + 1].flatMap((y) => qs.map(async ([k, n]) => { q[`${y}.${n}`] = await D.statements(corp, y, D.REPORT[k], basis); })));
  const n = [3, 2, 1].find((i) => q[`${end + 1}.${i}`].length && q[`${end}.${i}`].length), part = n ? await Promise.all([read(q[`${end + 1}.${n}`], OWN), read(q[`${end}.${n}`], OWN)]) : null;
  const now = part?.[0] ?? own.at(-1), lumpedDebt = D.usesLumpedDebt(now);
  if (lumpedDebt) [...own, ...restated, ...(part ?? [])].forEach(D.addLumpedDebt);
  D.settleCombined([...own, ...restated, ...(part ?? [])].filter(Boolean));
  const redone = [], periods = years.flatMap((y, i) => {
    if (!own[i]) return [];
    const row = { ...own[i] };
    if (restated[i]?.totalAssets != null && restated[i].revenue != null) { for (const k of [...FLOWS, ...STOCKS]) row[k] = restated[i][k] ?? own[i][k]; if (['revenue', 'operatingProfit', 'totalAssets', 'totalEquity'].some((k) => own[i][k] != null && Math.abs(row[k] - own[i][k]) > 2)) redone.push(y); }
    return [{ label: String(y), ...only(FLOWS, row), ...only(STOCKS, row) }];
  });
  // 어떤 해에만 0이면 그 해 재무상태표가 다른 항목에 합쳐 적은 것이므로 0이 아니라 '자료 없음'으로 둔다.
  for (const k of ['receivables', 'payables', 'inventories']) if (periods.some((p) => p[k] > 0)) for (const p of periods) if (p[k] === 0) p[k] = null;
  const single = await Promise.all([end, end + 1].flatMap((y) => qs.map(async ([, i]) => (q[`${y}.${i}`].length ? { y, i, s: await read(q[`${y}.${i}`], QUARTER, false) } : null)))), quarters = [];
  for (const y of [end, end + 1]) {
    const rows = single.filter((x) => x?.y === y).map(({ i, s }) => ({ label: `${String(y).slice(2)}.${i}분기`, revenue: s.revenue, operatingProfit: s.operatingProfit, netIncome: s.netIncome }));
    quarters.push(...rows);
    if (y === end && rows.length === 3) quarters.push({ label: `${String(y).slice(2)}.4분기`, ...Object.fromEntries(['revenue', 'operatingProfit', 'netIncome'].map((k) => [k, rows.every((r) => r[k] != null) && own.at(-1)[k] != null ? own.at(-1)[k] - rows.reduce((s, r) => s + r[k], 0) : null])) });
  }
  const latest = part ? { label: '최근 4분기', ...trailing(own.at(-1), ...part), ...only(STOCKS, part[0]) } : null, last = latest ?? periods.at(-1);

  // 분기보고서 주석에는 상각비나 이자비용이 빠지는 회사가 있다. 그때는 직전 연도 금액을 쓰고 그 사실을 적는다.
  const borrowed = latest ? [['depreciation', '감가상각비'], ['amortisation', '무형자산상각비'], ['interestExpense', '이자비용']].filter(([k]) => latest[k] == null && own.at(-1)[k] != null).map(([k, name]) => { latest[k] = own.at(-1)[k]; return name; }) : [];

  // 주식 수: 분기보고서에는 비어 있는 때가 많아 값이 있는 가장 최근 보고서를 쓴다.
  let share = null;
  for (const [y, r] of [[end + 1, 'q3'], [end + 1, 'q2'], [end + 1, 'q1'], [end, 'year']]) {
    share = shareClasses(await D.shareCount(corp, y, D.REPORT[r]));
    if (share) break;
  }
  const kosdaq = info.corp_cls === 'K', px = await quote(ticker, kosdaq), prefPrice = share?.pref ? await prefQuote(ticker) : null;
  const cap = px && share ? (px.price * share.common + (prefPrice ?? 0) * share.pref) / 1e6 : null, stake = cap ? (now.otherFinancial ?? 0) / cap : 0, lever = cap ? (now.shortTermBorrowings + now.currentPortionLTD + now.debentures + now.longTermBorrowings) / cap : 0;
  const empty = Object.keys(NAMES).filter((k) => last[k] == null).map((k) => NAMES[k]), when = n ? `${end + 1}년 ${n * 3}월 말` : `${end}년 말`;
  const cautions = [
    'DART API에서 자동으로 불러온 숫자입니다. 합계 검산은 하지만 원문과 하나씩 대조하지는 않았으니, 중요한 숫자는 아래 공시에서 확인하세요.',
    '일회성 손익, 결산일 뒤의 배당과 자사주 매입, 임직원에게 줄 주식은 반영하지 않았습니다.',
    ...(now.currentTax == null ? ['아직 내지 않은 법인세를 재무상태표에 따로 적지 않아 금액을 알 수 없습니다. 평가에서 빼지 않았으니 주당 가치가 그만큼 높게 나왔을 수 있습니다.'] : []),
    ...(cap && now.unsortedFinancial > cap * 0.05 ? [`'기타금융자산' ${jo(now.unsortedFinancial)}에는 예금과 미수금이 섞여 있어 금융자산에 넣지 않았습니다. 시가총액의 ${Math.round((now.unsortedFinancial / cap) * 100)}%라, 이 가운데 예금이 많다면 주당 가치는 더 높아집니다.`] : []),
    ...(empty.length ? [`${last.label === '최근 4분기' ? '최근 4분기' : `${last.label}년`}에서 찾지 못해 비워 둔 항목: ${empty.join(', ')}. 관련 비율이나 가치평가가 나오지 않을 수 있습니다.`] : []),
    ...(borrowed.length ? [`분기보고서에 ${borrowed.join(', ')} 누적 금액이 없어 최근 4분기에는 ${end}년 연간 금액을 넣었습니다.`] : []),
    ...([...own, ...restated, ...(part ?? [])].some((x) => x?.daCombined) ? ['무형자산상각비를 감가상각비에 합쳐 공시한 기간이 있습니다. 그 기간은 합친 금액을 감가상각비에 넣고 무형자산상각비를 0으로 적었습니다. 두 값을 더한 상각비와 가치평가에는 영향이 없습니다.'] : []),
    ...(share?.gap ? [`종류별 주식 수를 더한 값이 공시한 합계와 ${share.gap.toLocaleString()}주 다릅니다. 주당 가치가 틀릴 수 있으니 공시를 확인하세요.`] : []),
    ...(lumpedDebt ? ['차입금과 사채를 따로 나누지 않고 금융부채로 묶어 공시해서, 금융부채 전체를 차입금으로 봤습니다. 실제 차입금보다 클 수 있습니다.'] : []),
    ...(!lumpedDebt && now.lumped?.[0] + now.lumped?.[1] > 0 && now.shortTermBorrowings + now.debentures + now.longTermBorrowings === 0 ? ['차입금이나 사채라는 이름의 항목이 없어 차입금을 리스부채만으로 봤습니다. 금융부채에 차입금이 섞여 있다면 실제보다 작습니다.'] : []),
    ...(stake > 0.5 ? ['관계기업과 투자 지분이 시가총액의 절반을 넘습니다. 지주회사처럼 가진 지분이 값의 대부분인 회사는 주가에 담긴 이익률이 비정상으로 낮게 나옵니다. 지분 가치를 따로 평가하는 방식이 더 맞습니다.'] : []),
    ...(lever > 1.5 ? [`차입금이 시가총액의 ${lever.toFixed(1)}배입니다. 이익률을 조금만 바꿔도 주당 가치가 크게 흔들립니다. 할부금융 같은 금융 자회사가 있으면 그 차입금도 들어 있습니다.`] : []),
    ...(redone.length ? [`${redone.join(', ')}년은 다음 해 보고서에서 회사가 다시 쓴 숫자입니다. 처음 공시와 다를 수 있습니다.`] : []),
    ...(share ? [`주식 수는 ${share.date} 기준 유통주식수입니다. 그 뒤의 증자나 소각은 들어 있지 않습니다.${share.pref ? (prefPrice ? ' 우선주가 여러 종류여도 대표 우선주 가격 하나로 계산했습니다.' : ' 우선주 가격을 구하지 못해 시가총액에서 우선주가 빠졌고, 주당 가치는 우선주를 보통주와 같은 값으로 보고 구했습니다.') : ''}`] : ['주식 수를 구하지 못했습니다. 입력표에 직접 넣어 주세요.']),
    ...(basis === 'OFS' ? ['연결재무제표가 없는 회사라 별도재무제표를 썼습니다.'] : []), ...(info.acc_mt && info.acc_mt !== '12' ? [`${+info.acc_mt}월 결산 회사입니다. 분기 이름은 회사의 사업연도 기준입니다.`] : []),
    ...(px?.beta1 == null ? ['베타를 구하지 못해 1로 뒀습니다.'] : [`베타는 최근 1년 주간 수익률로 구한 ${px.beta1.toFixed(2)}를 시장 평균 1 쪽으로 3분의 1만큼 당긴 보정값입니다.${px.beta1 < 0.4 ? ' 원래 값이 아주 낮아 할인율도 낮게 나옵니다. 베타를 1로 바꾼 결과도 함께 보세요.' : ''}`]),
  ];
  const r2 = (v) => +v.toFixed(2), adj = px?.beta1 != null ? r2(px.beta1 * 2 / 3 + 1 / 3) : null, betas = [['보정', adj], ['1년 주간', px?.beta1], ['5년 월간', px?.beta5], ['시장 평균', 1]].filter(([, v]) => v != null).map(([n, v]) => ({ label: `${n} ${v.toFixed(2)}`, value: r2(v) }));
  const big = (own.at(-1).pretaxIncome ?? 0) > 300000;
  return {
    name: info.stock_name || info.corp_name, ticker, auto: true, basis: `${basis === 'CFS' ? '연결' : '별도'} K-IFRS, 단위 백만원`, periods, ...(latest ? { latest, latestPrev: only(STOCKS, part[1]) } : {}),
    latestNote: n ? `최근 4분기는 ${end}년 실적에 ${end + 1}년 누적을 더하고 ${end}년 같은 기간을 뺀 값이고, 재무상태표는 ${when}입니다.` : null, quarters,
    market: { price: px?.price ?? null, priceDate: px?.date, prefPrice, common: share?.common ?? null, pref: share ? share.pref : null, high52: px?.high52 ?? null, low52: px?.low52 ?? null, postBalanceOutflow: null, otherFinancial: now.otherFinancial ?? null, otherDebtLike: now.currentTax ?? null, dilutive: null, excluded: ['postBalanceOutflow', 'dilutive', ...(now.currentTax == null ? ['otherDebtLike'] : [])] },
    assumptions: { ...BASE.assumptions, beta: adj ?? 1, tax: big ? 0.275 : 0.242 }, presets: { mrp: BASE.presets.mrp, beta: betas }, peers: [], cautions,
    sources: [...(n ? [{ title: `${end + 1}년 ${['1분기', '반기', '3분기'][n - 1]}보고서`, url: viewer(q[`${end + 1}.${n}`][0].rcept_no) }] : []), ...years.map((y, i) => (annual[i].length ? { title: `${y}년 사업보고서`, url: viewer(annual[i][0].rcept_no) } : null)).filter(Boolean).reverse(), ...(px ? [{ title: `종가와 52주 범위, 야후 파이낸스 ${px.date}. 베타는 최근 1년 주간 수익률로 직접 계산`, url: `https://finance.yahoo.com/quote/${ticker}.${kosdaq ? 'KQ' : 'KS'}` }] : [])],
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const queries = process.argv.slice(2);
  if (!queries.length) { console.error('종목코드나 회사 이름을 넣어 주세요. 예: npm run add 005380 NAVER'); process.exit(1); }
  mkdirSync(new URL('../data/dart/', import.meta.url), { recursive: true });
  const done = [];
  for (const q of queries) {
    try {
      const found = await D.findCompany(q), c = await build(found), l = c.latest ?? c.periods.at(-1);
      writeFileSync(new URL(`../data/dart/${found.ticker}.json`, import.meta.url), JSON.stringify(c) + '\n');
      done.push(found.ticker);
      for (const g of quarterGaps(c)) console.log(`  확인 필요: 분기별 ${g.name} 합계가 최근 4분기와 ${Math.round(g.gap).toLocaleString()}백만원(${(g.pct * 100).toFixed(2)}%) 다릅니다.`);
      console.log(`${c.name}(${found.ticker}): ${c.periods[0].label}~${c.periods.at(-1).label}년${c.latest ? ' + 최근 4분기' : ''}, 매출 ${jo(l.revenue)}, 주가 ${c.market.price?.toLocaleString() ?? '없음'}원${c.cautions.find((x) => x.includes('비워 둔'))?.replace(/^.*항목: /, ', 빈칸: ').replace(/\. 관련.*/, '') ?? ''}`);
    } catch (e) { console.error(`${q}: ${e.message}`); process.exitCode = 1; }
  }
  await updateRisk(done);
  await import('../build.mjs');
}
