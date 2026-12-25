import { regress, returns } from '../src/calc.js';

// 야후 파이낸스에서 종가, 52주 범위, 1년 베타를 구한다. 공식 API가 아니라 막힐 수 있으므로, 실패하면 빈칸으로 두고 화면에서 직접 넣는다.
export const load = async (symbol, range = '1y', interval = '1d') => {
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(15000) });
    const q = (await r.json()).chart.result[0], day = (t) => new Date((t + 9 * 3600) * 1000).toISOString().slice(0, interval === '1mo' ? 7 : 10), close = q.indicators.quote[0].close;
    return { price: q.meta.regularMarketPrice, date: day(q.meta.regularMarketTime), high52: q.meta.fiftyTwoWeekHigh ?? null, low52: q.meta.fiftyTwoWeekLow ?? null, closes: new Map(q.timestamp.map((t, i) => [day(t), close[i]]).filter(([, v]) => v > 0)) };
  } catch { return null; }
};
/** 두 가격 기록에서 겹치는 날을 끝에서부터 step 간격으로 뽑아 회귀한다. */
export function fitBeta(stock, index, step) {
  const days = [...stock.keys()].filter((d) => index.has(d)), pts = days.filter((_, i) => (days.length - 1 - i) % step === 0);
  return regress(returns(pts.map((d) => index.get(d))), returns(pts.map((d) => stock.get(d))));
}
/** step 간격 수익률로 구한 베타. 수익률이 30개에 못 미치면 null. */
export const beta = (stock, index, step) => fitBeta(stock, index, step)?.b ?? null;
export async function quote(ticker, kosdaq) {
  const s = `${ticker}.${kosdaq ? 'KQ' : 'KS'}`, x = kosdaq ? '^KQ11' : '^KS11';
  const [stock, index, stock5, index5] = await Promise.all([load(s), load(x), load(s, '5y', '1mo'), load(x, '5y', '1mo')]);
  return stock && { ...stock, beta1: index ? beta(stock.closes, index.closes, 5) : null, beta5: stock5 && index5 ? beta(stock5.closes, index5.closes, 1) : null };
}
/** 우선주 가격. 종목코드 끝자리가 5, 7이거나 나중에 발행한 것은 K다. */
export async function prefQuote(ticker) {
  for (const end of ['5', '7', 'K']) { const price = (await load(`${ticker.slice(0, 5)}${end}.KS`))?.price; if (price > 0) return price; }
  return null;
}
