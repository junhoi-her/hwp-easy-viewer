// 검색·선택에 쓸 텍스트 API 비교 — getPageText 와 getPageTextLayout 이 담는 글자 수를 센다.
// 사용 : node text-layout.mjs <문서경로> [페이지번호(0부터)]
import fs from 'node:fs';
import path from 'node:path';

const [, , docPath, pageArg] = process.argv;
const page = Number(pageArg ?? 0);
const coreDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '../rhwp-core/node_modules/@rhwp/core');
const core = await import(new URL(`file:///${coreDir.replace(/\\/g, '/')}/rhwp.js`).href);
core.initSync({ module: fs.readFileSync(path.join(coreDir, 'rhwp_bg.wasm')) });

const doc = new core.HwpDocument(new Uint8Array(fs.readFileSync(docPath)));
const plain = doc.getPageText(page);
const layout = JSON.parse(doc.getPageTextLayout(page));
const runs = Array.isArray(layout) ? layout : (layout.runs ?? layout.textRuns ?? []);
const joined = runs.map((r) => r.text ?? '').join('');

console.log('getPageText 글자수', plain.length, JSON.stringify(plain.slice(0, 40)));
console.log('layout 최상위 키', Array.isArray(layout) ? '(배열)' : Object.keys(layout));
console.log('run 수', runs.length, '/ run 글자수', joined.length);
console.log('첫 run 키', runs[0] ? Object.keys(runs[0]) : '-');
console.log('첫 run 예', JSON.stringify(runs[0])?.slice(0, 300));
console.log('본문 앞부분', JSON.stringify(joined.slice(0, 80)));
