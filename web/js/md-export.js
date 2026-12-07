// MD 내보내기(실험) — 열린 문서를 Markdown 으로 바꾼다. 전부 앱 안에서 한다(외부 통신 없음).
//
// 엔진(rhwp)의 클립보드용 HTML 을 받아 옮긴다.
//  · 문단 글자 : exportSelectionHtml(문단 안 범위) — 굵게·기울임·밑줄·취소선은 <span style> 로 온다
//  · 표·그림   : exportControlHtml(컨트롤 하나) — 병합 칸(colspan/rowspan)·중첩 표·그림(data: URI)까지 온다
//  · 수식      : getEquationProperties 의 스크립트(한글 수식 문법)를 그대로 코드로 남긴다(LaTeX 변환은 아직 안 함)
//  · 글상자    : 경로 API 로 글자만 읽는다
//  · 제목      : 개요 문단(getOutlineNavigation)의 수준·번호 → # ~ ######
// 표는 병합 칸·중첩 표가 없으면 GFM 표, 있으면 HTML <table> 로 남긴다(1×1 표는 상자 장식이라 보고 내용만 꺼낸다).
// 그림은 images/ 아래 파일로 꺼내고, 그림이 하나라도 있으면 .md 와 함께 ZIP 하나로 묶는다.
// 빠지는 것 : 머리말·꼬리말, 각주·미주, 표 안의 글상자·수식, 도형 그림, 자동 번호·글머리표 문자.
import { makeZip } from './zip.js';

const parser = new DOMParser();
const parseBody = (html) => parser.parseFromString(html, 'text/html').body;

// 강조 기호(** 등)가 문장부호와 맞닿으면 CommonMark 가 강조로 보지 않는다 — 그때는 HTML 태그를 쓴다.
const PUNCT = /[\p{P}\p{S}]/u;
const SPACE = /\s/;

// ---------- 글자 조각(run) ----------

/** 요소 하나 아래의 글자 조각들 : { text, b, i, u, s } · { br } · { img } · { code } */
function collectRuns(node, ctx, fmt = {}, out = []) {
  for (const n of node.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) {
      out.push({ text: n.data, ...fmt });
    } else if (n.nodeType === Node.COMMENT_NODE) {
      // 표 안에서 엔진이 내보내지 못한 컨트롤 — 수식만 자리를 표시한다
      if (/Equation/.test(n.data)) {
        out.push({ code: '수식' });
        ctx.stats.equationsSkipped++;
      }
    } else if (n.nodeType === Node.ELEMENT_NODE) {
      const tag = n.tagName;
      if (tag === 'BR') {
        out.push({ br: true });
      } else if (tag === 'IMG') {
        const path = ctx.image(n.getAttribute('src') ?? '');
        if (path) {
          out.push({ img: path });
        }
      } else if (tag === 'TABLE') {
        // 문단 안 표는 블록 단계에서 따로 다룬다
      } else {
        const st = n.getAttribute('style') ?? '';
        const f = { ...fmt };
        if (tag === 'B' || tag === 'STRONG' || /font-weight:\s*(bold|[6-9]00)/i.test(st)) f.b = true;
        if (tag === 'I' || tag === 'EM' || /font-style:\s*italic/i.test(st)) f.i = true;
        if (tag === 'U' || /text-decoration[^;]*underline/i.test(st)) f.u = true;
        if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE' || /text-decoration[^;]*line-through/i.test(st)) f.s = true;
        collectRuns(n, ctx, f, out);
      }
    }
  }
  return out;
}

const sameFmt = (a, b) => !!a.b === !!b.b && !!a.i === !!b.i && !!a.u === !!b.u && !!a.s === !!b.s;
const isFormatted = (r) => r.text !== undefined && (r.b || r.i || r.u || r.s) && r.text.trim() !== '';

/** 모양이 같은 이웃 글자 조각을 하나로(**안****녕** 처럼 쪼개지지 않게) */
function mergeRuns(runs) {
  const out = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (r.text !== undefined && last?.text !== undefined && sameFmt(last, r)) {
      last.text += r.text;
    } else if (r.text === '' ) {
      continue;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

// ---------- Markdown 글자 ----------

function escapeMd(t) {
  return t
    .replace(/[\\`*_[\]<>|~]/g, '\\$&')
    .replace(/&(?=#?[a-zA-Z0-9]+;)/g, '&amp;');
}
const escapeHtml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 글자 조각 → Markdown 한 덩어리. cell 이면 줄바꿈을 <br> 로 쓴다(GFM 표 칸 안). */
function runsToMd(runs, { cell = false } = {}) {
  const list = mergeRuns(runs);
  let s = '';
  list.forEach((r, k) => {
    if (r.br) {
      s += cell ? '<br>' : '\\\n';
    } else if (r.img) {
      s += `![그림](${r.img})`;
    } else if (r.code !== undefined) {
      // 코드 안 역따옴표보다 하나 긴 울타리. GFM 표 칸 안에서는 | 도 막아야 한다
      const longest = Math.max(0, ...(r.code.match(/`+/g) ?? []).map((x) => x.length));
      const fence = '`'.repeat(longest + 1);
      const pad = r.code.includes('`') ? ' ' : '';
      const code = cell ? r.code.replace(/\|/g, '\\|') : r.code;
      s += `${fence}${pad}${code}${pad}${fence}`;
    } else {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(r.text);
      const core = m[2];
      if (!core || !(r.b || r.i || r.u || r.s)) {
        s += escapeMd(r.text);
        return;
      }
      // 강조 기호가 제대로 먹지 않을 자리면 HTML 태그로 — 문장부호와 맞닿음, 밑줄 겹침, 다른 강조와 바로 붙음
      const touching = (n) => n && isFormatted(n);
      const prevTouch = !m[1] && touching(list[k - 1]) && !SPACE.test(list[k - 1].text.at(-1));
      const nextTouch = !m[3] && touching(list[k + 1]) && !SPACE.test(list[k + 1].text[0]);
      const html = PUNCT.test(core[0]) || PUNCT.test(core.at(-1)) || r.u || prevTouch || nextTouch;
      let t = escapeMd(core);
      if (r.u) t = `<u>${t}</u>`;
      if (r.s) t = html ? `<del>${t}</del>` : `~~${t}~~`;
      if (r.i) t = html ? `<em>${t}</em>` : `*${t}*`;
      if (r.b) t = html ? `<strong>${t}</strong>` : `**${t}**`;
      s += m[1] + t + m[3];
    }
  });
  return s;
}

/** 글자 조각 → HTML(HTML 표 칸 안). Markdown 은 HTML 블록 안을 해석하지 않기 때문이다. */
function runsToHtml(runs) {
  let s = '';
  for (const r of mergeRuns(runs)) {
    if (r.br) {
      s += '<br>';
    } else if (r.img) {
      s += `<img src="${escapeHtml(r.img)}" alt="그림">`;
    } else if (r.code !== undefined) {
      s += `<code>${escapeHtml(r.code)}</code>`;
    } else {
      let t = escapeHtml(r.text);
      if (r.u) t = `<u>${t}</u>`;
      if (r.s) t = `<del>${t}</del>`;
      if (r.i) t = `<em>${t}</em>`;
      if (r.b) t = `<strong>${t}</strong>`;
      s += t;
    }
  }
  return s;
}

/** 문단 Markdown 다듬기 : 줄머리 공백(4칸이면 코드 블록이 된다)·# 제목·구분선/밑줄 제목으로 읽히는 줄 막기 */
function tidyParagraph(md) {
  return md
    .split('\n')
    .map((line) => {
      let l = line.replace(/^[ \t　]+/, '');
      if (/^#/.test(l)) {
        l = `\\${l}`;
      } else if (/^[-=+*_\s]+$/.test(l) && /[-=+*_]/.test(l)) {
        l = `\\${l}`;
      }
      return l;
    })
    .join('\n')
    .trim();
}

// ---------- 표 ----------

/** 칸 하나의 내용을 "문단들"로 : [{ runs } | { table }] */
function cellParts(td, ctx) {
  const parts = [];
  let loose = [];
  const flushLoose = () => {
    if (loose.length) {
      parts.push({ runs: loose });
      loose = [];
    }
  };
  for (const n of td.childNodes) {
    if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'P') {
      flushLoose();
      parts.push({ runs: collectRuns(n, ctx) });
    } else if (n.nodeType === Node.ELEMENT_NODE && n.tagName === 'TABLE') {
      flushLoose();
      parts.push({ table: n });
    } else {
      const wrap = document.createElement('span');
      wrap.append(n.cloneNode(true));
      loose.push(...collectRuns(wrap, ctx));
    }
  }
  flushLoose();
  return parts;
}

const hasText = (runs) => runs.some((r) => r.img || r.code !== undefined || (r.text && r.text.trim()));

function gfmTable(table, ctx) {
  const rows = [...table.rows].map((tr) => [...tr.cells].map((td) => cellParts(td, ctx)
    .filter((p) => p.runs && hasText(p.runs))
    .map((p) => runsToMd(p.runs, { cell: true }).trim())
    .join('<br>')
    .replace(/\n/g, ' ')));
  const cols = Math.max(...rows.map((r) => r.length));
  const line = (cells) => `| ${Array.from({ length: cols }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  return [line(rows[0]), line(Array(cols).fill('---')), ...rows.slice(1).map(line)].join('\n');
}

function htmlTable(table, ctx) {
  const rows = [...table.rows].map((tr) => {
    const cells = [...tr.cells].map((td) => {
      const span = (td.colSpan > 1 ? ` colspan="${td.colSpan}"` : '') + (td.rowSpan > 1 ? ` rowspan="${td.rowSpan}"` : '');
      const body = cellParts(td, ctx)
        .map((p) => (p.table ? htmlTable(p.table, ctx) : runsToHtml(p.runs)))
        .filter((h) => h.trim())
        .join('<br>');
      return `<td${span}>${body}</td>`;
    });
    return `<tr>${cells.join('')}</tr>`;
  });
  // HTML 블록 안에는 빈 줄이 있으면 안 된다(빈 줄에서 블록이 끝난다)
  return `<table>\n${rows.join('\n')}\n</table>`;
}

/** 표 하나 → Markdown 블록들 */
function tableBlocks(table, ctx) {
  const rows = [...table.rows];
  if (!rows.length) {
    return [];
  }
  ctx.stats.tables++;
  // 1×1 표는 글 상자 장식으로 쓰는 일이 많다 — 내용만 꺼낸다
  if (rows.length === 1 && rows[0].cells.length === 1) {
    const blocks = [];
    for (const p of cellParts(rows[0].cells[0], ctx)) {
      if (p.table) {
        blocks.push(...tableBlocks(p.table, ctx));
      } else if (hasText(p.runs)) {
        blocks.push(tidyParagraph(runsToMd(p.runs)));
      }
    }
    return blocks;
  }
  const complex = rows.some((tr) => [...tr.cells].some((td) => td.colSpan > 1 || td.rowSpan > 1 || td.querySelector('table')));
  if (complex) {
    ctx.stats.htmlTables++;
    return [htmlTable(table, ctx)];
  }
  return [gfmTable(table, ctx)];
}

// ---------- 그림 ----------

function sniffImage(b) {
  const at = (i, ...v) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47)) return { ext: 'png' };
  if (at(0, 0xff, 0xd8, 0xff)) return { ext: 'jpg' };
  if (at(0, 0x47, 0x49, 0x46, 0x38)) return { ext: 'gif' };
  if (at(0, 0x42, 0x4d)) return { ext: 'bmp', toPng: true };
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return { ext: 'webp' };
  if (at(0, 0x49, 0x49, 0x2a, 0x00) || at(0, 0x4d, 0x4d, 0x00, 0x2a)) return { ext: 'tif' };
  if (at(0, 0xd7, 0xcd, 0xc6, 0x9a) || at(0, 0x01, 0x00, 0x09, 0x00) || at(0, 0x02, 0x00, 0x09, 0x00)) return { ext: 'wmf' };
  if (at(0, 0x01, 0x00, 0x00, 0x00) && at(40, 0x20, 0x45, 0x4d, 0x46)) return { ext: 'emf' };
  const head = new TextDecoder().decode(b.subarray(0, 256)).trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return { ext: 'svg' };
  return { ext: 'bin' };
}

function decodeDataUri(src) {
  const m = /^data:[^,]*?(;base64)?,([\s\S]*)$/.exec(src);
  if (!m) {
    return null;
  }
  if (!m[1]) {
    return new TextEncoder().encode(decodeURIComponent(m[2]));
  }
  const bin = atob(m[2]);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/** BMP → PNG(Markdown 보기 프로그램 대부분이 BMP 를 못 보여 준다). 실패하면 null. */
async function bmpToPng(bytes) {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/bmp' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

// ---------- 본문 ----------

const yieldNow = () => new Promise((resolve) => setTimeout(resolve, 0));

class Stopped extends Error {}

/**
 * 문서 → { name, mime, bytes, stats }.
 * baseName : 확장자를 뺀 문서 이름. onProgress(0~1), shouldStop() 이 true 면 중단(다른 문서를 연 경우).
 */
export async function exportMarkdown(doc, baseName, { onProgress = () => {}, shouldStop = () => false } = {}) {
  const images = new Map();   // data URI → 경로 (같은 그림은 한 번만)
  const assets = [];          // { path, bytes, toPng }
  const stats = { paragraphs: 0, headings: 0, tables: 0, htmlTables: 0, images: 0, equations: 0, equationsSkipped: 0, textBoxes: 0, failed: 0 };
  const ctx = {
    stats,
    image(src) {
      if (images.has(src)) {
        return images.get(src);
      }
      let bytes;
      try {
        bytes = decodeDataUri(src);
      } catch {
        bytes = null;
      }
      if (!bytes?.length) {
        return null;
      }
      const kind = sniffImage(bytes);
      const n = String(assets.length + 1).padStart(3, '0');
      const path = `images/image_${n}.${kind.toPng ? 'png' : kind.ext}`;
      assets.push({ path, bytes, toPng: kind.toPng });
      images.set(src, path);
      stats.images++;
      return path;
    },
  };

  // 개요 문단 → 제목 수준·번호
  const outline = new Map();
  try {
    for (const o of JSON.parse(doc.getOutlineNavigation()).outline ?? []) {
      outline.set(`${o.section}:${o.paragraph}`, o);
    }
  } catch { /* 개요가 없으면 제목 없이 문단으로만 */ }

  const sections = doc.getSectionCount();
  const counts = Array.from({ length: sections }, (_, s) => doc.getParagraphCount(s));
  const total = counts.reduce((a, b) => a + b, 0) || 1;
  const blocks = [];
  let done = 0;
  let lastYield = performance.now();

  for (let s = 0; s < sections; s++) {
    for (let p = 0; p < counts[s]; p++) {
      try {
        paragraphBlocks(doc, s, p, ctx, outline.get(`${s}:${p}`), blocks);
      } catch (err) {
        if (shouldStop()) {
          throw new Stopped();
        }
        console.warn('MD 내보내기: 문단을 바꾸지 못함', s, p, err);
        stats.failed++;
      }
      done++;
      if (performance.now() - lastYield > 30) {
        onProgress(done / total);
        await yieldNow();
        lastYield = performance.now();
        if (shouldStop()) {
          throw new Stopped();
        }
      }
    }
  }

  for (const a of assets) {
    if (a.toPng) {
      const png = await bmpToPng(a.bytes);
      if (png) {
        a.bytes = png;
      } else {
        // PNG 로 못 바꾸면 BMP 그대로 두고 본문의 경로도 바꾼다
        const bmp = a.path.replace(/\.png$/, '.bmp');
        for (let i = 0; i < blocks.length; i++) {
          blocks[i] = blocks[i].split(a.path).join(bmp);
        }
        a.path = bmp;
      }
    }
  }

  const markdown = `${blocks.join('\n\n')}\n`;
  const mdBytes = new TextEncoder().encode(markdown);
  onProgress(1);
  if (!assets.length) {
    return { name: `${baseName}.md`, mime: 'text/markdown', bytes: mdBytes, stats, zipped: false };
  }
  const zip = makeZip([{ name: `${baseName}.md`, data: mdBytes }, ...assets.map((a) => ({ name: a.path, data: a.bytes }))]);
  return { name: `${baseName}_md.zip`, mime: 'application/zip', bytes: zip, stats, zipped: true };
}

export const isStopped = (err) => err instanceof Stopped;

/** 본문 문단 하나 → blocks 에 Markdown 블록을 더한다. 글자 사이의 컨트롤(표·그림·수식·글상자)을 제자리에 끼운다. */
function paragraphBlocks(doc, s, p, ctx, heading, blocks) {
  const len = doc.getParagraphLength(s, p);
  const positions = JSON.parse(doc.getControlTextPositions(s, p) || '[]');
  let runs = [];
  let at = 0;
  let headingUsed = false;

  const textRuns = (from, to) => {
    if (to <= from) {
      return;
    }
    const body = parseBody(doc.exportSelectionHtml(s, p, from, p, to));
    for (const el of body.querySelectorAll('p')) {
      runs.push(...collectRuns(el, ctx));
    }
  };
  const flush = () => {
    if (!hasText(runs)) {
      runs = [];
      return;
    }
    if (heading && !headingUsed) {
      headingUsed = true;
      // 제목은 그 자체로 굵게 보이므로 글자 모양(굵게 등)은 뺀다
      const plain = runs.filter((r) => !r.br).map((r) => (r.text !== undefined ? { text: r.text } : r));
      const text = runsToMd(plain).replace(/\s+/g, ' ').trim();
      const level = Math.min(Math.max(heading.level ?? 1, 1), 6);
      const number = heading.number ? `${escapeMd(heading.number)} ` : '';
      blocks.push(`${'#'.repeat(level)} ${number}${text}`);
      ctx.stats.headings++;
    } else {
      const md = tidyParagraph(runsToMd(runs));
      if (md) {
        blocks.push(md);
        ctx.stats.paragraphs++;
      }
    }
    runs = [];
  };

  positions.forEach((pos, c) => {
    const where = Math.min(Math.max(pos, at), len);
    textRuns(at, where);
    at = where;
    const body = parseBody(doc.exportControlHtml(s, p, '[]', c));
    const table = body.querySelector('table');
    if (table) {
      flush();
      blocks.push(...tableBlocks(table, ctx));
      return;
    }
    const imgs = body.querySelectorAll('img');
    if (imgs.length) {
      for (const img of imgs) {
        const path = ctx.image(img.getAttribute('src') ?? '');
        if (path) {
          runs.push({ img: path });
        }
      }
      return;
    }
    const kind = /셀 안 (\S+) 컨트롤/.exec(body.innerHTML)?.[1] ?? '';
    if (kind === 'Equation') {
      const script = equationScript(doc, s, p, c);
      if (script) {
        runs.push({ code: `수식: ${script}` });
        ctx.stats.equations++;
      }
    } else if (kind === 'Shape') {
      const lines = textBoxLines(doc, s, p, c);
      if (lines.length) {
        flush();
        for (const line of lines) {
          blocks.push(tidyParagraph(escapeMd(line)));
        }
        ctx.stats.textBoxes++;
      }
    }
  });
  textRuns(at, len);
  flush();
}

function equationScript(doc, s, p, c) {
  try {
    // 본문 수식은 칸 번호 자리에 -1 을 준다(엔진 0.9.1 에서 확인)
    return String(JSON.parse(doc.getEquationProperties(s, p, c, -1, -1)).script ?? '').trim();
  } catch {
    return '';
  }
}

/** 글상자 안 글자(모양 없이) — 글상자가 아닌 도형이면 빈 배열 */
function textBoxLines(doc, s, p, c) {
  const path = (k) => JSON.stringify([{ controlIndex: c, cellIndex: 0, cellParaIndex: k }]);
  try {
    const n = doc.getCellParagraphCountByPath(s, p, path(0));
    const lines = [];
    for (let k = 0; k < n; k++) {
      const len = doc.getCellParagraphLengthByPath(s, p, path(k));
      const text = len ? doc.getTextInCellByPath(s, p, path(k), 0, len).trim() : '';
      if (text) {
        lines.push(text);
      }
    }
    return lines;
  } catch {
    return [];
  }
}
