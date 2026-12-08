// Windows 앱(Tauri) — 문서를 이어 열 때 엔진 틀이 바뀌고 옛 틀이 버려지는지 확인한다.
// 사용 : node desktop-reopen.mjs <exe> <큰 문서> <작은 문서> <암호 문서> <암호> <검색어>
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , exe, bigDoc, smallDoc, lockedDoc, password, keyword] = process.argv;
const PORT = 9226;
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
const LOCAL = /^(https?:\/\/(tauri|ipc)\.localhost\/|data:|blob:)/;
const external = [];
const errors = [];
page.on('request', (r) => { if (!LOCAL.test(r.url())) external.push(r.url()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.waitForSelector('#btn_open', { state: 'attached' });   // 문서가 없을 때는 숨어 있다

const result = { steps: [] };
const frames = () => page.locator('iframe').count();
const pagesText = () => page.textContent('#spa_pages');

async function open(doc, label) {
  const before = await pagesText();
  const t0 = Date.now();
  await page.setInputFiles('#upd_file', doc);
  return { label, before, t0 };
}
async function settled(ctx) {
  await page.waitForFunction(
    (prev) => {
      const el = document.getElementById('spa_pages');
      return !el.hidden && el.textContent !== prev && document.querySelector('.page svg');
    },
    ctx.before, { timeout: 120000 },
  );
  await page.waitForTimeout(300);
  result.steps.push({ step: ctx.label, ms: Date.now() - ctx.t0, pages: await pagesText(), engineFrames: await frames() });
}

await settled(await open(bigDoc, '큰 문서'));
await settled(await open(smallDoc, '작은 문서'));
await settled(await open(bigDoc, '큰 문서 다시'));

// 검색 — 엔진 틀이 바뀐 뒤에도 글자 배치를 읽는지
await page.keyboard.press('Control+f');
await page.fill('#sbx_keyword', keyword);
await page.waitForFunction(() => /\d+\/\d+|0건/.test(document.getElementById('spa_searchCount').textContent), null, { timeout: 60000 });
result.search = await page.textContent('#spa_searchCount');
await page.keyboard.press('Escape');

// 암호 문서 : 오답 → 안내 → 정답
const ctx = await open(lockedDoc, '암호 문서');
await page.waitForSelector('#dlg_password[open], dialog[open]', { timeout: 30000 });
const input = page.locator('dialog[open] input');
await input.fill('wrong-password');
await input.press('Enter');
await page.waitForTimeout(1500);
result.wrongPasswordNotice = (await page.locator('dialog[open]').innerText()).split('\n').filter(Boolean)[1] ?? '';
await input.fill(password);
await input.press('Enter');
await settled(ctx);

// 인쇄 준비
await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
await page.click('#btn_more');
await page.click('#btn_print');
if (await page.locator('#dlg_print[open]').count()) await page.click('#btn_printOk');   // 여러 쪽 문서는 쪽 고르기 창이 뜬다(기본 : 전체)
await page.waitForFunction(() => window.__printed === true, null, { timeout: 120000 });
result.printPages = await page.locator('#sec_print .print-page').count();

result.external = external;
result.errors = errors;
console.log(JSON.stringify(result, null, 2));
await browser.close().catch(() => {});
app.kill();
