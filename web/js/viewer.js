// 페이지 가상화 뷰어.
// 모든 페이지의 "자리"는 처음에 크기만으로 만들고, 화면 근처에 온 페이지만 SVG 를 그린다.
// 멀어진 페이지는 SVG·텍스트 레이어를 지워 메모리를 돌려준다(대용량 문서 OOM 방지).
import { toSafeSvg } from './svg-safe.js';

const RENDER_MARGIN = '150% 0px';   // 화면 위아래로 이만큼 앞서 그린다
const KEEP_DISTANCE = 4;            // 보이는 페이지에서 이 쪽수보다 멀면 해제
const MIN_SCALE = 0.25;
const MAX_SCALE = 4;

/** 아직 그리지 않은 페이지 자리에 보이는 쪽 번호 */
function placeholder(p) {
  const wait = document.createElement('div');
  wait.className = 'loading';
  wait.textContent = `${p + 1}쪽`;
  return wait;
}

export class Viewer {
  /** @param svgOptions  toSafeSvg 옵션(셸별 글꼴 보정 등) */
  constructor(viewport, container, svgOptions = {}) {
    this.viewport = viewport;
    this.container = container;
    this.svgOptions = svgOptions;
    this.doc = null;
    this.pages = [];          // { el, inner, info, rendered }
    this.scale = 1;
    this.layoutCache = new Map();
    this.hits = [];           // 검색 결과 { page, rects }
    this.currentHit = -1;
    this.visible = new Set();
    this.pumping = false;
    this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), {
      root: viewport,
      rootMargin: RENDER_MARGIN,
    });
  }

  get pageCount() {
    return this.pages.length;
  }

  /** 문서를 교체한다. 이전 문서의 WASM 메모리도 해제한다. */
  load(doc) {
    this.close();
    this.doc = doc;
    const n = doc.pageCount();
    let maxWidth = 0;

    for (let p = 0; p < n; p++) {
      const info = JSON.parse(doc.getPageInfo(p));
      maxWidth = Math.max(maxWidth, info.width);

      const el = document.createElement('div');
      el.className = 'page';
      el.dataset.page = String(p);
      // 화면 읽기 프로그램이 쪽 경계를 알 수 있게 한다(글자는 텍스트 레이어가 읽힌다)
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', `${p + 1}쪽`);
      const inner = document.createElement('div');
      inner.className = 'page-inner';
      inner.style.width = `${info.width}px`;
      inner.style.height = `${info.height}px`;
      el.append(inner);
      this.container.append(el);
      inner.append(placeholder(p));
      this.pages.push({ el, inner, info, rendered: false });
      this.observer.observe(el);
    }

    // 좁은 화면(모바일)은 폭 맞춤, 넓은 화면은 100% 로 시작한다.
    const fit = (this.viewport.clientWidth - 24) / (maxWidth || 1);
    this.setScale(Math.min(1, fit));
    this.viewport.scrollTop = 0;
  }

  close() {
    this.observer.disconnect();
    this.container.replaceChildren();
    this.pages = [];
    this.layoutCache.clear();
    this.hits = [];
    this.currentHit = -1;
    this.visible.clear();
    if (this.doc) {
      this.doc.free?.();
      this.doc = null;
    }
  }

  setScale(scale) {
    const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    // 확대 기준점 유지 : 화면 위쪽에 있던 문서 위치를 그대로 둔다.
    const anchor = this.viewport.scrollTop / (this.container.scrollHeight || 1);
    this.scale = s;
    for (const pg of this.pages) {
      pg.el.style.width = `${pg.info.width * s}px`;
      pg.el.style.height = `${pg.info.height * s}px`;
      pg.inner.style.transform = `scale(${s})`;
    }
    this.viewport.scrollTop = anchor * this.container.scrollHeight;
    return s;
  }

  onIntersect(entries) {
    for (const e of entries) {
      const p = Number(e.target.dataset.page);
      if (e.isIntersecting) {
        this.visible.add(p);
      } else {
        this.visible.delete(p);
      }
    }
    this.evictFar();
    this.schedule();
  }

  // 빠르게 넘기면 여러 쪽이 한꺼번에 들어온다. 한 번에 다 그리면 화면이 멈추므로
  // 한 쪽씩 그리고 매번 화면 중앙에 가장 가까운 쪽을 고른다(이미 지나간 쪽은 건너뛴다).
  schedule() {
    if (this.pumping) {
      return;
    }
    this.pumping = true;
    setTimeout(() => this.pump());
  }

  pump() {
    this.pumping = false;
    const waiting = [...this.visible].filter((p) => !this.pages[p]?.rendered);
    if (waiting.length === 0 || !this.doc) {
      return;
    }
    const mid = this.viewport.scrollTop + this.viewport.clientHeight / 2;
    const center = (p) => {
      const el = this.pages[p].el;
      return Math.abs(el.offsetTop + el.offsetHeight / 2 - mid);
    };
    waiting.sort((a, b) => center(a) - center(b));
    this.renderPage(waiting[0]);
    if (waiting.length > 1) {
      this.schedule();
    }
  }

  evictFar() {
    if (this.visible.size === 0) {
      return;
    }
    const lo = Math.min(...this.visible) - KEEP_DISTANCE;
    const hi = Math.max(...this.visible) + KEEP_DISTANCE;
    this.pages.forEach((pg, p) => {
      if (pg.rendered && (p < lo || p > hi)) {
        pg.inner.replaceChildren(placeholder(p));
        pg.rendered = false;
      }
    });
  }

  renderPage(p) {
    const pg = this.pages[p];
    if (!pg || pg.rendered || !this.doc) {
      return;
    }
    pg.rendered = true;
    try {
      const svg = toSafeSvg(this.doc.renderPageSvg(p), `p${p}`, this.svgOptions);
      const textLayer = this.buildTextLayer(p);
      const hitLayer = document.createElement('div');
      hitLayer.className = 'hit-layer';
      pg.inner.replaceChildren(svg, hitLayer, textLayer);
      this.fitTextLayer(textLayer);
      this.paintHits(p);
    } catch (err) {
      const msg = document.createElement('div');
      msg.className = 'loading';
      msg.textContent = `이 페이지를 표시하지 못했습니다: ${err.message ?? err}`;
      pg.inner.replaceChildren(msg);
    }
  }

  /** 페이지 글자 배치(run 단위 좌표). 검색과 텍스트 레이어가 같이 쓴다. */
  getLayout(p) {
    if (!this.layoutCache.has(p)) {
      const json = JSON.parse(this.doc.getPageTextLayout(p));
      this.layoutCache.set(p, json.runs ?? []);
    }
    return this.layoutCache.get(p);
  }

  buildTextLayer(p) {
    const layer = document.createElement('div');
    layer.className = 'text-layer';
    const runs = this.getLayout(p);
    let prev = null;
    for (const run of runs) {
      if (!run.text) {
        continue;
      }
      // 줄이 바뀌면 줄바꿈을 넣어 복사한 글이 한 덩어리로 붙지 않게 한다.
      if (prev && Math.abs(prev.y - run.y) > prev.h * 0.5) {
        layer.append(document.createElement('br'));
      }
      const span = document.createElement('span');
      span.textContent = run.text;
      span.style.left = `${run.x}px`;
      span.style.top = `${run.y}px`;
      span.style.fontSize = `${run.h}px`;
      span.dataset.w = String(run.w);
      layer.append(span);
      prev = run;
    }
    return layer;
  }

  // 투명 글자 폭을 실제 글자 폭(run.w)에 맞춘다. 측정(읽기)을 몰아서 한 뒤 쓰기를 몰아 한다.
  fitTextLayer(layer) {
    const spans = [...layer.querySelectorAll('span')];
    const widths = spans.map((s) => s.offsetWidth);
    spans.forEach((s, i) => {
      const target = Number(s.dataset.w);
      if (widths[i] > 0 && target > 0) {
        s.style.transform = `scaleX(${target / widths[i]})`;
      }
    });
  }

  setHits(hits, current) {
    const before = new Set(this.hits.map((h) => h.page));
    this.hits = hits;
    this.currentHit = current;
    const pages = new Set([...before, ...hits.map((h) => h.page)]);
    for (const p of pages) {
      this.paintHits(p);
    }
  }

  paintHits(p) {
    const pg = this.pages[p];
    const layer = pg?.inner.querySelector('.hit-layer');
    if (!layer) {
      return;
    }
    layer.replaceChildren();
    this.hits.forEach((hit, i) => {
      if (hit.page !== p) {
        return;
      }
      for (const r of hit.rects) {
        const d = document.createElement('div');
        if (i === this.currentHit) {
          d.className = 'current';
        }
        d.style.left = `${r.x}px`;
        d.style.top = `${r.y}px`;
        d.style.width = `${r.w}px`;
        d.style.height = `${r.h}px`;
        layer.append(d);
      }
    });
  }

  /** 검색 결과 위치로 스크롤한다(결과가 화면 위쪽 1/3 지점에 오게). */
  scrollToHit(index) {
    const hit = this.hits[index];
    if (!hit) {
      return;
    }
    const pg = this.pages[hit.page];
    const r = hit.rects[0];
    const top = pg.el.offsetTop + r.y * this.scale - this.viewport.clientHeight / 3;
    const left = pg.el.offsetLeft + r.x * this.scale - this.viewport.clientWidth / 3;
    this.viewport.scrollTo({ top: Math.max(0, top), left: Math.max(0, left) });
  }

  /** 지금 화면 가운데에 걸쳐 있는 쪽(0부터). 문서가 없으면 0. */
  currentPage() {
    const mid = this.viewport.scrollTop + this.viewport.clientHeight / 2;
    let best = 0;
    for (let p = 0; p < this.pages.length; p++) {
      if (this.pages[p].el.offsetTop > mid) {
        break;
      }
      best = p;
    }
    return best;
  }

  /** 그 쪽(0부터)의 맨 위가 화면 위쪽에 오게 한다. */
  scrollToPage(p) {
    const pg = this.pages[Math.min(this.pages.length - 1, Math.max(0, p))];
    if (pg) {
      this.viewport.scrollTo({ top: Math.max(0, pg.el.offsetTop - 8) });
    }
  }

  /** 인쇄용으로 고른 쪽(0부터, 차례대로)의 SVG 를 만든다(화면 가상화와 별개). */
  *printPages(indices) {
    for (const p of indices) {
      if (!this.pages[p]) {
        continue;
      }
      yield { info: this.pages[p].info, svg: toSafeSvg(this.doc.renderPageSvg(p), `print${p}`, this.svgOptions) };
    }
  }
}

// 화면 쪽(두 손가락 확대)에서 같은 한계를 쓰도록 내보낸다
Viewer.MIN_SCALE = MIN_SCALE;
Viewer.MAX_SCALE = MAX_SCALE;
