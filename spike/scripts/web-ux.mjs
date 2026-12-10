// 쪽 표시·쪽 이동, 몰입형(위 바 감추기), 화면 테마 확인 (로컬 서버 + Chrome, 터치 흉내).
// 사용 : node web-ux.mjs <여러 쪽 문서> [화면 갈무리 폴더]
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
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
const context = await browser.newContext({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
await context.addInitScript(() => { window.print = () => {}; });   // 실제 인쇄 금지
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
if (shotDir) await fs.promises.mkdir(shotDir, { recursive: true });
const shot = (name) => (shotDir ? page.screenshot({ path: path.join(shotDir, name) }) : null);

async function openDoc() {
  await page.goto(url);
  await page.setInputFiles('#upd_file', doc);
  await page.waitForSelector('.page svg', { timeout: 120000 });
  await page.waitForTimeout(300);
}
const pill = () => page.textContent('#btn_pageNow');
// 화면의 한 점 아래에 있는 문서 위치(쪽, 쪽 안 세로 비율)
const under = (x, y) => page.evaluate(([px, py]) => {
  const el = document.elementFromPoint(px, py)?.closest('.page');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return `${el.dataset.page}:${((py - r.top) / r.height).toFixed(3)}`;
}, [x, y]);

const result = {};
await openDoc();
const total = await page.locator('.page').count();

// ---- 쪽 표시 · 쪽 이동 ----
result.pill = { atOpen: await pill() };
await page.evaluate(() => {
  const vp = document.getElementById('sec_viewport');
  const el = document.querySelectorAll('.page')[3];
  vp.scrollTop = el.offsetTop + 50;
});
await page.waitForTimeout(300);
result.pill.afterScrollTo4 = await pill();
await page.tap('#btn_pageNow');
await page.waitForSelector('#dlg_goto[open]');
await page.fill('#num_goto', String(total + 5));
await page.tap('#btn_gotoOk');
result.pill.badNumberMsg = await page.textContent('#spa_gotoMsg');
result.pill.dialogStaysOpen = (await page.locator('#dlg_goto[open]').count()) === 1;
await page.fill('#num_goto', '7');
await page.tap('#btn_gotoOk');
await page.waitForTimeout(400);
result.pill.afterGoto7 = await pill();
result.pill.topPage = await under(206, 100);

// ---- 몰입형 ----
const before = await under(206, 500);
await page.tap('#sec_viewport', { position: { x: 206, y: 440 } });
await page.waitForTimeout(300);
result.immersive = {
  on: await page.evaluate(() => document.body.classList.contains('immersive')),
  toolbarHidden: !(await page.isVisible('#hea_toolbar')),
  samePlaceAfterHide: (await under(206, 500)) === before,
};
await shot('ux-immersive.png');
await page.waitForTimeout(1800);
result.immersive.pillFadesOut = await page.evaluate(() => document.getElementById('btn_pageNow').classList.contains('faded'));
await page.tap('#sec_viewport', { position: { x: 206, y: 440 } });
await page.waitForTimeout(300);
result.immersive.offAgain = !(await page.evaluate(() => document.body.classList.contains('immersive')));
result.immersive.samePlaceAfterShow = (await under(206, 500)) === before;
// 검색 줄이 열려 있으면 눌러도 감추지 않는다
await page.tap('#btn_search');
await page.tap('#sec_viewport', { position: { x: 206, y: 500 } });
result.immersive.keptWhileSearching = !(await page.evaluate(() => document.body.classList.contains('immersive')));
await page.tap('#btn_closeSearch');

// ---- 테마 ----
result.theme = { atStart: await page.evaluate(() => document.documentElement.dataset.theme) };
for (const name of ['sepia', 'dark', 'dark-invert']) {
  await page.tap('#btn_more');
  await page.tap('#btn_theme');
  await page.waitForSelector('#dlg_theme[open]');
  await page.check(`#dlg_theme input[value="${name}"]`);
  result.theme[name] = await page.evaluate(() => ({
    applied: document.documentElement.dataset.theme,
    paper: document.documentElement.dataset.paper ?? '',
    svgFilter: getComputedStyle(document.querySelector('.page-inner > svg') ?? document.body).filter,
    bar: getComputedStyle(document.getElementById('hea_toolbar')).backgroundColor,
  }));
  await shot(`ux-theme-${name}-dialog.png`);
  await page.tap('#btn_themeClose');
  await shot(`ux-theme-${name}.png`);
}
// 다시 열어도 기억하는지
await openDoc();
result.theme.rememberedAfterReload = await page.evaluate(() => document.documentElement.dataset.theme);
// 시스템 설정에 맞춤 : 시스템이 어두우면 어둡게
await page.tap('#btn_more');
await page.tap('#btn_theme');
await page.check('#dlg_theme input[value="system"]');
await page.tap('#btn_themeClose');
await page.emulateMedia({ colorScheme: 'dark' });
await page.waitForTimeout(200);
result.theme.systemDark = await page.evaluate(() => document.documentElement.dataset.theme);
await page.emulateMedia({ colorScheme: 'light' });
await page.waitForTimeout(200);
result.theme.systemLight = await page.evaluate(() => document.documentElement.dataset.theme);

result.errors = errors;
console.log(JSON.stringify(result, null, 2));
await browser.close();
server.close();
