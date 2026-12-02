// 문서 내 검색.
// 표 안 글자까지 포함하려고 getPageTextLayout(run 좌표)으로 색인을 만든다(getPageText 는 표 글자를 빠뜨린다).
// 색인은 첫 검색 때 만들고, 큰 문서에서 화면이 멈추지 않게 몇 쪽씩 나눠 만든다.

const CHUNK = 8;

export class DocumentSearch {
  constructor(viewer) {
    this.viewer = viewer;
    this.index = null;   // 페이지별 { text, map: [ [runIdx, scalarIdx] ... ] (UTF-16 단위) }
    this.building = null;
  }

  reset() {
    this.index = null;
    this.building = null;
  }

  async ensureIndex(onProgress) {
    if (this.index) {
      return this.index;
    }
    if (!this.building) {
      this.building = (async () => {
        const n = this.viewer.pageCount;
        const index = [];
        for (let p = 0; p < n; p++) {
          index.push(buildPage(this.viewer.getLayout(p)));
          if (p % CHUNK === CHUNK - 1) {
            onProgress?.(p + 1, n);
            await new Promise((r) => setTimeout(r));
          }
        }
        this.index = index;
        return index;
      })();
    }
    return this.building;
  }

  /** 검색어의 모든 위치를 { page, rects } 배열로 돌려준다. 대소문자는 구분하지 않는다. */
  async find(query, onProgress) {
    const q = normalize(query.trim());
    if (!q) {
      return [];
    }
    const index = await this.ensureIndex(onProgress);
    const hits = [];
    index.forEach((pageIdx, page) => {
      let from = 0;
      for (;;) {
        const at = pageIdx.norm.indexOf(q, from);
        if (at < 0) {
          break;
        }
        hits.push({ page, rects: rectsFor(this.viewer.getLayout(page), pageIdx.map, at, at + q.length) });
        from = at + q.length;
      }
    });
    return hits;
  }
}

function normalize(s) {
  // 길이가 바뀌지 않는 변환만 쓴다(색인 위치와 원문 위치가 1:1 이어야 한다).
  return s.toLowerCase();
}

function buildPage(runs) {
  let text = '';
  const map = [];
  let prev = null;
  runs.forEach((run, ri) => {
    if (!run.text) {
      return;
    }
    // 같은 줄에서 이어지는 run 은 붙이고, 줄이 바뀌면 구분자를 넣어 줄을 넘는 오검색을 막는다.
    const sameLine = prev && Math.abs(prev.y - run.y) < prev.h * 0.5;
    if (prev && !sameLine) {
      text += '\n';
      map.push(null);
    }
    let si = 0;
    for (const ch of run.text) {
      text += ch;
      for (let k = 0; k < ch.length; k++) {
        map.push([ri, si]);
      }
      si++;
    }
    prev = run;
  });
  const norm = normalize(text);
  return { text, norm: norm.length === text.length ? norm : text, map };
}

function rectsFor(runs, map, start, end) {
  const byRun = new Map();
  for (let i = start; i < end; i++) {
    const m = map[i];
    if (!m) {
      continue;
    }
    const [ri, si] = m;
    const cur = byRun.get(ri);
    if (cur) {
      cur.lo = Math.min(cur.lo, si);
      cur.hi = Math.max(cur.hi, si);
    } else {
      byRun.set(ri, { lo: si, hi: si });
    }
  }
  const rects = [];
  for (const [ri, { lo, hi }] of byRun) {
    const run = runs[ri];
    const cx = run.charX ?? [];
    const x0 = cx[lo] ?? 0;
    const x1 = cx[hi + 1] ?? run.w;
    rects.push({ x: run.x + x0, y: run.y, w: Math.max(1, x1 - x0), h: run.h });
  }
  return rects;
}
