// Windows 앱 — 같은 문서를 ① 엔진 틀 경유 ② 본문 창에서 직접 열어 시간을 비교한다.
// 사용 : node desktop-timing.mjs <exe> <문서>
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');
const [, , exe, doc] = process.argv;
const PORT = 9227;
const app = spawn(exe, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` }, stdio: 'ignore' });
let browser;
for (let i = 0; i < 40 && !browser; i++) {
  await new Promise((r) => setTimeout(r, 500));
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null);
}
const page = browser.contexts()[0].pages()[0];
await page.waitForSelector('#btn_open', { state: 'attached' });   // 문서가 없을 때는 숨어 있다
await page.setInputFiles('#upd_file', doc);
await page.waitForSelector('.page svg', { timeout: 120000 });
await page.evaluate(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'tmp_timing'; document.body.append(i); });
await page.setInputFiles('#tmp_timing', doc);
const out = await page.evaluate(async () => {
  const bytes = new Uint8Array(await document.getElementById('tmp_timing').files[0].arrayBuffer());
  const r = {};
  const eng = await import('/js/engine.js');
  for (const k of ['틀1', '틀2', '틀3']) {
    const t = performance.now();
    const d = await eng.openDocument(bytes);
    r[k] = Math.round(performance.now() - t);
    d.free();
    eng.releaseOldEngines();
  }
  const m = await import('/vendor/rhwp/rhwp.js');
  let t = performance.now();
  const wasm = await (await fetch('/vendor/rhwp/rhwp_bg.wasm')).arrayBuffer();
  await m.default({ module_or_path: wasm });
  r['직접 엔진 준비'] = Math.round(performance.now() - t);
  for (const k of ['직접1', '직접2', '직접3']) {
    t = performance.now();
    const d = new m.HwpDocument(bytes);
    r[k] = Math.round(performance.now() - t);
    d.free();
  }
  return r;
});
console.log(JSON.stringify(out));
await browser.close().catch(() => {});
app.kill();
