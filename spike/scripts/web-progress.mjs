// 문서 열기 진행 표시 확인 (로컬 서버 + Chrome).
// 파싱 전에 막대·문구가 실제로 그려지는지, 끝나면 내려가는지, 두 번째 문서는 아래 알림에 문구가 뜨는지 본다.
// 사용 : node web-progress.mjs <문서1> <문서2> <출력폴더>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , doc1, doc2, outDir] = process.argv;
const webRoot = 'D:/app/EasyHwpViewer/web';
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
const page = await browser.newPage({ viewport: { width: 420, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

// 프레임마다 진행 표시 상태를 적는다 — "그려진 프레임"에서 보였는지가 핵심이다.
await page.addInitScript(() => {
  window.__frames = [];
  const tick = () => {
    const bar = document.getElementById('sec_progress');
    if (bar) {
      const visible = (id) => { const el = document.getElementById(id); return !!el && !el.hidden; };
      const snap = JSON.stringify({
        bar: !bar.hidden,
        anim: bar.hidden ? '' : getComputedStyle(bar.querySelector('.progress-bar')).animationName,
        center: visible('sec_opening') ? document.getElementById('spa_opening').textContent : '',
        toast: visible('sec_status') ? document.getElementById('sec_status').textContent : '',
        empty: visible('sec_empty'),
        pages: document.querySelectorAll('.page').length,
      });
      if (window.__frames.at(-1) !== snap) {
        window.__frames.push(snap);
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});

async function open(file) {
  await page.evaluate(() => { window.__frames = []; });
  const before = await page.locator('.page').count();
  await page.setInputFiles('#upd_file', file);
  await page.waitForFunction(
    (n) => document.getElementById('sec_progress').hidden && document.querySelectorAll('.page svg').length > 0
      && document.querySelectorAll('.page').length !== n,
    before, { timeout: 60000 },
  ).catch(() => {});
  await page.waitForTimeout(300);
  return (await page.evaluate(() => window.__frames)).map((s) => JSON.parse(s));
}

await page.goto(origin + '/');
await page.waitForTimeout(1500);   // 엔진 선로딩이 끝난 뒤(가장 흔한 경우)를 본다
const first = await open(doc1);
await fs.promises.mkdir(outDir, { recursive: true });
await page.screenshot({ path: path.join(outDir, 'progress-done.png') });
const second = await open(doc2);

// 막대 모양 확인용 : 표시만 켜 놓고 찍는다.
await page.evaluate(() => { document.getElementById('sec_progress').hidden = false; });
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(outDir, 'progress-bar.png') });

console.log(JSON.stringify({ first, second, errors }, null, 2));
await browser.close();
server.close();
