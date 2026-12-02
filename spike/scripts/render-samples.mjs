// rhwp 렌더링 스파이크 — 샘플 문서를 SVG 로 그려 보고, 실행 중 네트워크 시도가 있는지 센다.
// 사용 : node render-samples.mjs <샘플폴더> <출력폴더> [페이지수]
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { createRequire } from 'node:module';

const [, , sampleDir, outDir, pagesArg] = process.argv;
const MAX_PAGES = Number(pagesArg ?? 3);

// 네트워크 시도를 가로채 기록한다(실제 연결은 막는다).
const netAttempts = [];
const block = (name) => (...args) => {
  netAttempts.push(`${name} ${String(args[0]).slice(0, 120)}`);
  throw new Error(`네트워크 차단: ${name}`);
};
globalThis.fetch = block('fetch');
http.request = block('http.request');
http.get = block('http.get');
https.request = block('https.request');
https.get = block('https.get');
net.connect = block('net.connect');
net.createConnection = block('net.createConnection');

const coreDir = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '../rhwp-core/node_modules/@rhwp/core');
const core = await import(new URL(`file:///${coreDir.replace(/\\/g, '/')}/rhwp.js`).href);
core.initSync({ module: fs.readFileSync(path.join(coreDir, 'rhwp_bg.wasm')) });
console.log('rhwp version', core.version());

fs.mkdirSync(outDir, { recursive: true });
const summary = [];

for (const name of fs.readdirSync(sampleDir).filter((f) => /\.hwpx?$/i.test(f))) {
  const row = { name, ok: false };
  const t0 = performance.now();
  try {
    const doc = new core.HwpDocument(new Uint8Array(fs.readFileSync(path.join(sampleDir, name))));
    row.openMs = Math.round(performance.now() - t0);
    row.pages = doc.pageCount();

    const t1 = performance.now();
    const n = Math.min(MAX_PAGES, row.pages);
    const base = String(summary.length + 1).padStart(2, '0');
    let extRefs = 0;
    let textChars = 0;
    for (let p = 0; p < n; p++) {
      const svg = doc.renderPageSvg(p);
      // 외부 리소스 참조(href/src 에 http) 가 있으면 오프라인 위반 후보다.
      extRefs += (svg.match(/(href|src)\s*=\s*["']https?:/gi) ?? []).length;
      fs.writeFileSync(path.join(outDir, `${base}_p${p + 1}.svg`), svg);
      textChars += doc.getPageText(p).length;
    }
    row.renderMsPerPage = Math.round((performance.now() - t1) / n);
    row.extRefs = extRefs;
    row.textChars = textChars;
    row.file = base;
    row.ok = true;
    doc.free?.();
  } catch (e) {
    row.error = String(e?.message ?? e).slice(0, 200);
  }
  summary.push(row);
  console.log(JSON.stringify(row));
}

console.log('네트워크 시도', netAttempts.length, netAttempts);
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({ summary, netAttempts }, null, 2));
