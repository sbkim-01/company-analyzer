// 숫자 표시. 재무제표 금액의 단위는 전부 백만원이다.
const nf = (d) => new Intl.NumberFormat('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const minus = (s) => s.replace('-', '−');

export const DASH = '자료 없음';
export const num = (v, d = 0) => (isNum(v) ? minus(nf(d).format(v)) : DASH);
export const pct = (v, d = 1) => (isNum(v) ? `${num(v * 100, d)}%` : DASH);
export const times = (v, d = 2) => (isNum(v) ? `${num(v, d)}배` : DASH);
export const won = (v) => (isNum(v) ? `${num(v)}원` : DASH);
/** 백만원 → 조·억 원 */
export const jo = (v, d = 1) => {
  if (d === 0 && Math.abs(v) >= 1e6 && Math.abs(v) < 1e7) d = 1; // 10조 미만은 반올림하면 차이가 사라져 소수 한 자리를 남긴다
  if (!isNum(v)) return DASH;
  if (Math.abs(v) >= 1e6) return `${num(v / 1e6, d)}조`;
  return `${num(v / 100)}억`;
};
export const pp = (v, d = 1) => (isNum(v) ? `${v > 0 ? '+' : ''}${num(v * 100, d)}%p` : DASH);
export const signedPct = (v, d = 1) => (isNum(v) ? `${v > 0 ? '+' : ''}${num(v * 100, d)}%` : DASH);
/** 앞말의 받침에 맞는 조사를 붙인다. josa('201조', '이', '가') → '201조가' */
export const josa = (word, withFinal, without) => {
  const c = word.charCodeAt(word.length - 1);
  return word + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? withFinal : without);
};
