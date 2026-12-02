// Windows 앱 파일 연결 확인 — exe 를 문서 경로 인자로 실행하면 그 문서가 바로 열려야 한다.
// 사용 : node desktop-launch.mjs <exe> <문서경로> <출력폴더>
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , exe, docPath, outDir] = process.argv;
const PORT = 9225;
const app = spawn(exe, [docPath], {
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
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

await page.waitForSelector('.page svg', { timeout: 60000 });
const title = await page.textContent('#spa_title');
const pages = await page.locator('.page').count();

// 같은 문서를 다시 달라고 해도 주지 않아야 한다(한 번만 넘긴다)
const second = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('opened_file_name'));

// 임의 경로를 읽는 명령은 없어야 한다
const arbitrary = await page.evaluate(() =>
  window.__TAURI_INTERNALS__.invoke('read_file', { path: 'C:/Windows/win.ini' }).then(() => 'READ!', (e) => `거부: ${e}`));

await page.click('#btn_more');   // 더보기 메뉴 안에 있다
await page.click('#btn_about');
await page.waitForSelector('#dlg_about[open]');
const items = await page.locator('#sec_licenses summary').allTextContents();
fs.mkdirSync(outDir, { recursive: true });
await page.screenshot({ path: path.join(outDir, 'desktop-about.png') });

console.log(JSON.stringify({ title, pages, second, arbitrary, items, errors }, null, 2));
await browser.close().catch(() => {});
app.kill();
