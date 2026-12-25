// src의 모듈·스타일·데이터를 dist/index.html 한 파일로 묶는다. (더블클릭으로 열 수 있게 외부 의존성 없음)
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
const MODULES = ['src/format.js', 'src/calc.js', 'src/model.js', 'src/saved.js', 'src/charts.js', 'src/app.js'];

// 모듈끼리의 import/export만 걷어낸다. 이름이 겹치면 문법 오류로 바로 드러난다.
const strip = (code) => code
  .replace(/^import[\s\S]*?from\s+['"]\.[^'"]*['"];?\s*$/gm, '')
  .replace(/^export\s+(?=(const|let|function|class|async)\b)/gm, '');

const js = MODULES.map((m) => `// ---- ${m}\n${strip(read(m))}`).join('\n');
if (/^\s*(import|export)\s/m.test(js)) throw new Error('걷어내지 못한 import/export가 남아 있습니다.');
new vm.Script(`{const BUILTIN=[],LEGACY={};${js}\n}`, { filename: 'bundle.js' }); // 이름 충돌 같은 문법 오류면 여기서 멈춘다
// 첫 회사가 처음 열 때 보이는 회사. data/dart에는 tools/add.mjs로 불러온 회사가 쌓인다.
const added = existsSync(join(root, 'data/dart')) ? readdirSync(join(root, 'data/dart')).filter((f) => f.endsWith('.json')).sort().map((f) => `data/dart/${f}`) : [];
const COMPANIES = ['data/samsung.json', 'data/hynix.json', ...added];
// 주가 위험은 tools/risk.mjs가 종목코드별로 모아 둔 파일에서 붙인다.
const risk = existsSync(join(root, 'data/risk.json')) ? JSON.parse(read('data/risk.json')) : {};
const data = JSON.stringify(COMPANIES.map((p) => JSON.parse(read(p))).map((c) => (risk[c.ticker] ? { ...c, risk: risk[c.ticker] } : c))).replace(/</g, '\\u003c');

const html = read('src/index.html')
  .replace('/*__CSS__*/', () => read('src/style.css'))
  .replace('/*__DATA__*/', () => `const BUILTIN = ${data};\nconst LEGACY = ${JSON.stringify(JSON.parse(read('data/legacy.json')))};`)
  .replace('/*__JS__*/', () => js.replace(/<\/script/gi, '<\\/script'));
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist/index.html'), html);
console.log(`dist/index.html ${(Buffer.byteLength(html) / 1024).toFixed(0)}KB, 회사 ${COMPANIES.length}곳`);
