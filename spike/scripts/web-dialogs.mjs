// 암호 문서 열기·앱 정보 창 확인 (로컬 서버 + Chrome).
// 사용 : node web-dialogs.mjs <암호문서> <암호> <출력폴더>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , docPath, password, outDir] = process.argv;
const webRoot = 'D:/app/HwpEasyViewer/web';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };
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

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(origin + '/');
fs.mkdirSync(outDir, { recursive: true });

// 1) 암호 문서 → 창 → 오답 → 안내 → 정답
await page.setInputFiles('#upd_file', docPath);
await page.waitForSelector('#dlg_password[open]');
const firstMsg = await page.textContent('#spa_passwordMsg');
await page.fill('#sct_password', 'wrong-pass');
await page.click('#btn_passwordOk');
await page.waitForFunction(() => document.getElementById('spa_passwordMsg').textContent.includes('맞지 않'));
const wrongMsg = await page.textContent('#spa_passwordMsg');
await page.screenshot({ path: path.join(outDir, 'password-wrong.png') });
await page.fill('#sct_password', password);
await page.click('#btn_passwordOk');
await page.waitForSelector('.page svg', { timeout: 60000 });
const pages = await page.locator('.page').count();
const inputCleared = (await page.inputValue('#sct_password')) === '';

// 2) 취소 흐름 — 다시 열고 취소하면 기존 문서가 그대로여야 한다
await page.setInputFiles('#upd_file', docPath);
await page.waitForSelector('#dlg_password[open]');
await page.click('#btn_passwordCancel');
await page.waitForTimeout(300);
const pagesAfterCancel = await page.locator('.page').count();

// 3) 앱 정보, 오픈소스 라이선스 고지 펼치기
await page.click('#btn_more');   // 더보기 메뉴 안에 있다
await page.click('#btn_about');
await page.waitForSelector('#dlg_about[open]');
const version = await page.textContent('#spa_version');
const aboutHasLicenses = await page.locator('#dlg_about .licenses').count();
await page.screenshot({ path: path.join(outDir, 'about-only.png') });
await page.click('#btn_aboutClose');
await page.click('#btn_more');
await page.click('#btn_licenses');
await page.waitForSelector('#dlg_licenses[open]');
const intro = await page.locator('#dlg_licenses > p').textContent();
const items = (await page.locator('#sec_licenses summary').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
await page.screenshot({ path: path.join(outDir, 'licenses-list.png') });
await page.locator('#sec_licenses details').first().locator('summary').click();
await page.waitForFunction(() => document.querySelector('#sec_licenses pre')?.textContent.length > 100);
const licLen = await page.evaluate(() => document.querySelector('#sec_licenses pre').textContent.length);
await page.screenshot({ path: path.join(outDir, 'about.png') });

console.log(JSON.stringify({ firstMsg, wrongMsg, pages, inputCleared, pagesAfterCancel, version, aboutHasLicenses, intro, items, licLen, errors }, null, 2));
await browser.close();
server.close();
