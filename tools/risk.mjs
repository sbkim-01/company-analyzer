// 최근 1년 주가로 변동성, 최대낙폭, VaR, 베타 오차범위를 구해 data/risk.json에 모은다. 예: npm run risk (전체), npm run risk 005930
// 일별 주가는 저장하지 않고, 계산한 값과 그래프에 쓸 주별 값만 남긴다.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { drawdown, returns, stdev, valueAtRisk } from '../src/calc.js';
import { fitBeta, load } from './quote.mjs';

const at = (p) => new URL(`../${p}`, import.meta.url), json = (p) => JSON.parse(readFileSync(at(p), 'utf8'));
const DAYS = 252, WINDOW = 60, r4 = (v) => (v == null ? null : +v.toFixed(4)), yearly = (r) => { const s = stdev(r); return s == null ? null : s * Math.sqrt(DAYS); };

/** stock·index: 날짜 → 종가 Map. 60일 변동성을 1년 내내 그리려면 2년 치가 필요하다. */
export function riskOf(stock, index, indexName) {
  const all = [...stock.keys()].filter((d) => index.has(d)), to = all.at(-1);
  if (!to) return null;
  const start = `${+to.slice(0, 4) - 1}${to.slice(4)}`, first = all.findIndex((d) => d >= start), days = all.slice(first);
  if (days.length < 120) return null; // 상장한 지 얼마 안 된 회사는 1년 위험이라고 부를 수 없다
  const of = (map) => { const all1 = all.map((d) => map.get(d)), p = all1.slice(first), r = returns(p); return { r, vol: yearly(r), dd: drawdown(p), rolling: (i) => (first + i >= WINDOW ? yearly(returns(all1.slice(first + i - WINDOW, first + i + 1))) : null) }; };
  const s = of(stock), x = of(index), tail = valueAtRisk(s.r), beta = fitBeta(new Map(days.map((d) => [d, stock.get(d)])), index, 5);
  // 주별 점: 하락률은 그 주의 가장 낮은 값을 써서 최대낙폭이 그래프에서 빠지지 않게 한다.
  const weekly = days.map((_, i) => i).filter((i) => (days.length - 1 - i) % 5 === 0).map((i) => { const low = (o) => Math.min(...o.dd.path.slice(Math.max(0, i - 4), i + 1)); return [days[i], low(s), low(x), s.rolling(i), x.rolling(i)].map((v) => (typeof v === 'string' ? v : r4(v))); });
  return {
    index: indexName, from: days[0], to, days: s.r.length, vol: r4(s.vol), indexVol: r4(x.vol), var95: r4(tail.var), cvar95: r4(tail.cvar),
    mdd: r4(s.dd.mdd), indexMdd: r4(x.dd.mdd), peak: days[s.dd.peak], trough: days[s.dd.trough], now: r4(s.dd.path.at(-1)),
    beta: beta && Object.fromEntries(Object.entries(beta).map(([k, v]) => [k, r4(v)])), weekly,
  };
}

/** 종목코드를 주면 그 회사만, 비우면 전체를 새로 구한다. 받지 못한 회사는 예전 값을 그대로 둔다. */
export async function updateRisk(only = []) {
  const out = existsSync(at('data/risk.json')) ? json('data/risk.json') : {}, index = {};
  const files = ['data/samsung.json', 'data/hynix.json', ...readdirSync(at('data/dart/')).filter((f) => f.endsWith('.json')).map((f) => `data/dart/${f}`)];
  for (const c of files.map(json).filter((c) => !only.length || only.includes(c.ticker))) {
    const kosdaq = c.sources.some((s) => s.url?.endsWith('.KQ')), name = kosdaq ? '코스닥' : '코스피';
    index[name] ??= await load(kosdaq ? '^KQ11' : '^KS11', '2y');
    const px = await load(`${c.ticker}.${kosdaq ? 'KQ' : 'KS'}`, '2y'), r = px && index[name] ? riskOf(px.closes, index[name].closes, name) : null;
    if (r) out[c.ticker] = r;
    console.log(r ? `${c.name}: 변동성 ${(r.vol * 100).toFixed(1)}%, 최대낙폭 ${(r.mdd * 100).toFixed(1)}%, 하루 VaR ${(r.var95 * 100).toFixed(1)}%, 베타 ${r.beta?.b.toFixed(2)} (${r.beta?.lo.toFixed(2)}~${r.beta?.hi.toFixed(2)})` : `${c.name}: 주가 기록이 모자라거나 받지 못했습니다.`);
  }
  writeFileSync(at('data/risk.json'), `{\n${Object.keys(out).sort().map((k) => `${JSON.stringify(k)}:${JSON.stringify(out[k])}`).join(',\n')}\n}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) { await updateRisk(process.argv.slice(2)); await import('../build.mjs'); }
