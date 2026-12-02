// 플랫폼 셸과의 접점. 셸마다 다른 것은 "인쇄 호출"과 "셸이 넘겨주는 문서 열기"뿐이다.
// 파일 선택은 모든 셸에서 <input type=file> 을 쓴다
// (Android 는 WebChromeClient.onShowFileChooser → SAF, Windows 는 WebView2 기본 파일 대화상자).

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
    };
  }
  if (window.__TAURI_INTERNALS__) {
    const invoke = (cmd) => window.__TAURI_INTERNALS__.invoke(cmd);
    return {
      kind: 'desktop',
      print: () => window.print(),
      clearsPrintItself: false,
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
  return { kind: 'browser', print: () => window.print(), clearsPrintItself: false };
}

export const host = detect();
