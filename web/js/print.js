// 인쇄·PDF 저장 준비.
// 화면용 가상화 DOM 과 따로, 고른 페이지(전체·현재 쪽·범위)를 #sec_print 에 펼친 뒤 플랫폼 인쇄를 부른다.
// PDF 저장은 각 OS 인쇄 대화상자의 "PDF로 저장"(Android 인쇄 프레임워크·Windows Print to PDF)으로 한다.
// 페이지 크기가 섞인 문서(가로 구역 등)를 위해 크기별 named page 를 만든다.

const PX_TO_MM = 25.4 / 96;

/**
 * "1-5", "1,3,6-7" 같은 쪽 범위를 읽는다. 물결표(1~5)와 띄어쓰기(1 3 6-7)도 받는다.
 * @returns {{ pages: number[] } | { error: string }}  pages 는 0부터 세는 쪽 번호(겹침 없이 차례대로)
 */
export function parsePageRange(text, total) {
  const cleaned = String(text ?? '')
    .replace(/[~∼〜～–—]/g, '-')
    .replace(/\s*-\s*/g, '-')
    .trim();
  const tokens = cleaned.split(/[,\s]+/).filter(Boolean);
  if (tokens.length === 0) {
    return { error: '인쇄할 쪽을 적어 주세요. 예: 1-5 또는 1,3,6-7' };
  }
  const picked = new Set();
  for (const token of tokens) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(token);
    if (!m) {
      return { error: '쪽 번호를 알아보지 못했습니다. 예: 1-5 또는 1,3,6-7' };
    }
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    const from = Math.min(a, b);
    const to = Math.max(a, b);
    if (from < 1 || to > total) {
      return { error: `이 문서는 1쪽부터 ${total}쪽까지 있습니다.` };
    }
    for (let p = from; p <= to; p++) {
      picked.add(p - 1);
    }
  }
  return { pages: [...picked].sort((x, y) => x - y) };
}

/** indices : 인쇄할 쪽(0부터, 차례대로). 고른 쪽만 펼친다. */
export async function preparePrint(viewer, root, indices, onProgress) {
  root.replaceChildren();
  const sizes = new Map();
  const frag = document.createDocumentFragment();
  let i = 0;

  for (const { info, svg } of viewer.printPages(indices)) {
    const w = (info.width * PX_TO_MM).toFixed(2);
    const h = (info.height * PX_TO_MM).toFixed(2);
    const key = `pg-${w.replace('.', '_')}-${h.replace('.', '_')}`;
    sizes.set(key, { w, h });

    const page = document.createElement('div');
    page.className = 'print-page';
    page.style.page = key;
    page.style.width = `${w}mm`;
    page.style.height = `${h}mm`;
    svg.setAttribute('width', '100%');
    svg.setAttribute('height', '100%');
    page.append(svg);
    frag.append(page);

    i++;
    if (i % 10 === 0) {
      onProgress?.(i, indices.length);
      await new Promise((r) => setTimeout(r));
    }
  }

  const style = document.createElement('style');
  style.textContent = [...sizes]
    .map(([key, { w, h }]) => `@page ${key} { size: ${w}mm ${h}mm; margin: 0; }`)
    .join('\n');
  root.append(style, frag);
}

export function clearPrint(root) {
  root.replaceChildren();
}
