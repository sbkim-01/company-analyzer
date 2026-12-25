// data/raw의 SK하이닉스 공시·시장 자료를 data/hynix.json으로 바꾼다.
import { load, save, flows, stocks, v, quarter } from './convert.mjs';
const fs = load('hynix_fs'), ttm = load('hynix_ttm'), mk = load('hynix_market');

const years = Object.keys(fs.years), bridge = mk.valuationBridge, share = mk.shares.latest;
const seg = (s) => Object.fromEntries(['dram', 'nand', 'other'].map((k) => [k, { revenue: s.revenue[k], operatingProfit: null }]));
const src = (id, title) => ({ title, url: mk.sources.find((s) => s.id === id)?.url ?? (() => { throw new Error(id); })() });

save('hynix', {
  name: 'SK하이닉스', ticker: '000660', basis: '연결 K-IFRS, 단위 백만원',
  periods: years.map((y) => { const s = { ...fs.years[y], ...ttm.annualAdditions[y] }; return { label: y, ...flows(s), ...stocks(s) }; }),
  latest: { label: '최근 4분기', ...flows(ttm.ttm), ...stocks(ttm.balance2026q3) },
  latestPrev: stocks(ttm.balance2025q3),
  latestNote: '2025년 4분기부터 2026년 3분기까지 합계, 재무상태표는 2026년 9월 말. 분기 보고서는 감사가 아닌 검토를 받은 숫자입니다.',
  quarters: ttm.quarters.map(quarter),
  segments: {
    title: '제품별 매출', names: { dram: 'DRAM', nand: 'NAND', other: '기타' },
    rows: [...years.map((y) => ({ label: y, ...seg(fs.segments.years[y]) })), { label: '최근 4분기', ...seg(ttm.segments.ttm) }],
    note: '보고 부문이 하나라 제품별 이익은 공시하지 않습니다.',
  },
  market: {
    price: v(mk.price.common.close), priceDate: mk.price.common.close.asOf, prefPrice: null,
    common: v(share.commonIssued) - v(share.commonTreasury), pref: 0,
    high52: v(mk.price.common.high52w), low52: v(mk.price.common.low52w),
    // 주식 수가 12월 16일까지의 자사주 매입을 반영하므로, 같은 매입에 쓴 돈도 9월 말 현금에서 뺀다.
    postBalanceOutflow: v(bridge.postBalanceOutflow.total),
    postBalanceNote: '2026년 3분기 배당 14.1조와 9월 말 이후 자사주 매입 31.2조',
    otherFinancial: v(bridge.otherFinancial.total),
    otherDebtLike: 27571406, // 2026년 9월 말 당기법인세부채
    dilutive: v(mk.shares.dilutive),
    adjustNote: '장기투자자산과 관계기업 투자 88.7조를 더하고, 아직 내지 않은 법인세 27.6조를 뺐습니다. 주식 수는 자사주 매입과 소각을 반영한 12월 기준입니다.',
  },
  assumptions: { rf: 0.03642, beta: 1.72, mrp: 0.0481, kd: 0.04143, tax: 0.275, g: 0.02 },
  presets: {
    mrp: [{ label: '다모다란 4.81%', value: 0.0481 }, { label: '공인회계사회 설문 8.17%', value: 0.08167 }],
    beta: [{ label: '1년 1.72', value: 1.72 }, { label: '5년 월간 1.80', value: 1.8 }],
  },
  peers: [{ name: '삼성전자', core: true, ref: true }, ...[['micron', '마이크론', true], ['tsmc_twse', 'TSMC', false]].map(([k, name, core]) => ({ name, core, per: v(mk.peers[k].per), pbr: v(mk.peers[k].pbr), evEbitda: v(mk.peers[k].evEbitda) }))],
  peersNote: 'SK하이닉스와 삼성전자는 이 페이지에서 직접 계산했고, 나머지는 StockAnalysis의 최근 12개월 기준(2026-12-24)입니다. 회사마다 결산 월과 회계기준이 다르고, 마이크론은 장중 가격입니다.',
  consensus: { date: '2026-12-24', source: 'WiseReport 3개월 평균', rows: ['2026', '2027'].map((y) => ({ year: y, revenue: v(mk.consensus[y].revenue) * 100, operatingProfit: v(mk.consensus[y].operatingProfit) * 100 })) },
  cautions: [
    '순이익에 본업이 아닌 투자 손익이 크게 섞여 있습니다. 2026년 9개월 동안 투자자산 평가이익이 40.3조, 배당수익이 14.0조였고 3분기에는 반대로 평가손실이 22.9조였습니다. 그래서 PER과 ROE, 초과이익모형 값은 실제 영업력보다 좋아 보입니다.',
    '장기투자자산 84.0조에는 키옥시아 관련 지분이 들어 있습니다. 키옥시아 주가가 9월 말 이후 절반가량 떨어져, 지금 가치는 장부금액보다 19조가량 작을 수 있습니다(직접 추정). 주당 약 2만 8천 원에 해당하며 계산에는 반영하지 않았습니다.',
    '최근 4분기 영업현금흐름에는 배당금 수취 14.9조가 들어 있고 대부분 일회성입니다. 법인세도 2026년 9개월 동안 비용 51.0조 가운데 24.9조만 냈습니다.',
    '2026년 7월 미국 예탁증서(ADR) 상장으로 새 주식 1,779만 주를 발행해 39.1조를 조달했습니다. 9월 말 현금과 주식 수에 이미 들어 있습니다.',
    '하반기에 산 자사주의 일부는 임직원 보상용이라 다시 시장에 나올 수 있습니다.',
    '2023년은 적자로 법인세비용이 음수라 실효세율을 쓸 수 없습니다. 이 해의 세후영업이익은 2026년 최고세율 27.5%를 대신 넣어 계산했습니다.',
    'ROIC의 투하자본에는 아직 가동하지 않은 건설중인자산이 들어 있습니다. 수업 4주차 방식대로 빼면 ROIC는 더 높아집니다.',
  ],
  sources: [
    ...years.map((y) => src(`fy${y.slice(2)}`, `SK하이닉스 ${y}년 사업보고서`)),
    src('q3_26', 'SK하이닉스 2026년 3분기 분기보고서'), src('q3_25', 'SK하이닉스 2025년 3분기 분기보고서'), src('dealsite_bb2', '2차 자기주식 취득 완료 보도'), src('dealsite_kioxia', '키옥시아 전환사채 보도, 2026-11-03'),
    src('yahoo', '종가 1,178,000원, 2026-12-24'), src('specialtimes', '국고채 10년 3.642%, 2026-12-24'), src('dailypop', '회사채 AA- 3년 4.143%, 2026-12-24'), src('wise', '52주 베타 1.72, WiseReport'), src('damo_jul', '한국 주식위험프리미엄 4.81%, 다모다란 2026년 7월'), src('kicpa', '시장위험프리미엄 설문 8.167%, 한국공인회계사회 2026년'), src('taxnet', '법인세 최고세율 27.5%(지방세 포함), 2026년'), src('wise_cons', '증권사 전망 평균, WiseReport'),
    src('sa_micron', '마이크론 배수, StockAnalysis'), src('sa_tsmc_twse', 'TSMC 배수, StockAnalysis'),
  ],
});
