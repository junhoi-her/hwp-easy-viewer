// 화면 테마 : 시스템 설정 / 밝게 / 미색 / 어둡게.
// 고른 값은 셸이 기억한다(Android : 앱 설정, 그 밖 : localStorage). 색은 css 의 [data-theme] 가 정한다.
import { host } from './host.js';

export const THEMES = ['system', 'light', 'sepia', 'dark'];
// 시스템 표시줄 자리(Android)에 깔 바탕색 — css 의 --bar 와 같은 값
const BAR = { light: '#ffffff', sepia: '#f6efdd', dark: '#1e2024' };

let choice = 'system';

export function currentTheme() {
  return choice;
}

/** 고른 값을 실제 테마(light·sepia·dark)로 바꿔 화면에 건다. 시스템 밝기가 바뀌었을 때도 부른다. */
export function refreshTheme() {
  const resolved = choice === 'system' ? (host.systemDark() ? 'dark' : 'light') : choice;
  document.documentElement.dataset.theme = resolved;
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
