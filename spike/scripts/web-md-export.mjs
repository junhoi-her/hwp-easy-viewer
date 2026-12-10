// MD 내보내기(실험) 확인 (로컬 서버 + Chrome).
// 사용 : node web-md-export.mjs <샘플폴더> <출력폴더>
// 저장 대화상자(showSaveFilePicker)를 흉내 내 결과 바이트를 받아 출력폴더에 둔다(실제 문서 내용 — 로컬 전용, spike/out 아래에 둔다).
// 확인 : 메뉴 항목·확인 창·저장 결과(.md / .zip), ZIP 구조(이름·CRC), 외부 요청 0건, 페이지 오류 0건.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , sampleDir, outDir] = process.argv;
const webRoot = 'D:/app/EasyHwpViewer/web';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(webRoot, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(path.normalize(webRoot)) || !fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'text/plain; charset=utf-8' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

/** ZIP 목록을 읽고 CRC 를 다시 계산해 맞는지 본다 */
function checkZip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const names = [];
  let crcOk = true;
  for (let i = 0; i < count; i++) {
    const nameLen = buf.readUInt16LE(at + 28);
    const flags = buf.readUInt16LE(at + 8);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 24);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString(flags & 0x0800 ? 'utf8' : 'latin1');
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if ((zlib.crc32(buf.subarray(dataAt, dataAt + size)) >>> 0) !== crc) {
      crcOk = false;
    }
    names.push(name);
    at += 46 + nameLen;
  }
  return { names, crcOk };
}

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
const errors = [];
const external = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('request', (r) => {
  const u = r.url();
  if (!u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    external.push(u);
  }
});
await page.addInitScript(() => {
  window.__saved = null;
  window.showSaveFilePicker = async (opts) => ({
    createWritable: async () => {
      const chunks = [];
      return {
        write: async (b) => chunks.push(b),
        close: async () => {
          const blob = new Blob(chunks);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          window.__saved = { name: opts.suggestedName, b64: btoa(Array.from(bytes, (x) => String.fromCharCode(x)).join('')) };
        },
      };
    },
  });
});
await page.goto(origin + '/');
fs.mkdirSync(outDir, { recursive: true });

const rows = [];
for (const name of fs.readdirSync(sampleDir).filter((f) => /\.hwpx?$/i.test(f) && !f.startsWith('암호'))) {
  await page.setInputFiles('#upd_file', path.join(sampleDir, name));
  await page.waitForFunction((n) => document.title.startsWith(n), name, { timeout: 60000 });
  await page.waitForSelector('.page svg', { timeout: 60000 });
  const t0 = Date.now();
  await page.click('#btn_more');
  await page.click('#btn_exportMd');
  await page.waitForSelector('#dlg_export[open]', { timeout: 120000 });
  const ms = Date.now() - t0;
  const summary = await page.textContent('#spa_exportSummary');
  const fileName = await page.textContent('#spa_exportName');
  await page.evaluate(() => { window.__saved = null; });
  await page.click('#btn_exportSave');
  await page.waitForFunction(() => window.__saved, null, { timeout: 120000 });
  const saved = await page.evaluate(() => window.__saved);
  const buf = Buffer.from(saved.b64, 'base64');
  fs.writeFileSync(path.join(outDir, saved.name), buf);
  const status = await page.textContent('#sec_status');
  const row = { name: name.slice(0, 24), ms, file: fileName === saved.name ? path.extname(saved.name) : `이름 다름 ${saved.name}`, size: buf.length, summary, status };
  if (saved.name.endsWith('.zip')) {
    const z = checkZip(buf);
    row.zip = `${z.names.length}개, md ${z.names.filter((n) => n.endsWith('.md')).length}, crc ${z.crcOk ? '정상' : '오류'}`;
  }
  rows.push(row);
}

// 취소 흐름 : 확인 창에서 취소하면 저장하지 않는다
await page.click('#btn_more');
await page.click('#btn_exportMd');
await page.waitForSelector('#dlg_export[open]', { timeout: 120000 });
await page.evaluate(() => { window.__saved = null; });
await page.click('#btn_exportCancel');
await page.waitForTimeout(300);
const cancelOk = await page.evaluate(() => window.__saved === null && !document.getElementById('dlg_export').open);

await page.click('#btn_more');
await page.screenshot({ path: path.join(outDir, 'menu.png') });

console.table(rows);
console.log({ cancelOk, errors, external });
await browser.close();
server.close();
