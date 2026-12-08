// 화면 연결부 — 버튼·키보드·셸 진입점을 뷰어·검색·인쇄에 잇는다.
import {
  initEngine, isEngineReady, openDocument, openDocumentWithPassword, isPasswordRequired, isWrongPassword, engineVersion,
  releaseOldEngines,
} from './engine.js';
import { showAbout, showLicenses } from './about.js';
import { Viewer } from './viewer.js';
import { DocumentSearch } from './search.js';
import { preparePrint, clearPrint, parsePageRange } from './print.js';
import { host, saveResult } from './host.js';
import { exportMarkdown, isStopped } from './md-export.js';
import { initTheme, setTheme, currentTheme, refreshTheme } from './theme.js';

initTheme();

const $ = (id) => document.getElementById(id);

const viewer = new Viewer($('sec_viewport'), $('sec_pages'), { serifFallback: host.serifFallback });
const search = new DocumentSearch(viewer);
let hits = [];
let current = -1;
let docTitle = '';

// ---------- 상태 표시 ----------
let statusTimer = 0;
function status(msg, ms = 2500) {
  const el = $('sec_status');
  el.textContent = msg;
  el.hidden = !msg;
  clearTimeout(statusTimer);
  if (msg && ms > 0) {
    statusTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
}

// ---------- 열기 진행 표시 ----------
// 엔진이 진행률을 주지 않으므로 흐르는 막대 + 문구로 알린다.
// 문구는 문서가 없으면 화면 가운데, 이미 문서가 떠 있으면 아래 알림에 둔다.
const MSG_ENGINE = '뷰어를 준비하는 중…';
const MSG_OPENING = '문서를 여는 중…';
const MSG_OPENING_SLOW = '문서를 여는 중… 큰 문서는 시간이 걸릴 수 있습니다.';
const SLOW_MS = 5000;
let slowTimer = 0;

function busyText(msg) {
  if (viewer.pageCount) {
    status(msg, 0);
  } else {
    $('sec_empty').hidden = true;
    $('spa_opening').textContent = msg;
    $('sec_opening').hidden = false;
  }
}

/** slowMsg 를 주면 오래 걸릴 때 그 문구로 바꾼다(읽기 대기 중에만 — 파싱 중에는 타이머가 돌지 못한다). */
function showBusy(msg, slowMsg) {
  $('sec_progress').hidden = false;
  busyText(msg);
  clearTimeout(slowTimer);
  if (slowMsg) {
    slowTimer = setTimeout(() => busyText(slowMsg), SLOW_MS);
  }
}

function hideBusy() {
  clearTimeout(slowTimer);
  $('sec_progress').hidden = true;
  $('sec_opening').hidden = true;
  $('sec_empty').hidden = viewer.pageCount > 0;
  status('');
}

// 파싱은 메인 스레드를 잡는다. 그 전에 진행 표시가 실제로 그려지도록 두 프레임을 기다린다.
// 화면이 가려져 있으면 프레임이 오지 않으므로 시간 제한을 같이 둔다.
function nextPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
    setTimeout(resolve, 300);
  });
}

function setEnabled(on) {
  if (!on) {
    setImmersive(false);
  }
  document.body.classList.toggle('has-doc', on);   // 문서가 열리면 열기 버튼의 글자를 숨긴다
  for (const id of ['btn_zoomOut', 'btn_zoomIn', 'btn_search', 'btn_print', 'btn_exportMd']) {
    $(id).disabled = !on;
  }
}

// ---------- 문서 열기 ----------
// 암호 입력 창. 취소하면 null. 암호는 이 함수 밖으로 보관하지 않는다.
function askPassword(wrong) {
  const dlg = $('dlg_password');
  const input = $('sct_password');
  $('spa_passwordMsg').textContent = wrong
    ? '암호가 맞지 않습니다. 다시 입력해 주세요.'
    : '문서를 열 암호를 입력해 주세요.';
  input.value = '';
  return new Promise((resolve) => {
    const done = (value) => {
      $('frm_password').onsubmit = null;
      $('btn_passwordCancel').onclick = null;
      dlg.oncancel = null;
      input.value = '';
      dlg.close();
      resolve(value);
    };
    $('frm_password').onsubmit = (e) => {
      e.preventDefault();
      done(input.value);
    };
    $('btn_passwordCancel').onclick = () => done(null);
    dlg.oncancel = (e) => {
      e.preventDefault();
      done(null);
    };
    dlg.showModal();
    input.focus();
  });
}

async function openWithPrompt(bytes) {
  try {
    return await openDocument(bytes);
  } catch (err) {
    if (!isPasswordRequired(err)) {
      throw err;
    }
  }
  let wrong = false;
  for (;;) {
    hideBusy();   // 암호 창이 떠 있는 동안은 진행 표시를 내린다
    const password = await askPassword(wrong);
    if (password === null) {
      return null;
    }
    showBusy(MSG_OPENING);
    await nextPaint();
    try {
      return await openDocumentWithPassword(bytes, password);
    } catch (err) {
      if (!isWrongPassword(err) && !isPasswordRequired(err)) {
        throw err;
      }
      wrong = true;
    }
  }
}

const OPEN_ERRORS = {
  engine: '뷰어 엔진을 불러오지 못했습니다.',
  read: '문서를 읽지 못했습니다.',
  parse: '문서를 열지 못했습니다. HWP·HWPX 형식인지 확인해 주세요.',
};
const MSG_TOO_LARGE = '문서가 너무 커서 열지 못했습니다.';
const MSG_LARGE_OR_BROKEN = '문서를 열지 못했습니다. 문서가 너무 크거나 손상되었을 수 있습니다.';
const MSG_MEMORY_CLOSED = '메모리가 부족해 문서가 닫혔습니다. 문서가 너무 크면 열리지 않을 수 있습니다.';

/** 열기 실패 안내 문구. 메모리가 모자라 실패한 경우를 형식 오류와 구분한다. */
function openErrorMessage(stage, err) {
  if (stage === 'engine') {
    return OPEN_ERRORS.engine;
  }
  // 버퍼를 잡지 못함(RangeError) 또는 엔진·브라우저가 메모리 부족을 직접 알린 경우
  const text = String(err?.message ?? err);
  // 오류는 엔진 틀(다른 창) 안에서 만들어질 수 있어 instanceof 가 아니라 이름으로 가린다.
  if (err?.name === 'RangeError' ||/out of memory|allocation failed|array buffer allocation|invalid array length|invalid typed array length/i.test(text)) {
    return MSG_TOO_LARGE;
  }
  // 엔진(WASM)이 중단된 경우 — 메모리 부족과 손상 문서를 구분할 수 없다.
  if (err?.name === 'RuntimeError') {
    return MSG_LARGE_OR_BROKEN;
  }
  return OPEN_ERRORS[stage];
}
let openSeq = 0;

/** 문서를 연다. read 는 문서 바이트를 돌려주는 비동기 함수 — 읽는 동안에도 진행 표시가 보이게 여기서 부른다. */
async function openFrom(read, name) {
  const seq = ++openSeq;
  let stage = 'engine';
  try {
    if (!isEngineReady()) {
      showBusy(MSG_ENGINE);
      await initEngine();
    }
    stage = 'read';
    showBusy(MSG_OPENING, MSG_OPENING_SLOW);
    const bytes = await read();
    if (seq !== openSeq) {
      return;   // 더 새 열기가 시작됐다 — 진행 표시는 그쪽이 맡는다
    }
    stage = 'parse';
    clearTimeout(slowTimer);
    await nextPaint();
    const doc = await openWithPrompt(bytes);
    if (!doc) {
      hideBusy();
      return;
    }
    closeSearch();
    search.reset();
    clearPrint($('sec_print'));
    viewer.load(doc);
    releaseOldEngines();   // 이전 문서는 방금 닫혔다 — 그 문서가 쓰던 엔진 메모리를 돌려준다
    docTitle = name || '문서';
    $('spa_title').textContent = docTitle;
    $('spa_pages').textContent = `${viewer.pageCount}쪽`;
    $('spa_pages').hidden = false;
    document.title = `${docTitle} - HWP 간편 뷰어`;
    setEnabled(true);
    setImmersive(false);
    updateZoom();
    updatePageNow();
    hideBusy();   // 쪽 수는 위 바(spa_pages)와 쪽 표시가 이미 보여 주므로 따로 알리지 않는다
  } catch (err) {
    console.error(err);
    if (seq !== openSeq) {
      return;
    }
    hideBusy();
    status(openErrorMessage(stage, err), 6000);
  }
}

const openBytes = (bytes, name) => openFrom(async () => bytes, name);
const openFile = (file) => openFrom(async () => new Uint8Array(await file.arrayBuffer()), file.name);

$('btn_open').addEventListener('click', () => $('upd_file').click());
$('btn_openEmpty').addEventListener('click', () => $('upd_file').click());
$('upd_file').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (file) {
    await openFile(file);
  }
});

// 끌어다 놓기(데스크톱)
$('sec_viewport').addEventListener('dragover', (e) => e.preventDefault());
$('sec_viewport').addEventListener('drop', async (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    await openFile(file);
  }
});

// ---------- 확대·축소 ----------
function updateZoom() {
  $('spa_zoom').textContent = `${Math.round(viewer.scale * 100)}%`;
}
function zoomBy(f) {
  viewer.setScale(viewer.scale * f);
  updateZoom();
  updatePageNow();
}
$('btn_zoomIn').addEventListener('click', () => zoomBy(1.2));
$('btn_zoomOut').addEventListener('click', () => zoomBy(1 / 1.2));
$('sec_viewport').addEventListener('wheel', (e) => {
  if (e.ctrlKey && viewer.pageCount) {
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
  }
}, { passive: false });

// 두 손가락 확대(모바일).
// 손가락을 움직이는 동안에는 쪽 묶음 전체를 transform 으로만 늘려 손가락을 그대로 따라가게 하고(다시 배치하지 않아 가볍다),
// 손을 뗄 때 한 번만 실제 배율로 다시 배치한다. 손가락 사이에 있던 문서 위치는 그 자리에 그대로 둔다.
let pinch = null;
const pagesBox = $('sec_pages');
const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
const clampScale = (s) => Math.min(Viewer.MAX_SCALE, Math.max(Viewer.MIN_SCALE, s));

$('sec_viewport').addEventListener('touchstart', (e) => {
  if (e.touches.length === 2 && viewer.pageCount && !pinch) {
    const m = mid(e.touches);
    const box = pagesBox.getBoundingClientRect();
    // 손가락 사이에 있는 쪽과 그 안의 위치(비율) — 손을 뗀 뒤 같은 곳을 다시 맞추는 기준
    const pageEl = document.elementFromPoint(m.x, m.y)?.closest('.page') ?? null;
    const pr = pageEl?.getBoundingClientRect();
    pinch = {
      d: dist(e.touches) || 1,
      s: viewer.scale,
      next: viewer.scale,
      start: m,
      last: m,
      origin: { x: m.x - box.left, y: m.y - box.top },
      pageEl,
      fx: pr ? (m.x - pr.left) / pr.width : 0,
      fy: pr ? (m.y - pr.top) / pr.height : 0,
      frame: 0,
    };
    pagesBox.style.transformOrigin = `${pinch.origin.x}px ${pinch.origin.y}px`;
    pagesBox.style.willChange = 'transform';
  }
}, { passive: true });

$('sec_viewport').addEventListener('touchmove', (e) => {
  if (pinch && e.touches.length === 2) {
    e.preventDefault();
    pinch.next = clampScale(pinch.s * (dist(e.touches) / pinch.d));
    pinch.last = mid(e.touches);
    if (!pinch.frame) {
      pinch.frame = requestAnimationFrame(() => {
        if (!pinch) {
          return;
        }
        pinch.frame = 0;
        const dx = pinch.last.x - pinch.start.x;
        const dy = pinch.last.y - pinch.start.y;
        pagesBox.style.transform = `translate(${dx}px, ${dy}px) scale(${pinch.next / pinch.s})`;
        $('spa_zoom').textContent = `${Math.round(pinch.next * 100)}%`;
      });
    }
  }
}, { passive: false });

function endPinch(e) {
  if (!pinch || e.touches.length >= 2) {
    return;
  }
  const p = pinch;
  pinch = null;
  cancelAnimationFrame(p.frame);
  pagesBox.style.transform = '';
  pagesBox.style.transformOrigin = '';
  pagesBox.style.willChange = '';
  if (p.next !== p.s) {
    viewer.setScale(p.next);
    updateZoom();
    // 손가락 사이에 있던 문서 위치를 마지막 손가락 자리에 다시 맞춘다
    if (p.pageEl?.isConnected) {
      const vp = $('sec_viewport');
      const pr = p.pageEl.getBoundingClientRect();
      vp.scrollLeft += pr.left + p.fx * pr.width - p.last.x;
      vp.scrollTop += pr.top + p.fy * pr.height - p.last.y;
    }
  }
}
$('sec_viewport').addEventListener('touchend', endPinch);
$('sec_viewport').addEventListener('touchcancel', endPinch);
function dist(t) {
  return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
}

// ---------- 쪽 표시 · 쪽 이동 ----------
let pageNowFrame = 0;
let pageNowTimer = 0;
function updatePageNow() {
  const pill = $('btn_pageNow');
  pill.hidden = !viewer.pageCount;
  if (viewer.pageCount) {
    pill.textContent = `${viewer.currentPage() + 1} / ${viewer.pageCount}`;
    pill.setAttribute('aria-label', `쪽 이동, 지금 ${viewer.currentPage() + 1}쪽, 모두 ${viewer.pageCount}쪽`);
  }
  // 몰입형에서는 넘기는 동안에만 잠깐 보인다
  pill.classList.remove('faded');
  clearTimeout(pageNowTimer);
  if (document.body.classList.contains('immersive')) {
    pageNowTimer = setTimeout(() => pill.classList.add('faded'), 1500);
  }
}
$('sec_viewport').addEventListener('scroll', () => {
  if (!pageNowFrame) {
    pageNowFrame = requestAnimationFrame(() => {
      pageNowFrame = 0;
      updatePageNow();
    });
  }
}, { passive: true });

function askGoto() {
  if (!viewer.pageCount) {
    return;
  }
  const dlg = $('dlg_goto');
  const input = $('num_goto');
  const total = viewer.pageCount;
  const hint = `1 ~ ${total} 사이의 쪽 번호를 적어 주세요.`;
  $('spa_gotoMsg').textContent = hint;
  input.max = String(total);
  input.value = String(viewer.currentPage() + 1);
  const done = () => {
    $('frm_goto').onsubmit = null;
    $('btn_gotoCancel').onclick = null;
    dlg.close();
  };
  $('frm_goto').onsubmit = (e) => {
    e.preventDefault();
    const n = Number(input.value);
    if (!Number.isInteger(n) || n < 1 || n > total) {
      $('spa_gotoMsg').textContent = `이 문서는 1쪽부터 ${total}쪽까지 있습니다.`;
      input.select();
      return;
    }
    done();
    viewer.scrollToPage(n - 1);
    updatePageNow();
  };
  $('btn_gotoCancel').onclick = done;
  dlg.showModal();
  input.select();
}
$('btn_pageNow').addEventListener('click', askGoto);

// ---------- 몰입형(위 바 감추기) ----------
// 손가락으로 문서를 한 번 누르면 위 바를 감추고, 다시 누르면 되돌린다. 마우스(PC)에서는 쓰지 않는다.
function setImmersive(on) {
  const vp = $('sec_viewport');
  if (document.body.classList.contains('immersive') === on) {
    return;
  }
  // 바가 사라지거나 생기면 문서 영역의 위쪽 끝이 움직인다 — 보던 자리가 그대로 있게 그만큼 스크롤을 옮긴다
  const before = vp.getBoundingClientRect().top;
  document.body.classList.toggle('immersive', on);
  vp.scrollTop += vp.getBoundingClientRect().top - before;
  updatePageNow();
}
$('sec_viewport').addEventListener('click', (e) => {
  if (e.pointerType !== 'touch' || !viewer.pageCount || !$('sec_searchBar').hidden) {
    return;
  }
  if (!getSelection().isCollapsed) {
    return;   // 글자를 고르는 중에는 건드리지 않는다
  }
  setImmersive(!document.body.classList.contains('immersive'));
});

// ---------- 검색 ----------
function openSearch() {
  if (!viewer.pageCount) {
    return;
  }
  setImmersive(false);
  $('sec_searchBar').hidden = false;
  $('sbx_keyword').focus();
  $('sbx_keyword').select();
}
function closeSearch() {
  $('sec_searchBar').hidden = true;
  hits = [];
  current = -1;
  viewer.setHits([], -1);
  $('spa_searchCount').textContent = '';
}

let searchSeq = 0;
async function runSearch() {
  const q = $('sbx_keyword').value;
  const seq = ++searchSeq;
  const found = await search.find(q, (done, total) => {
    $('spa_searchCount').textContent = `색인 ${Math.round((done / total) * 100)}%`;
  });
  if (seq !== searchSeq) {
    return;   // 더 새 검색이 시작됐다
  }
  hits = found;
  current = hits.length ? 0 : -1;
  showCurrent();
}
function move(step) {
  if (!hits.length) {
    return;
  }
  current = (current + step + hits.length) % hits.length;
  showCurrent();
}
function showCurrent() {
  $('spa_searchCount').textContent = hits.length ? `${current + 1}/${hits.length}` : ($('sbx_keyword').value.trim() ? '0건' : '');
  viewer.setHits(hits, current);
  if (current >= 0) {
    viewer.scrollToHit(current);
  }
}

let typingTimer = 0;
$('sbx_keyword').addEventListener('input', () => {
  clearTimeout(typingTimer);
  typingTimer = setTimeout(runSearch, 250);
});
$('sbx_keyword').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    move(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    closeSearch();
  }
});
$('btn_search').addEventListener('click', openSearch);
$('btn_next').addEventListener('click', () => move(1));
$('btn_prev').addEventListener('click', () => move(-1));
$('btn_closeSearch').addEventListener('click', closeSearch);

// ---------- 인쇄 / PDF ----------
// 인쇄할 쪽을 묻는다 : 전체 / 현재 쪽 / 범위. 고른 쪽 번호(0부터) 배열을 돌려주고, 취소하면 null.
function askPrintPages() {
  const dlg = $('dlg_print');
  const range = $('txt_printRange');
  const msg = $('spa_printMsg');
  const total = viewer.pageCount;
  const now = viewer.currentPage();
  $('spa_printAll').textContent = `전체 (${total}쪽)`;
  $('spa_printCurrent').textContent = `현재 쪽 (${now + 1}쪽)`;
  $('rdo_printAll').checked = true;
  range.value = '';
  msg.hidden = true;
  return new Promise((resolve) => {
    const done = (value) => {
      $('frm_print').onsubmit = null;
      $('btn_printCancel').onclick = null;
      dlg.oncancel = null;
      range.onfocus = null;
      range.oninput = null;
      dlg.close();
      resolve(value);
    };
    // 범위 칸을 누르거나 적으면 "범위 지정"을 고른 것으로 본다
    range.onfocus = () => { $('rdo_printRange').checked = true; };
    range.oninput = () => {
      $('rdo_printRange').checked = true;
      msg.hidden = true;
    };
    $('frm_print').onsubmit = (e) => {
      e.preventDefault();
      if ($('rdo_printCurrent').checked) {
        done([now]);
      } else if ($('rdo_printRange').checked) {
        const parsed = parsePageRange(range.value, total);
        if (parsed.error) {
          msg.textContent = parsed.error;
          msg.hidden = false;
          range.focus();
          return;
        }
        done(parsed.pages);
      } else {
        done(Array.from({ length: total }, (_, p) => p));
      }
    };
    $('btn_printCancel').onclick = () => done(null);
    dlg.oncancel = (e) => {
      e.preventDefault();
      done(null);
    };
    dlg.showModal();
    $('rdo_printAll').focus();
  });
}

let printing = false;
async function doPrint() {
  if (!viewer.pageCount || printing) {
    return;
  }
  printing = true;
  try {
    // 한 쪽짜리 문서는 고를 것이 없으니 바로 인쇄한다
    const seq = openSeq;
    const picked = viewer.pageCount > 1 ? await askPrintPages() : [0];
    if (!picked || seq !== openSeq) {
      return;   // 취소했거나, 묻는 사이에 다른 문서가 열렸다
    }
    status('인쇄 준비 중…', 0);
    await preparePrint(viewer, $('sec_print'), picked, (i, n) => status(`인쇄 준비 중… ${i}/${n}`, 0));
    status('');
    const first = viewer.pages[picked[0]].info;
    host.print(docTitle, { w: first.width * 25.4 / 96, h: first.height * 25.4 / 96 });
  } catch (err) {
    console.error(err);
    status('인쇄를 준비하지 못했습니다.', 4000);
  } finally {
    printing = false;
  }
}
$('btn_print').addEventListener('click', doPrint);
window.addEventListener('afterprint', () => {
  if (!host.clearsPrintItself) {
    clearPrint($('sec_print'));
  }
});

// ---------- MD 내보내기(실험) ----------
/** 바꾼 결과를 보여 주고 저장할지 묻는다. 저장을 누르면 그 클릭 안에서 save() 를 불러 { pending: 저장 약속 } 을 돌려준다. 취소하면 null. */
function confirmExport(result, save) {
  const dlg = $('dlg_export');
  const st = result.stats;
  const parts = [];
  if (st.headings) parts.push(`제목 ${st.headings}`);
  if (st.paragraphs) parts.push(`문단 ${st.paragraphs}`);
  if (st.tables) parts.push(`표 ${st.tables}${st.htmlTables ? `(병합 칸이 있어 HTML 표로 남긴 것 ${st.htmlTables})` : ''}`);
  if (st.images) parts.push(`그림 ${st.images}`);
  if (st.equations) parts.push(`수식 ${st.equations}`);
  let summary = parts.length ? `바꾼 내용 : ${parts.join(' · ')}` : '바꿀 내용이 없습니다.';
  if (st.failed) summary += ` · 바꾸지 못한 문단 ${st.failed}`;
  $('spa_exportName').textContent = result.name;
  $('spa_exportSummary').textContent = summary;
  $('spa_exportZip').hidden = !result.zipped;
  return new Promise((resolve) => {
    const done = (value) => {
      $('btn_exportSave').onclick = null;
      $('btn_exportCancel').onclick = null;
      dlg.oncancel = null;
      dlg.close();
      resolve(value);
    };
    $('btn_exportSave').onclick = () => done({ pending: save() });   // 저장 대화상자는 클릭(사용자 동작) 안에서 열어야 한다
    $('btn_exportCancel').onclick = () => done(null);
    dlg.oncancel = (e) => {
      e.preventDefault();
      done(null);
    };
    dlg.showModal();
    $('btn_exportSave').focus();
  });
}

// 저장 파일 이름 : 문서 이름에서 확장자를 빼고, 파일 이름에 못 쓰는 글자는 _ 로
const exportBaseName = (title) => (title.replace(/\.(hwpx?|hml)$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim() || '문서');

let exporting = false;
async function doExportMd() {
  if (!viewer.pageCount || exporting) {
    return;
  }
  exporting = true;
  const seq = openSeq;
  const stopped = () => seq !== openSeq;   // 바꾸는 사이에 다른 문서가 열리면 그만둔다
  const doing = 'Markdown 으로 바꾸는 중…';
  try {
    $('sec_progress').hidden = false;
    status(doing, 0);
    await nextPaint();
    const result = await exportMarkdown(viewer.doc, exportBaseName(docTitle), {
      onProgress: (r) => status(`${doing} ${Math.round(r * 100)}%`, 0),
      shouldStop: stopped,
    });
    $('sec_progress').hidden = true;
    status('');
    if (stopped()) {
      return;
    }
    const saving = await confirmExport(result, () => host.saveFile(result.name, result.mime, result.bytes));
    if (!saving) {
      return;
    }
    if (host.kind === 'android') {
      status('저장할 곳을 고르는 중…', 0);
    }
    const r = await saving.pending;
    // 저장 창에서 이름을 바꿨을 수 있으므로 파일 이름은 적지 않는다
    status(r === 'saved' ? '저장했습니다.' : r === 'cancel' ? '저장을 취소했습니다.' : `${result.name} 내려받기를 시작했습니다.`, 4000);
  } catch (err) {
    if (isStopped(err) || stopped()) {
      return;
    }
    console.error(err);
    status('Markdown 으로 내보내지 못했습니다.', 5000);
  } finally {
    exporting = false;
    if (!stopped()) {
      $('sec_progress').hidden = true;
    }
  }
}
$('btn_exportMd').addEventListener('click', doExportMd);

// ---------- 더보기 메뉴 ----------
function menuItems() {
  return [...document.querySelectorAll('#sec_menu [role=menuitem]:not(:disabled)')];
}
function setMenu(open, { focus = false } = {}) {
  const wasOpen = !$('sec_menu').hidden;
  $('sec_menu').hidden = !open;
  $('btn_more').setAttribute('aria-expanded', String(open));
  if (open) {
    menuItems()[0]?.focus();   // 키보드로 바로 고를 수 있게 첫 항목으로
  } else if (focus && wasOpen) {
    $('btn_more').focus();     // Esc 로 닫으면 연 자리로 돌아간다
  }
}
// 메뉴 안 키보드 이동 : 위·아래 화살표(끝에서 돌아감), Home·End, Tab 으로 벗어나면 닫는다
$('sec_menu').addEventListener('keydown', (e) => {
  const items = menuItems();
  const at = items.indexOf(document.activeElement);
  let to = -1;
  if (e.key === 'ArrowDown') {
    to = (at + 1) % items.length;
  } else if (e.key === 'ArrowUp') {
    to = (at - 1 + items.length) % items.length;
  } else if (e.key === 'Home') {
    to = 0;
  } else if (e.key === 'End') {
    to = items.length - 1;
  } else if (e.key === 'Tab') {
    setMenu(false);
    return;
  }
  if (to >= 0) {
    e.preventDefault();
    items[to].focus();
  }
});
$('btn_more').addEventListener('click', () => setMenu($('sec_menu').hidden));
$('sec_menu').addEventListener('click', () => setMenu(false));   // 항목을 고르면 닫는다
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('#sec_menu, #btn_more')) {
    setMenu(false);
  }
});

// ---------- 화면 테마 ----------
$('btn_theme').addEventListener('click', () => {
  for (const radio of document.querySelectorAll('#dlg_theme input[name="theme"]')) {
    radio.checked = radio.value === currentTheme();
  }
  $('dlg_theme').showModal();
});
$('dlg_theme').addEventListener('change', (e) => {
  if (e.target.name === 'theme') {
    setTheme(e.target.value);   // 고르는 즉시 뒤 화면에 적용해 보여 준다
  }
});
$('btn_themeClose').addEventListener('click', () => $('dlg_theme').close());

// ---------- 오픈소스 라이선스 · 앱 정보 ----------
$('btn_licenses').addEventListener('click', () => showLicenses(host.kind));
$('btn_licensesClose').addEventListener('click', () => $('dlg_licenses').close());
$('btn_about').addEventListener('click', () => showAbout(engineVersion, host.buildDate));
$('btn_aboutClose').addEventListener('click', () => $('dlg_about').close());

// ---------- 단축키 ----------
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    openSearch();
  } else if (mod && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    $('upd_file').click();
  } else if (mod && e.key.toLowerCase() === 'p') {
    e.preventDefault();
    doPrint();
  } else if (e.key === 'Escape' && !$('sec_menu').hidden) {
    setMenu(false, { focus: true });
  } else if (e.key === 'F3') {
    e.preventDefault();
    move(e.shiftKey ? -1 : 1);
  }
});

// ---------- 셸 진입점 ----------
// 셸이 "다른 앱에서 열기"로 받은 문서를 넘길 때 쓴다. url 은 앱 내부(같은 출처) 주소만 받는다.
window.hwpViewer = {
  async openUrl(url, name) {
    const u = new URL(url, location.href);
    if (u.origin !== location.origin) {
      status('허용되지 않은 위치의 문서입니다.', 4000);
      return;
    }
    await openFrom(async () => {
      const res = await fetch(u);
      if (!res.ok) {
        throw new Error(`문서 읽기 실패 (${res.status})`);
      }
      return new Uint8Array(await res.arrayBuffer());
    }, name);
  },
  openBytes,
  /** 셸이 화면을 다시 띄운 뒤 그 까닭을 알릴 때 쓴다(Android : 메모리 부족으로 화면 엔진이 꺼졌을 때). */
  notice(kind) {
    if (kind === 'memory') {
      status(MSG_MEMORY_CLOSED, 10000);
    }
  },
  afterPrint() {
    clearPrint($('sec_print'));
  },
  /** 셸이 내보낸 파일 저장 결과를 알린다(Android) : 'saved' | 'cancel' | 'error' */
  saveResult(id, result) {
    saveResult(id, result);
  },
  /** 셸이 시스템의 밝게·어둡게가 바뀌었음을 알린다(Android). */
  systemThemeChanged() {
    refreshTheme();
  },
};

// 엔진을 미리 올려 첫 문서 열기를 빠르게 하고, 셸이 실행 시 넘긴 문서가 있으면 연다.
initEngine()
  .catch((err) => {
    console.error(err);
    status('뷰어 엔진을 불러오지 못했습니다.', 0);
    throw err;
  })
  .then(async () => {
    const launched = await host.takeLaunchDocument?.().catch((err) => {
      console.error(err);
      status('실행할 때 받은 문서를 읽지 못했습니다.', 5000);
      return null;
    });
    if (launched) {
      await openBytes(launched.bytes, launched.name);
    }
  })
  .catch(() => {});
