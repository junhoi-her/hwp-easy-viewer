// 플랫폼 셸과의 접점. 셸마다 다른 것은 "인쇄 호출"·"셸이 넘겨주는 문서 열기"·"내보낸 파일 저장"이다.
// 파일 선택은 모든 셸에서 <input type=file> 을 쓴다
// (Android 는 WebChromeClient.onShowFileChooser → SAF, Windows 는 WebView2 기본 파일 대화상자).

// 테마 기억·시스템 밝기 — 브라우저·Windows 셸 공통(Android 는 셸이 맡는다)
const webTheme = {
  loadTheme() {
    try {
      return localStorage.getItem('theme') ?? 'system';
    } catch {
      return 'system';
    }
  },
  saveTheme(name) {
    try {
      localStorage.setItem('theme', name);
    } catch { /* 저장소를 못 쓰면 이번 실행 동안만 적용된다 */ }
  },
  systemDark: () => matchMedia('(prefers-color-scheme: dark)').matches,
  watchSystemDark: (fn) => matchMedia('(prefers-color-scheme: dark)').addEventListener('change', fn),
};

// 내보낸 파일 저장 — 브라우저·Windows 셸 공통.
// 저장 대화상자(showSaveFilePicker, WebView2·Chrome)가 있으면 그것으로 사용자가 고른 곳에만 쓴다.
// 사용자 동작(클릭) 안에서 불러야 한다. 없으면 내려받기로 넘긴다.
// 결과 : 'saved' | 'cancel' | 'download'
async function webSaveFile(name, mime, bytes) {
  if (window.showSaveFilePicker) {
    const ext = name.slice(name.lastIndexOf('.'));
    let handle;
    try {
      handle = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: ext === '.zip' ? 'ZIP 압축 파일' : 'Markdown 문서', accept: { [mime]: [ext] } }],
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        return 'cancel';
      }
      throw err;
    }
    const w = await handle.createWritable();
    await w.write(bytes);
    await w.close();
    return 'saved';
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'download';
}

// Android 저장 — JS 브리지는 문자열만 넘기므로 base64 조각으로 셸의 임시 파일에 모은 뒤,
// 셸이 SAF 「다른 이름으로 저장」(CREATE_DOCUMENT)을 띄워 사용자가 고른 곳에 쓴다. 저장소 권한은 쓰지 않는다.
// 결과는 셸이 hwpViewer.saveResult(id, 결과) 로 알린다 : 'saved' | 'cancel' | 'error'
const SAVE_CHUNK = 3 * 256 * 1024;   // 3의 배수 — 조각마다 base64 가 끊기지 않게
const saveWaiters = new Map();
function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
async function androidSaveFile(name, mime, bytes) {
  const shell = window.HwpShell;
  const id = shell?.saveBegin?.(name, mime);
  if (!id) {
    throw new Error('저장을 시작하지 못했습니다');
  }
  for (let i = 0; i < bytes.length; i += SAVE_CHUNK) {
    if (!shell.saveChunk(id, toBase64(bytes.subarray(i, i + SAVE_CHUNK)))) {
      throw new Error('저장할 내용을 넘기지 못했습니다');
    }
  }
  const result = new Promise((resolve) => saveWaiters.set(id, resolve));
  shell.saveEnd(id, name);
  const r = await result;
  if (r === 'error') {
    throw new Error('파일을 쓰지 못했습니다');
  }
  return r;
}
/** 셸이 저장 결과를 알려 올 때(main.js 의 hwpViewer.saveResult 가 부른다) */
export function saveResult(id, result) {
  saveWaiters.get(id)?.(result === 'saved' || result === 'cancel' ? result : 'error');
  saveWaiters.delete(id);
}

function detect() {
  // Android : MainActivity 가 addJavascriptInterface(…, "HwpAndroid") 로 넣는다.
  if (window.HwpAndroid) {
    // Android 전용 글꼴(앱 자산 /fonts/) — Windows 설치본에는 없는 파일이다.
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'fonts/fonts-android.css';
    document.head.append(link);
    return {
      // 명조 계열 글자를 이 글꼴로 그린다(svg-safe.js). 시스템에 한글 명조가 없는 기기 대비.
      serifFallback: 'HEV Myeongjo',
      kind: 'android',
      // 빌드 날짜(Gradle 이 넣는다). Windows 셸에는 아직 없어 버전만 보인다.
      buildDate: window.HwpAndroid.buildDate?.() ?? '',
      // 첫 페이지 크기(mm)를 넘겨 인쇄 대화상자의 기본 용지를 문서에 맞춘다.
      print: (title, sizeMm) => window.HwpAndroid.print(title, sizeMm?.w ?? 0, sizeMm?.h ?? 0),
      // Android 인쇄는 비동기로 WebView 를 그리므로 끝을 셸이 알려 준다(hwpViewer.afterPrint).
      clearsPrintItself: true,
      // 테마는 앱 설정에 기억한다(WebView 저장소는 꺼 두었다). 시스템 밝기가 바뀌면 셸이 hwpViewer.systemThemeChanged() 를 부른다.
      loadTheme: () => window.HwpShell?.theme() ?? 'system',
      saveTheme: (name) => window.HwpShell?.setTheme(name),
      systemDark: () => window.HwpShell?.systemDark() ?? false,
      // 시스템 표시줄 자리의 바탕색과 아이콘 밝기를 화면에 맞춘다
      applyBars: (dark, color) => window.HwpShell?.applyBars(dark, color),
      saveFile: androidSaveFile,
    };
  }
  if (window.__TAURI_INTERNALS__) {
    const invoke = (cmd) => window.__TAURI_INTERNALS__.invoke(cmd);
    return {
      ...webTheme,
      kind: 'desktop',
      print: () => window.print(),
      clearsPrintItself: false,
      saveFile: webSaveFile,
      // 파일 연결(더블클릭)로 실행됐으면 그 문서를 { name, bytes } 로 돌려준다.
      async takeLaunchDocument() {
        const name = await invoke('opened_file_name');
        if (!name) {
          return null;
        }
        const data = await invoke('take_opened_file');
        return { name, bytes: new Uint8Array(data) };
      },
    };
  }
  return { ...webTheme, kind: 'browser', print: () => window.print(), clearsPrintItself: false, saveFile: webSaveFile };
}

export const host = detect();
