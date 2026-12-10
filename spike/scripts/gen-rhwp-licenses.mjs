// rhwp(문서 엔진)가 쓰는 구성 요소를 고지 목록(web/licenses/licenses.json)에 하나씩 풀어 넣는다.
// rhwp 의 고지 문서(THIRD_PARTY_LICENSES.md)는 프로젝트 관리용 문장이 섞여 있어 그대로 보여 주지 않고,
// 그 안의 의존성 표에서 이름·버전·라이선스·출처만 뽑는다. 라이선스 원문은 **표에 적힌 바로 그 버전**의 것을 쓴다 :
//   1) rhwp 가 함께 배포한 파일(vendor/rhwp/notices/…)
//   2) 그 버전의 크레이트 묶음(crates.io)에 들어 있는 LICENSE·NOTICE·COPYING 파일
//      — 이 PC 의 cargo 캐시에 있으면 그것을, 없으면 crates.io 에서 받아 <작업 폴더>에 풀어 읽는다(빌드·실행하지 않는다).
//   3) 묶음에 라이선스 파일이 없으면 Apache-2.0 표준 원문(Apache 선택지가 있을 때) — 결과에 이름을 알린다.
// 다시 만들 때 기존 "문서 엔진 구성 요소" 항목과 web/licenses/rhwp/ 는 지우고 새로 만든다.
// 사용 : node gen-rhwp-licenses.mjs <작업 폴더(받은 묶음을 두는 곳)>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const [, , workDir] = process.argv;
if (!workDir) throw new Error('작업 폴더를 주세요');
const web = 'D:/app/EasyHwpViewer/web';
const notices = `${web}/vendor/rhwp/notices`;
const cargoSrc = 'D:/app/tools/rust/cargo/registry/src';
const CATEGORY = '문서 엔진 구성 요소';
const md = fs.readFileSync(`${notices}/THIRD_PARTY_LICENSES.md`, 'utf8').split('\n');

// WASM 판에 들어가지 않는 것(네이티브 전용·개발·시험용)
const SKIP = new Set(['skia-safe', 'subsecond', 'ureq', 'ureq-proto', 'wasm-bindgen-test', 'rhwp-codec-resource']);
// rhwp 가 원문을 함께 배포한 것 : 이름 → 고지 폴더 안의 파일
const BUNDLED = {
  'rhwp-zune-jpeg': ['vendor/rhwp-zune-jpeg/LICENSE-MIT', 'vendor/rhwp-zune-jpeg/README.ijg'],
  'rhwp-jpeg-encoder': ['vendor/rhwp-jpeg-encoder/LICENSE-MIT', 'vendor/rhwp-jpeg-encoder/LICENSE-IJG'],
  'rhwp-svg2pdf': ['vendor/svg2pdf/NOTICE', 'vendor/svg2pdf/LICENSE-MIT'],
  'rhwp-pdf-import-backend': ['vendor/rhwp-pdf-import-backend/NOTICE', 'vendor/rhwp-pdf-import-backend/LICENSE-MIT'],
};
// 크레이트 원문에 더해 함께 보여 줄 rhwp 동봉 파일
const ALSO = { 'unicode-properties': ['assets/licenses/Unicode-3.0.txt'] };
// 표에 없지만 원문이 함께 배포된 것
const EXTRA = [
  { name: 'rhwp-hayro-jbig2', version: '0.3.0-rhwp.2', license: 'Apache-2.0 OR MIT', url: 'https://github.com/LaurenzV/hayro', files: ['vendor/rhwp-hayro-jbig2/NOTICE', 'vendor/rhwp-hayro-jbig2/LICENSE-MIT'] },
  { name: 'rhwp-hayro-ccitt', version: '0.3.0-rhwp.2', license: 'Apache-2.0 OR MIT', url: 'https://github.com/LaurenzV/hayro', files: ['vendor/rhwp-hayro-ccitt/NOTICE', 'vendor/rhwp-hayro-ccitt/LICENSE-MIT'] },
  { name: 'rhwp-hayro-jpeg2000', version: '0.4.0-rhwp.2', license: 'Apache-2.0 OR MIT', url: 'https://github.com/LaurenzV/hayro', files: ['vendor/rhwp-hayro-jpeg2000/NOTICE', 'vendor/rhwp-hayro-jpeg2000/LICENSE-MIT', 'vendor/rhwp-hayro-jpeg2000/assets/LICENSE.txt'] },
  { name: 'rhwp-jpeg-decoder', version: '', license: 'MIT OR Apache-2.0', url: 'https://github.com/image-rs/jpeg-decoder', files: ['vendor/rhwp-jpeg-decoder/LICENSE-MIT'] },
  { name: 'rhwp-qcms', version: '0.3.0-rhwp.2', license: 'MIT', url: 'https://github.com/FirefoxGraphics/qcms', files: ['vendor/rhwp-qcms/COPYING'] },
  { name: 'PDFium', version: '', license: 'BSD-3-Clause', url: 'https://pdfium.googlesource.com/pdfium/', files: ['licenses/pdfium/LICENSE'] },
  { name: 'Intel Media SDK', version: '', license: 'MIT', url: 'https://github.com/Intel-Media-SDK/MediaSDK', files: ['licenses/intel-mediasdk/LICENSE'] },
  { name: 'URW Base35 (Nimbus Roman 글꼴 계량 자료)', version: '', license: 'AGPL-3.0 (글꼴 예외 포함)', url: '', files: ['data/font-metrics/nimbus-roman/URW-FONT-NOTICE.txt'] },
];

// ---- 의존성 표 읽기 : "## Rust 크레이트" 부터 "### PDF 코덱" 앞까지 ----
const from = md.findIndex((l) => l.startsWith('## Rust 크레이트'));
const to = md.findIndex((l) => l.startsWith('### PDF 코덱'));
const rows = [];
for (const line of md.slice(from, to)) {
  if (!line.startsWith('|') || /^\|\s*-/.test(line) || /크레이트/.test(line)) continue;
  const c = line.split('|').map((x) => x.trim());
  const repo = /\//.test(c[4] ?? '') ? c[4].split(',')[0].trim() : '';
  // "0.45.1 / 0.47.0" 처럼 둘이 적힌 것은 WASM 쪽(뒤)을 쓴다
  const version = c[2].replace(/\s*\(.*\)$/, '').split('/').pop().trim();
  rows.push({
    name: c[1], version, license: c[3],
    url: !repo ? '' : repo.startsWith('http') ? repo : `https://github.com/${repo}`,
  });
}

// ---- 그 버전의 크레이트 폴더 찾기(없으면 받는다) ----
fs.mkdirSync(workDir, { recursive: true });
const stats = { bundled: 0, localCache: 0, downloaded: 0, downloadedBytes: 0, noLicenseFile: [], failed: [] };

async function crateDir(name, version) {
  const id = `${name}-${version}`;
  if (fs.existsSync(cargoSrc)) {
    for (const reg of fs.readdirSync(cargoSrc)) {
      const d = path.join(cargoSrc, reg, id);
      if (fs.existsSync(d)) {
        stats.localCache++;
        return d;
      }
    }
  }
  const dir = path.join(workDir, id);
  if (!fs.existsSync(dir)) {
    const res = await fetch(`https://static.crates.io/crates/${name}/${id}.crate`, { headers: { 'User-Agent': 'license-notice-collector' } });
    if (!res.ok) {
      stats.failed.push(`${id} (${res.status})`);
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const file = path.join(workDir, `${id}.crate`);
    fs.writeFileSync(file, buf);
    // 묶음 안은 "<이름>-<버전>/…" 한 폴더다. 풀기만 하고 아무것도 실행하지 않는다.
    execFileSync('tar', ['-xzf', path.basename(file)], { cwd: workDir });
    fs.rmSync(file);
    stats.downloadedBytes += buf.length;
  }
  stats.downloaded++;
  return dir;
}

const LICENSE_FILE = /^(licen[sc]e|copying|copyright|notice|unlicense)/i;
/** 크레이트 맨 위 폴더의 라이선스·고지 파일들. MIT 를 앞에, 긴 Apache 원문을 뒤에 둔다. */
function licenseTexts(dir) {
  return fs.readdirSync(dir)
    .filter((f) => LICENSE_FILE.test(f) && fs.statSync(path.join(dir, f)).isFile())
    .sort((a, b) => Number(/apache/i.test(a)) - Number(/apache/i.test(b)) || a.localeCompare(b))
    .map((f) => ({ file: f, text: fs.readFileSync(path.join(dir, f), 'utf8') }));
}

const outDir = `${web}/licenses/rhwp`;
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
function saveText(text) {
  const clean = text.replace(/\r\n/g, '\n').trimEnd() + '\n';
  const name = crypto.createHash('sha256').update(clean).digest('hex').slice(0, 12) + '.txt';
  fs.writeFileSync(path.join(outDir, name), clean);
  return `licenses/rhwp/${name}`;
}

const entries = [];
for (const r of rows) {
  if (SKIP.has(r.name)) continue;
  let files;
  if (BUNDLED[r.name]) {
    files = BUNDLED[r.name].map((f) => `vendor/rhwp/notices/${f}`);
    stats.bundled++;
  } else {
    const dir = await crateDir(r.name, r.version);
    const texts = dir ? licenseTexts(dir) : [];
    if (texts.length) {
      files = texts.map((t) => saveText(t.text));
    } else {
      if (dir) stats.noLicenseFile.push(`${r.name}-${r.version} [${r.license}]`);
      files = /Apache/.test(r.license) ? ['licenses/Apache-2.0.txt'] : [];
    }
    files.push(...(ALSO[r.name] ?? []).map((f) => `vendor/rhwp/notices/${f}`));
  }
  entries.push({ category: CATEGORY, name: r.name, version: r.version, license: r.license, url: r.url, files });
}
for (const e of EXTRA) {
  entries.push({ category: CATEGORY, name: e.name, version: e.version, license: e.license, url: e.url, files: e.files.map((f) => `vendor/rhwp/notices/${f}`) });
}
// rhwp 문서에 원문이 실린 것 : Volexity hwp-extract (BSD-3-Clause)
const v0 = md.findIndex((l) => l.startsWith('Modified BSD License'));
const v1 = md.findIndex((l, i) => i > v0 && l.startsWith('---'));
entries.push({
  category: CATEGORY, name: 'Volexity hwp-extract', version: '', license: 'BSD-3-Clause',
  url: 'https://github.com/volexity/hwp-extract', files: [saveText(md.slice(v0, v1).join('\n').replace(/[_`]/g, ''))],
});

for (const e of entries) {
  for (const f of e.files) {
    if (!fs.existsSync(path.join(web, f))) throw new Error(`원문 파일 없음 : ${f}`);
  }
}

const listPath = `${web}/licenses/licenses.json`;
const list = JSON.parse(fs.readFileSync(listPath, 'utf8')).filter((x) => x.category !== CATEGORY);
const at = list.findIndex((x) => x.category === '문서 엔진') + 1;
list.splice(at, 0, ...entries);
fs.writeFileSync(listPath, JSON.stringify(list, null, 2) + '\n');
console.log(JSON.stringify({
  entries: entries.length, ...stats,
  noText: entries.filter((e) => e.files.length === 0).map((e) => e.name),
  textFiles: fs.readdirSync(outDir).length,
}, null, 2));
