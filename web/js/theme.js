// 화면 테마 : 시스템 설정 / 밝게 / 미색 / 어둡게 / 어둡게(문서도 반전).
// 고른 값은 셸이 기억한다(Android : 앱 설정, 그 밖 : localStorage). 색은 css 의 [data-theme] 가 정한다.
// 어둡게는 화면만 어둡고 문서 종이는 원본 그대로 흰색이다. 'dark-invert' 는 같은 어두운 화면에
// 문서 종이까지 뒤집는다 — <html data-theme="dark" data-paper="invert">.
import { host } from './host.js';

export const THEMES = ['system', 'light', 'sepia', 'dark', 'dark-invert'];
// 시스템 표시줄 자리(Android)에 깔 바탕색 — css 의 --bar 와 같은 값
const BAR = { light: '#ffffff', sepia: '#f6efdd', dark: '#1e2024' };

let choice = 'system';

export function currentTheme() {
  return choice;
}

/** 고른 값을 실제 테마(light·sepia·dark)로 바꿔 화면에 건다. 시스템 밝기가 바뀌었을 때도 부른다. */
export function refreshTheme() {
  const resolved = choice === 'system' ? (host.systemDark() ? 'dark' : 'light')
    : choice === 'dark-invert' ? 'dark' : choice;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  if (choice === 'dark-invert') {
    root.dataset.paper = 'invert';
  } else {
    delete root.dataset.paper;
  }
  host.applyBars?.(resolved === 'dark', BAR[resolved]);
}

export function setTheme(name) {
  if (!THEMES.includes(name)) {
    return;
  }
  choice = name;
  host.saveTheme(name);
  refreshTheme();
}

export function initTheme() {
  const saved = host.loadTheme();
  choice = THEMES.includes(saved) ? saved : 'system';
  refreshTheme();
  host.watchSystemDark?.(refreshTheme);
}
