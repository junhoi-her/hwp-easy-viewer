// Windows 앱(Tauri)에서 MD 내보내기(실험) 확인 — 실제 exe + WebView2 CDP.
// 사용 : node desktop-md-export.mjs <exe> <문서경로> <저장할 경로(.md 또는 .zip)>
// WebView2 의 저장 대화상자(showSaveFilePicker)가 실제로 뜨는지 보고, 그 창에만 저장 경로를 넣어(ui-save-dialog.ps1) 저장까지 해 본다.
// 저장 경로는 AppData·Windows 같은 폴더 밖으로 준다 — Chromium 이 그런 폴더는 막는다(예: D:\app\EasyHwpViewer\spike\out\md\x.zip).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , exe, docPath, savePath] = process.argv;
const PORT = 9341;
const app = spawn(exe, [], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` },
  stdio: 'ignore',
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
for (let i = 0; i < 40 && !browser; i++) {
  await sleep(500);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null);
}
const page = browser.contexts()[0].pages()[0];
await page.waitForSelector('#btn_open', { state: 'attached' });   // 문서가 없을 때는 숨어 있다
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

const picker = await page.evaluate(() => typeof window.showSaveFilePicker);
await page.setInputFiles('#upd_file', docPath);
await page.waitForSelector('.page svg', { timeout: 60000 });
await page.click('#btn_more');
await page.click('#btn_exportMd');
await page.waitForSelector('#dlg_export[open]', { timeout: 120000 });
const name = await page.textContent('#spa_exportName');
fs.rmSync(savePath, { force: true });
await page.click('#btn_exportSave');   // 실제 클릭(사용자 동작) — 저장 대화상자가 떠야 한다
await sleep(2500);
// SHOT=<png경로> 를 주면 이 시점의 화면과 창 제목을 남긴다(저장 창이 떴는지 확인용)
if (process.env.SHOT) {
  execFileSync('powershell', ['-NoProfile', '-Command',
    `Add-Type -A System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$b.Size); $i.Save('${process.env.SHOT}'); Get-Process | Where-Object MainWindowTitle | Select-Object ProcessName,MainWindowTitle | Format-Table -AutoSize | Out-String -Width 200`],
    { stdio: 'inherit' });
}
// 앱(·WebView2 자식 프로세스)의 저장 창에만 UI Automation 으로 경로를 넣고 저장을 누른다.
// ⚠️ SendKeys 같은 키 입력은 쓰지 않는다 — 포커스가 다른 창(다른 터미널 등)에 있으면 그곳에 입력된다.
let ui;
try {
  ui = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
  new URL('./ui-save-dialog.ps1', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  '-AppPid', String(app.pid), '-Path', savePath], { encoding: 'utf8' }).trim();
} catch (err) {
  ui = String(err.stdout ?? err).trim();   // 저장 창을 못 찾음 — 아무것도 누르지 않았다
}
await page.waitForFunction(() => /저장했습니다|취소/.test(document.getElementById('sec_status').textContent), null, { timeout: 30000 }).catch(() => {});
const status = await page.textContent('#sec_status');
const saved = fs.existsSync(savePath) ? fs.statSync(savePath).size : 0;
console.log({ picker, name, ui, status, saved, errors });
await browser.close().catch(() => {});
app.kill();
