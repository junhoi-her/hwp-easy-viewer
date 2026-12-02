// 공통 웹 모듈 스모크 테스트 — 로컬 정적 서버로 web/ 을 띄워 Chrome 에서 확인한다.
// 사용 : node web-smoke.mjs <문서경로> <검색어> <출력폴더>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , docPath, keyword, outDir] = process.argv;
const webRoot = 'D:/app/HwpEasyViewer/web';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(webRoot, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(path.normalize(webRoot)) || !fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
const external = [];
const errors = [];
page.on('request', (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) external.push(r.url()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto(origin + '/');
const t0 = Date.now();
await page.setInputFiles('#upd_file', docPath);
await page.waitForSelector('.page svg', { timeout: 60000 });
const openMs = Date.now() - t0;
const pages = await page.locator('.page').count();
const renderedAtStart = await page.locator('.page svg').count();
await fs.promises.mkdir(outDir, { recursive: true });
await page.screenshot({ path: path.join(outDir, 'smoke-open.png') });

// 검색
await page.keyboard.press('Control+f');
await page.fill('#sbx_keyword', keyword);
await page.waitForFunction(() => /\d+\/\d+|0건/.test(document.getElementById('spa_searchCount').textContent), null, { timeout: 60000 });
const count1 = await page.textContent('#spa_searchCount');
await page.keyboard.press('Enter');
await page.keyboard.press('Enter');
await page.waitForTimeout(500);
const count2 = await page.textContent('#spa_searchCount');
const curHits = await page.locator('.hit-layer div.current').count();
await page.screenshot({ path: path.join(outDir, 'smoke-search.png') });

// 끝까지 스크롤해 가상화(해제) 확인
await page.evaluate(async () => {
  const v = document.getElementById('sec_viewport');
  for (let i = 0; i < 40; i++) { v.scrollTop += v.clientHeight; await new Promise((r) => setTimeout(r, 30)); }
});
await page.waitForTimeout(400);
const renderedAfterScroll = await page.locator('.page svg').count();

// 텍스트 선택 → 복사될 문자열
const selected = await page.evaluate(() => {
  const span = [...document.querySelectorAll('.text-layer span')].find((s) => s.textContent.trim().length > 4);
  if (!span) return null;
  const r = document.createRange(); r.selectNodeContents(span);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  return sel.toString();
});

// 인쇄 : 대화상자 대신 print 미디어로 PDF 를 뽑아 인쇄 CSS 를 확인한다.
await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
await page.click('#btn_more');   // 더보기 메뉴 안에 있다
await page.click('#btn_print');
if (await page.locator('#dlg_print[open]').count()) await page.click('#btn_printOk');   // 여러 쪽 문서는 쪽 고르기 창이 뜬다(기본 : 전체)
await page.waitForFunction(() => window.__printed === true, null, { timeout: 120000 });
const printPages = await page.locator('#sec_print .print-page').count();
const pdfPath = path.join(outDir, 'smoke-print.pdf');
await page.pdf({ path: pdfPath, preferCSSPageSize: true, printBackground: true });
const pdfSize = fs.statSync(pdfPath).size;

console.log(JSON.stringify({ openMs, pages, renderedAtStart, count1, count2, curHits, renderedAfterScroll, selected, printPages, pdfSize, external, errors }, null, 2));
await browser.close();
server.close();
