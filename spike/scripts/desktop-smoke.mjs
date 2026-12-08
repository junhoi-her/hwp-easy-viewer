// Windows 앱(Tauri) 스모크 테스트 — 실제 exe 를 띄우고 WebView2 에 CDP 로 붙어 확인한다.
// 사용 : node desktop-smoke.mjs <exe> <문서경로> <검색어> <출력폴더>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , exe, docPath, keyword, outDir] = process.argv;
const PORT = 9224;
const app = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  stdio: 'ignore',
});

let browser;
for (let i = 0; i < 40 && !browser; i++) {
  await new Promise((r) => setTimeout(r, 500));
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null);
}
if (!browser) {
  app.kill();
  throw new Error('WebView2 에 연결하지 못했습니다');
}
const page = browser.contexts()[0].pages()[0];
// 앱 내부 : 자산(tauri.localhost)·셸 IPC(ipc.localhost)·data/blob. 그 밖은 외부로 센다.
const LOCAL = /^(https?:\/\/(tauri|ipc)\.localhost\/|data:|blob:)/;
const external = [];
const errors = [];
page.on('request', (r) => { if (!LOCAL.test(r.url())) external.push(r.url()); });
await page.waitForLoadState('domcontentloaded');
const origin = new URL(page.url()).origin;
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.waitForSelector('#btn_open', { state: 'attached' });   // 문서가 없을 때는 숨어 있다
const t0 = Date.now();
await page.setInputFiles('#upd_file', docPath);
await page.waitForSelector('.page svg', { timeout: 60000 });
const openMs = Date.now() - t0;
const pages = await page.locator('.page').count();
await fs.promises.mkdir(outDir, { recursive: true });

await page.keyboard.press('Control+f');
await page.fill('#sbx_keyword', keyword);
await page.waitForFunction(() => /\d+\/\d+|0건/.test(document.getElementById('spa_searchCount').textContent), null, { timeout: 60000 });
const count = await page.textContent('#spa_searchCount');
await page.waitForTimeout(500);
await page.screenshot({ path: path.join(outDir, 'desktop-search.png') });

// 외부 사이트로 이동 시도 → 셸이 막아야 한다
const before = page.url();
await page.evaluate(() => { location.href = 'https://example.com/'; });
await page.waitForTimeout(1500);
const navBlocked = page.url() === before;

await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
await page.click('#btn_more');   // 더보기 메뉴 안에 있다
await page.click('#btn_print');
if (await page.locator('#dlg_print[open]').count()) await page.click('#btn_printOk');   // 여러 쪽 문서는 쪽 고르기 창이 뜬다(기본 : 전체)
await page.waitForFunction(() => window.__printed === true, null, { timeout: 120000 });
const printPages = await page.locator('#sec_print .print-page').count();

console.log(JSON.stringify({ origin, openMs, pages, count, navBlocked, printPages, external, errors }, null, 2));
await browser.close().catch(() => {});
app.kill();
