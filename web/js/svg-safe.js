// 엔진이 만든 SVG 문자열을 안전한 DOM 으로 바꾼다.
// - 스크립트·외부 문서 삽입 요소와 이벤트 속성을 제거한다(CSP 와 겹치는 2중 방어).
// - 외부 URL 참조(href)는 버린다. 문서 안 이미지는 data: 로만 들어온다.
// - 페이지마다 같은 id(clip-3 등)가 나오므로 페이지 접두어를 붙인다.
//   한 화면에 여러 SVG 를 인라인하면 url(#id) 가 첫 페이지 것을 가리켜 잘림·채움이 어긋난다.

const parser = new DOMParser();
const BANNED = 'script, foreignObject, iframe, object, embed, audio, video, animate, set, animateTransform, animateMotion';

function isSafeHref(v) {
  const s = v.trim().toLowerCase();
  return s.startsWith('#') || s.startsWith('data:image/');
}

// 글꼴 목록 끝의 일반 글꼴 'serif' (sans-serif 는 제외)
const GENERIC_SERIF = /(^|,)\s*serif\s*$/;

/**
 * @param options.serifFallback  명조 계열 글꼴 목록에서 serif 앞에 끼워 넣을 글꼴 이름(Android 전용)
 */
export function toSafeSvg(svgText, idPrefix, options = {}) {
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) {
    throw new Error('페이지를 그리지 못했습니다(SVG 해석 실패)');
  }

  for (const el of root.querySelectorAll(BANNED)) {
    el.remove();
  }

  // id 접두어 맵
  const ids = new Map();
  for (const el of root.querySelectorAll('[id]')) {
    const next = `${idPrefix}-${el.id}`;
    ids.set(el.id, next);
    el.id = next;
  }
  const renameRefs = (value) =>
    value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (m, q, id) => (ids.has(id) ? `url(#${ids.get(id)})` : m));

  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href' || name === 'xlink:href') {
        if (!isSafeHref(attr.value)) {
          el.removeAttributeNode(attr);
          continue;
        }
        if (attr.value.startsWith('#')) {
          const id = attr.value.slice(1);
          if (ids.has(id)) {
            attr.value = `#${ids.get(id)}`;
          }
        }
        continue;
      }
      if (name === 'font-family' && options.serifFallback && GENERIC_SERIF.test(attr.value)) {
        attr.value = attr.value.replace(GENERIC_SERIF, `$1'${options.serifFallback}',serif`);
        continue;
      }
      if (attr.value.includes('url(')) {
        attr.value = renameRefs(attr.value);
      }
    }
  }
  for (const style of root.querySelectorAll('style')) {
    // 외부 자원을 부르는 규칙은 지운다(CSP 가 막지만 요청 시도 자체를 없앤다).
    style.textContent = renameRefs(style.textContent.replace(/@import[^;]*;/gi, ''));
  }

  return document.importNode(root, true);
}
