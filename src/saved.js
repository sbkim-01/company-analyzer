// 브라우저에 저장하는 자료. 기본 회사는 사용자가 고친 칸만 따로 담는다. 그래야 기본 자료를 고쳐 올렸을 때 나머지 칸이 새 숫자로 바뀐다.
import { isNum } from './format.js';

const clean = (v) => (isNum(v) ? v : null);
const rowsOf = (c) => [...(c.periods || []).map((p) => [`periods.${p.label}`, p]), ...(c.latest ? [['latest', c.latest]] : []), ...(c.latestPrev ? [['latestPrev', c.latestPrev]] : [])];
/** 고칠 수 있는 칸을 [경로, 값]으로 늘어놓는다. 저장본에 아예 없는 칸은 사용자가 비운 것이 아니므로 뺀다. */
function cells(c, keys) {
  const out = [], take = (at, row, names) => { for (const k of names) if (k in row) out.push([`${at}.${k}`, clean(row[k])]); };
  for (const [at, row] of rowsOf(c)) take(at, row, keys.row);
  take('market', c.market || {}, keys.market);
  return out;
}
const shape = (c) => [...(c.periods || []).map((p) => String(p.label)), c.latest ? 'latest' : ''].join('|');

/**
 * 회사 자료를 통째로 담은 예전 저장본에서 사용자가 고친 칸만 골라낸다.
 * legacy에는 공시를 잘못 읽어 실었던 예전 기본값이 있다. 그 값과 같은 칸은 사용자가 고친 것이 아니므로 새 숫자를 쓴다.
 * 연도 구성이 기본 자료와 다르면 칸을 짝지을 수 없어 null을 낸다.
 */
export function editsFrom(saved, base, keys, legacy = {}) {
  if (shape(saved) !== shape(base)) return null;
  const now = new Map(cells(base, keys)), edits = {};
  let replaced = 0;
  for (const [path, v] of cells(saved, keys)) {
    const b = now.get(path) ?? null;
    if (v === b) continue;
    if (path in legacy && clean(legacy[path]) === v) replaced++; else edits[path] = { v, was: b };
  }
  return { edits, replaced };
}

/** 기본 자료에 고친 칸을 덧씌운다. stale은 고친 뒤에 기본 숫자가 바뀌었거나 그 칸이 없어진 경로다. */
export function applyEdits(base, edits) {
  const c = { ...base, periods: base.periods.map((p) => ({ ...p })), market: { ...base.market }, ...(base.latest ? { latest: { ...base.latest } } : {}), ...(base.latestPrev ? { latestPrev: { ...base.latestPrev } } : {}) };
  const rows = new Map([...rowsOf(c), ['market', c.market]]), stale = [];
  for (const [path, { v, was }] of Object.entries(edits || {})) {
    const i = path.lastIndexOf('.'), row = rows.get(path.slice(0, i)), k = path.slice(i + 1);
    if (!row) { stale.push(path); continue; }
    if (clean(row[k]) !== was) stale.push(path);
    row[k] = v;
    if (path === 'market.price') delete c.market.priceDate; // 직접 넣은 주가에는 종가 날짜가 없다
  }
  return { company: c, stale };
}

/** 칸 하나를 고친다. 기본 숫자와 같아지면 고친 기록을 지운다. */
export function putEdit(edits, base, path, v) {
  const i = path.lastIndexOf('.'), row = new Map([...rowsOf(base), ['market', base.market]]).get(path.slice(0, i)), b = clean(row?.[path.slice(i + 1)]), out = { ...edits };
  if (v === b) delete out[path]; else out[path] = { v, was: b };
  return out;
}

/** 저장소나 파일에서 읽은 고친 칸을 믿지 않고 모양을 확인한다. */
export function cleanEdits(edits, keys) {
  const ok = (path) => { const i = path.lastIndexOf('.'), at = path.slice(0, i), k = path.slice(i + 1); return at === 'market' ? keys.market.includes(k) : (/^(periods\..+|latest|latestPrev)$/.test(at) && keys.row.includes(k)); };
  return Object.fromEntries(Object.entries(edits && typeof edits === 'object' ? edits : {}).filter(([p, e]) => ok(p) && e && typeof e === 'object' && (e.v === null || isNum(e.v))).map(([p, e]) => [p, { v: e.v, was: clean(e.was) }]));
}
