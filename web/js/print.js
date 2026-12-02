// 인쇄·PDF 저장 준비.
// 화면용 가상화 DOM 과 따로, 전체 페이지를 #sec_print 에 펼친 뒤 플랫폼 인쇄를 부른다.
// PDF 저장은 각 OS 인쇄 대화상자의 "PDF로 저장"(Android 인쇄 프레임워크·Windows Print to PDF)으로 한다.
// 페이지 크기가 섞인 문서(가로 구역 등)를 위해 크기별 named page 를 만든다.

const PX_TO_MM = 25.4 / 96;

export async function preparePrint(viewer, root, onProgress) {
  root.replaceChildren();
  const sizes = new Map();
  const frag = document.createDocumentFragment();
  let i = 0;

  for (const { info, svg } of viewer.printPages()) {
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
      onProgress?.(i, viewer.pageCount);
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
