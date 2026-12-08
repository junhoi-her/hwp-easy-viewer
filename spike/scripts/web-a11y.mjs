// 접근성 점검 (로컬 서버 + Chrome) : 이름 없는 버튼·입력란, 대화상자 제목 연결, 테마별 명암비, 키보드만으로 메뉴·문서 이동.
// 사용 : node web-a11y.mjs <문서>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/DEV/claude/e2e/package.json');
const { chromium } = require('playwright');

const [, , doc] = process.argv;
const webRoot = 'D:/app/HwpEasyViewer/web';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml' };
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
const fails = [];
const check = (ok, what) => { console.log(ok ? '  ok ' : '  NG ', what); if (!ok) fails.push(what); };

await page.goto(origin);
await page.waitForFunction(() => window.hwpViewer);

console.log('이름');
const unnamed = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('button, input:not([type=file]):not([type=radio]), dialog, [role=menu], main')) {
    const by = el.getAttribute('aria-labelledby');
    const name = el.getAttribute('aria-label') || (by && document.getElementById(by)?.textContent.trim())
      || (el.tagName === 'BUTTON' && el.textContent.trim()) || '';
    // 쪽 표시 버튼은 문서를 열면 이름이 붙는다
    if (!name && el.id !== 'btn_pageNow') out.push(el.id || el.tagName);
  }
  for (const r of document.querySelectorAll('input[type=radio]')) {
    if (!r.closest('label')?.textContent.trim()) out.push(r.id || r.value);
  }
  for (const img of document.querySelectorAll('img')) {
    if (!img.hasAttribute('alt')) out.push('img ' + img.src);
  }
  for (const svg of document.querySelectorAll('button svg')) {
    if (svg.getAttribute('aria-hidden') !== 'true') out.push('svg in ' + svg.closest('button').id);
  }
  return out;
});
check(unnamed.length === 0, `이름 없는 조작 요소·대체 글 없는 그림 : ${unnamed.join(', ') || '없음'}`);

console.log('명암비');
// [글자 요소, 바탕으로 볼 변수, 최소 명암비]
const PAIRS = [
  ['--fg', '--surface', 4.5], ['--fg', '--bar', 4.5], ['--fg-dim', '--surface', 4.5], ['--fg-dim', '--bar', 4.5], ['--fg-dim', '--bg', 4.5],
  ['--fg-dim', '--press', 4.5], ['--icon', '--bar', 3], ['--accent-text', '--surface', 4.5], ['--error', '--surface', 4.5],
  ['--field-line', '--surface', 3], ['--field-line', '--bar', 3], ['--accent-text', '--bg', 3], ['--accent-text', '--accent-soft', 3],
];
for (const theme of ['light', 'sepia', 'dark']) {
  const bad = await page.evaluate(([theme, pairs]) => {
    document.documentElement.dataset.theme = theme;
    const probe = document.createElement('i');
    document.body.append(probe);
    const rgb = (name) => {
      probe.style.color = '';
      probe.style.color = `var(${name})`;
      const m = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
      return probe.style.color ? m : null;
    };
    const lum = (c) => {
      const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const out = [];
    const cs = getComputedStyle(document.documentElement);
    for (const [fg, bg, min] of pairs) {
      // 변수가 비었거나 자기 자신을 가리키면(무효) 값이 없다
      if (!cs.getPropertyValue(fg).trim() || !cs.getPropertyValue(bg).trim()) {
        out.push(`${fg}/${bg} 값 없음`);
        continue;
      }
      const a = lum(rgb(fg));
      const b = lum(rgb(bg));
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < min) out.push(`${fg}/${bg} ${ratio.toFixed(2)} < ${min}`);
    }
    probe.remove();
    return out;
  }, [theme, PAIRS]);
  check(bad.length === 0, `${theme} : ${bad.join(' · ') || `${PAIRS.length}쌍 통과`}`);
}
// 강조색 버튼의 흰 글자
const btn = await page.evaluate(() => {
  document.documentElement.dataset.theme = 'light';
  const s = getComputedStyle(document.getElementById('btn_open'));
  return [s.color, s.backgroundColor];
});
console.log('     열기 버튼', btn.join(' on '));

console.log('키보드 — 메뉴');
await page.focus('#btn_more');
await page.keyboard.press('Enter');
const active = () => page.evaluate(() => document.activeElement?.id);
check(!(await page.locator('#sec_menu').isHidden()), 'Enter 로 메뉴 열림');
const first = await active();
check(first === 'btn_theme', `첫 항목에 초점(문서 없음 → 쓸 수 있는 첫 항목) : ${first}`);
await page.keyboard.press('ArrowDown');
check((await active()) === 'btn_licenses', '아래 화살표 → 다음 항목');
await page.keyboard.press('End');
check((await active()) === 'btn_about', 'End → 마지막 항목');
await page.keyboard.press('ArrowDown');
check((await active()) === 'btn_theme', '끝에서 아래 → 처음으로');
await page.keyboard.press('Escape');
check((await page.locator('#sec_menu').isHidden()) && (await active()) === 'btn_more', 'Esc → 닫히고 더보기 버튼으로');
await page.keyboard.press('Enter');
await page.keyboard.press('End');
await page.keyboard.press('Enter');
const opened = await page.waitForFunction(() => document.getElementById('dlg_about').open, null, { timeout: 5000 }).then(() => true, () => false);
check(opened, '메뉴에서 Enter → 앱 정보 창');
check((await page.locator('#dlg_about').innerText()).includes('수집하지 않음'), '앱 정보에 개인정보 줄');
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
check(!(await page.locator('#dlg_about').evaluate((d) => d.open)), 'Esc → 창 닫힘');

if (doc) {
  console.log('키보드 — 문서');
  await page.setInputFiles('#upd_file', doc);
  await page.waitForFunction(() => document.querySelectorAll('.page').length > 0, null, { timeout: 60000 });
  const info = await page.evaluate(() => ({
    page1: document.querySelector('.page').getAttribute('aria-label'),
    role: document.querySelector('.page').getAttribute('role'),
    pill: document.getElementById('btn_pageNow').getAttribute('aria-label'),
    pages: document.querySelectorAll('.page').length,
  }));
  check(info.page1 === '1쪽' && info.role === 'group', `쪽 이름 : ${info.page1}`);
  check(/^쪽 이동, 지금 1쪽, 모두 \d+쪽$/.test(info.pill), `쪽 표시 이름 : ${info.pill}`);
  await page.focus('#sec_viewport');
  const before = await page.evaluate(() => document.getElementById('sec_viewport').scrollTop);
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => document.getElementById('sec_viewport').scrollTop);
  check(info.pages < 2 || after > before, `PageDown 으로 문서 넘김 : ${before} → ${Math.round(after)}`);
  // Tab 만으로 위 바의 모든 버튼에 닿는지
  await page.focus('#btn_open');
  const seen = [await active()];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    seen.push(await active());
  }
  const need = ['btn_open', 'btn_zoomOut', 'btn_zoomIn', 'btn_search', 'btn_more', 'sec_viewport', 'btn_pageNow'];
  check(need.every((id) => seen.includes(id)), `Tab 순서 : ${seen.join(' → ')}`);
  await page.keyboard.press('Control+f');
  check((await active()) === 'sbx_keyword', 'Ctrl+F → 검색 입력란');
}

check(errors.length === 0, `페이지 오류 ${errors.length}건 ${errors.join(' | ')}`);
await browser.close();
server.close();
console.log(fails.length ? `실패 ${fails.length}건` : '모두 통과');
process.exit(fails.length ? 1 : 0);
