// rhwp(WASM) 엔진 로더.
// WASM 은 반드시 "바이트"로 읽어 컴파일한다 — URL 을 넘기면 rhwp.js 안에서 fetch 로 받아 오는데,
// 컴파일한 모듈을 넘기면 엔진이 네트워크를 쓸 경로가 아예 없어진다. 여기서의 fetch 는 앱 내부 자산(같은 출처)만 읽는다.
//
// 엔진은 보이지 않는 틀(engine-frame.html) 안에서 돈다. WASM 메모리는 한번 늘면 줄지 않아서,
// 큰 문서를 닫아도 그 크기만큼을 계속 붙잡고 있게 된다. 그래서 문서를 바꿔 열 때 새 틀에서 열고,
// 이전 문서가 화면에서 내려가면 옛 틀을 버려(releaseOldEngines) 메모리를 통째로 돌려준다.

let compiled = null;   // Promise<WebAssembly.Module> — 한 번만 컴파일한다
let booting = null;    // Promise<버전 문자열> — 첫 틀 준비
let current = null;    // { frame, api, used }
let loaded = false;
const retired = [];    // 이전 문서가 아직 쓰고 있을 수 있는 옛 틀
let queue = Promise.resolve();

/** 엔진이 이미 올라와 있는가(문서 열기 전에 "준비 중" 안내를 띄울지 정할 때 쓴다). */
export const isEngineReady = () => loaded;

function compileOnce() {
  if (!compiled) {
    compiled = (async () => {
      const res = await fetch(new URL('../vendor/rhwp/rhwp_bg.wasm', import.meta.url));
      if (!res.ok) {
        throw new Error(`엔진 파일을 읽지 못했습니다 (${res.status})`);
      }
      return WebAssembly.compile(await res.arrayBuffer());
    })();
  }
  return compiled;
}

async function bootFrame() {
  const module = await compileOnce();
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.tabIndex = -1;
  frame.setAttribute('aria-hidden', 'true');
  frame.src = new URL('../engine-frame.html', import.meta.url).href;
  try {
    await new Promise((resolve, reject) => {
      frame.onload = resolve;
      frame.onerror = () => reject(new Error('엔진 틀을 읽지 못했습니다'));
      document.body.append(frame);
    });
    const api = frame.contentWindow?.hwpEngine;
    if (!api) {
      throw new Error('엔진 틀을 시작하지 못했습니다');
    }
    const ver = await api.boot(module);
    return { frame, api, used: false, ver };
  } catch (err) {
    frame.remove();
    throw err;
  }
}

export function initEngine() {
  if (!booting) {
    booting = bootFrame().then((engine) => {
      current = engine;
      loaded = true;
      return engine.ver;
    });
  }
  return booting;
}

/** 아직 문서를 연 적 없는 틀을 돌려준다. 지금 틀이 쓰인 적 있으면 새 틀을 만든다. */
function freshEngine() {
  const next = queue.then(async () => {
    await initEngine();
    if (current.used) {
      const engine = await bootFrame();
      retired.push(current.frame);
      current = engine;
    }
    current.used = true;
    return current;
  });
  queue = next.catch(() => {});
  return next;
}

/** 이전 문서를 화면에서 내린(free 한) 뒤에 부른다 — 옛 틀과 그 메모리를 버린다. */
export function releaseOldEngines() {
  for (const frame of retired.splice(0)) {
    frame.remove();
  }
}

const asBytes = (b) => (b instanceof Uint8Array ? b : new Uint8Array(b));

/** 문서 바이트로 문서 객체를 연다. 열 수 없으면 예외를 던진다(암호 문서는 isPasswordRequired 로 구분). */
export async function openDocument(bytes) {
  const engine = await freshEngine();
  return engine.api.open(asBytes(bytes));
}

/** 암호 문서를 연다(openDocument 가 암호를 요구한 바로 그 틀에서). 암호가 틀리면 예외(isWrongPassword 로 구분). 암호는 어디에도 보관하지 않는다. */
export async function openDocumentWithPassword(bytes, password) {
  await initEngine();
  return current.api.openWithPassword(asBytes(bytes), password);
}

// 엔진(0.9.1) 오류 문구 기준 판정 — 엔진을 올리면 문구가 바뀌었는지 확인한다.
const message = (err) => String(err?.message ?? err);
export const isPasswordRequired = (err) => /비밀번호가 필요한|암호 문서/.test(message(err));
export const isWrongPassword = (err) => /비밀번호가 일치|불일치|복호화 실패/.test(message(err));

export async function engineVersion() {
  return initEngine();
}
