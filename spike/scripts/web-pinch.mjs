// 두 손가락 확대 확인 (로컬 서버 + Chrome, 터치 흉내).
// 움직이는 동안 쪽 묶음이 transform 으로 따라오는지, 손을 떼면 실제 배율로 바뀌고 손가락 사이의 문서 위치가 제자리에 남는지 본다.
// 사용 : node web-pinch.mjs <문서>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , doc] = process.argv;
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
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.setInputFiles('#upd_file', doc);
await page.waitForSelector('.page svg', { timeout: 120000 });
await page.evaluate(() => { document.getElementById('sec_viewport').scrollTop = 900; });
await page.waitForTimeout(500);

const cdp = await context.newCDPSession(page);
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
// 손가락 사이(화면 좌표)에 있는 문서 위치 : 쪽 번호와 쪽 안 비율
const under = (x, y) => page.evaluate(([px, py]) => {
  const el = document.elementFromPoint(px, py)?.closest('.page');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { page: el.dataset.page, fx: +((px - r.left) / r.width).toFixed(3), fy: +((py - r.top) / r.height).toFixed(3) };
}, [x, y]);
const state = () => page.evaluate(() => ({
  zoom: document.getElementById('spa_zoom').textContent,
  transform: document.getElementById('sec_pages').style.transform,
  pageWidth: Math.round(document.querySelector('.page').getBoundingClientRect().width),
}));

async function pinch(label, cx, cy, from, to) {
  const before = { ...(await state()), at: await under(cx, cy) };
  await touch('touchStart', [[cx - from, cy], [cx + from, cy]]);
  for (let i = 1; i <= 10; i++) {
    const h = from + ((to - from) * i) / 10;
    await touch('touchMove', [[cx - h, cy], [cx + h, cy]]);
    await page.waitForTimeout(16);
  }
  const during = await state();
  await touch('touchEnd', []);
  await page.waitForTimeout(300);
  const after = { ...(await state()), at: await under(cx, cy) };
  return { label, before, during, after };
}

const result = [];
result.push(await pinch('확대', 206, 400, 40, 100));
result.push(await pinch('축소', 150, 500, 100, 60));
console.log(JSON.stringify({ result, errors }, null, 2));
await browser.close();
server.close();
