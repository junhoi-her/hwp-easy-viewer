# HWP 간편 뷰어 (HWP Easy Viewer)

HWP·HWPX 문서를 여는 오프라인 뷰어입니다. Android와 Windows에서 같은 화면을 씁니다.

- 문서는 기기 안에서만 처리합니다. 앱은 인터넷 권한을 쓰지 않고 외부로 요청을 보내지 않습니다.
- 보기 전용입니다(확대·축소, 문서 내 검색, 인쇄·PDF 저장, 암호 문서 열기). 실험 기능으로 Markdown 내보내기가 있습니다.
- 광고·계정·유료 기능이 없습니다.
- 개인정보를 수집하지 않습니다. 자세한 내용은 [개인정보처리방침](PRIVACY.md)과 [이용약관](TERMS.md)에 있습니다.

An offline viewer for HWP/HWPX documents (the Korean word processor format) for Android and Windows.
Documents are processed on the device only; the app makes no network requests.

## 구성

| 폴더 | 내용 |
|---|---|
| `web/` | 화면과 뷰어(HTML·JS). 두 플랫폼이 함께 쓴다. `web/vendor/rhwp`는 문서 엔진(WASM) |
| `android/` | Android 셸(WebView). 패키지 `dev.hwpeasy.viewer` |
| `desktop/` | Windows 셸(Tauri 2, WebView2) |
| `spike/scripts/` | 검증용 스크립트 |

## 접근성

- 모든 버튼·입력란에 화면 읽기 프로그램용 이름이 있고, 아이콘 그림은 읽지 않게 숨겼습니다.
- 글자와 바탕의 명암비는 모든 화면 테마에서 4.5:1 이상(입력란 테두리와 초점 표시는 3:1 이상)입니다.
- Windows에서는 키보드만으로 쓸 수 있습니다.
  - Tab으로 버튼 사이를 옮겨 다닙니다.
  - 더보기 메뉴는 화살표, Home, End, Esc로 다룹니다.
  - 문서는 PageUp, PageDown으로 넘깁니다.
  - 단축키: Ctrl+O 열기, Ctrl+F 검색, F3 다음 결과, Ctrl+P 인쇄
- 한계: 문서의 그림에는 대체 글이 없습니다(문서 형식에서 가져오지 못함). 문서 본문의 색은 원본 그대로라 명암비를 보장하지 못합니다.

## 빌드

- Android: `cd android` 후 JDK 17로 `gradle assembleDebug` (Gradle 8.9, Android SDK 35)
- Windows: `cd desktop` 후 `npm install`, `npx tauri build` (Rust 필요. `env.ps1`은 작성자 PC의 포터블 도구 경로 예시)

릴리스 서명 키는 저장소에 없습니다. 키 설정 파일이 없으면 릴리스는 서명 없이 만들어집니다.

## 오픈소스

문서 엔진은 [rhwp](https://github.com/edwardkim/rhwp)(MIT)입니다. 그 밖의 구성요소와 고지 전문은 `web/licenses/`, `web/vendor/rhwp/notices/`에 있고 앱의 더보기 메뉴 「오픈소스 라이선스」에서 볼 수 있습니다.

## 이 저장소의 코드

앱 코드(위 오픈소스 구성요소를 뺀 부분)에는 공개 라이선스를 붙이지 않았습니다. 읽고 참고하실 수는 있지만, 복제·수정·재배포할 권리는 드리지 않습니다(모든 권리 보유).

The app code in this repository (excluding the open-source components above) is not released under an open-source license. All rights reserved.
