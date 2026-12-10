// 인쇄할 쪽 고르기 확인 (로컬 서버 + Chrome).
// 전체 / 현재 쪽 / 범위(1-5, 1,3,6~7) 를 골랐을 때 고른 쪽만 인쇄용으로 펼쳐지는지, 잘못 적으면 안내가 뜨는지 본다.
// 실제 인쇄는 하지 않는다 — 화면 스크립트가 돌기 전에 window.print 를 빈 함수로 바꿔 둔다.
// 사용 : node web-print-range.mjs <여러 쪽 문서> [화면 갈무리 폴더]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , doc, shotDir] = process.argv;
const webRoot = 'D:/app/EasyHwpViewer/web';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml' };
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

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const context = await browser.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
// 인쇄 막기 : 어떤 화면 스크립트보다 먼저 실행된다
await context.addInitScript(() => {
  window.__printCalls = 0;
  window.print = () => { window.__printCalls++; };
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.setInputFiles('#upd_file', doc);
await page.waitForSelector('.page svg', { timeout: 120000 });
const total = await page.locator('.page').count();

const calls = () => page.evaluate(() => window.__printCalls);
async function openDialog() {
  await page.click('#btn_more');
  await page.click('#btn_print');
  await page.waitForSelector('#dlg_print[open]');
}
// 인쇄용으로 펼쳐진 쪽 : 개수와, 각 쪽의 크기(mm)
const printed = () => page.evaluate(() => [...document.querySelectorAll('#sec_print .print-page')].length);
// 인쇄용 쪽이 화면의 어느 쪽과 같은 그림인지 — 그림 요소 수로 견준다(쪽마다 다르다)
const printedSignature = () => page.evaluate(() =>
  [...document.querySelectorAll('#sec_print .print-page > svg')].map((s) => s.querySelectorAll('*').length));

/** 고르고 "인쇄"를 누른 뒤, 인쇄가 불렸는지와 펼쳐진 쪽 수를 돌려준다. */
async function run(label, pick) {
  const before = await calls();
  await openDialog();
  const labels = { all: await page.textContent('#spa_printAll'), current: await page.textContent('#spa_printCurrent') };
  await pick();
  await page.click('#btn_printOk');
  await page.waitForTimeout(200);
  const stillOpen = (await page.locator('#dlg_print[open]').count()) > 0;
  if (stillOpen) {
    const message = await page.textContent('#spa_printMsg');
    await page.click('#btn_printCancel');
    return { label, labels, printCalled: (await calls()) - before, message };
  }
  await page.waitForFunction((n) => window.__printCalls > n, before, { timeout: 120000 });
  return { label, labels, printCalled: (await calls()) - before, printPages: await printed(), sizes: await printedSignature() };
}
const range = (text) => async () => { await page.fill('#txt_printRange', text); };

const result = { total, cases: [] };
result.cases.push(await run('전체', async () => {}));
const all = result.cases[0].sizes;

// 3쪽이 화면 가운데에 오게 한 뒤 "현재 쪽"
await page.evaluate(() => {
  const vp = document.getElementById('sec_viewport');
  const el = document.querySelectorAll('.page')[2];
  vp.scrollTop = el.offsetTop + el.offsetHeight / 2 - vp.clientHeight / 2;
});
await page.waitForTimeout(300);
result.cases.push(await run('현재 쪽(3쪽)', async () => { await page.check('#rdo_printCurrent'); }));
result.cases.push(await run('범위 1-5', range('1-5')));
result.cases.push(await run('범위 1,3,6~7', range('1,3,6~7')));
result.cases.push(await run('범위 7-6, 3 1 (거꾸로·띄어쓰기)', range('7-6, 3 1')));
result.cases.push(await run('잘못 적음 abc', range('abc')));
result.cases.push(await run(`없는 쪽 ${total + 1}`, range(String(total + 1))));
result.cases.push(await run('빈 범위', async () => { await page.check('#rdo_printRange'); }));

// 고른 쪽이 맞는지 : 인쇄용 그림을 "전체"로 뽑았을 때의 같은 쪽과 견준다
const expect = { '현재 쪽(3쪽)': [2], '범위 1-5': [0, 1, 2, 3, 4], '범위 1,3,6~7': [0, 2, 5, 6], '범위 7-6, 3 1 (거꾸로·띄어쓰기)': [0, 2, 5, 6] };
for (const c of result.cases) {
  if (expect[c.label]) {
    c.rightPages = JSON.stringify(c.sizes) === JSON.stringify(expect[c.label].map((p) => all[p]));
  }
  delete c.sizes;
}

// 취소 · Esc 는 인쇄를 부르지 않는다
const before = await calls();
await openDialog();
if (shotDir) {
  await fs.promises.mkdir(shotDir, { recursive: true });
  await page.fill('#txt_printRange', '1,3,6-7');
  await page.screenshot({ path: path.join(shotDir, 'print-dialog.png') });
}
await page.click('#btn_printCancel');
await openDialog();
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
result.cancel = { dialogClosed: (await page.locator('#dlg_print[open]').count()) === 0, printCalled: (await calls()) - before };

result.errors = errors;
console.log(JSON.stringify(result, null, 2));
await browser.close();
server.close();
