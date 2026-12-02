// 엔진 틀(engine-frame.html) 안에서 도는 코드. engine.js 가 이 틀을 만들고 버린다.
// 틀을 버리면 그 안의 WASM 메모리가 통째로 풀린다 — WASM 메모리는 한번 늘면 줄지 않기 때문에
// 문서를 바꿔 열 때마다 새 틀을 쓴다.
import init, { HwpDocument, version } from '../vendor/rhwp/rhwp.js';

window.hwpEngine = {
  /** 바깥에서 한 번 컴파일해 둔 WASM 모듈로 엔진을 올린다(틀마다 다시 컴파일하지 않는다). */
  async boot(module) {
    await init({ module_or_path: module });
    return version();
  },
  open: (bytes) => new HwpDocument(bytes),
  openWithPassword: (bytes, password) => HwpDocument.openWithPassword(bytes, password),
};
