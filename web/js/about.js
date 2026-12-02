// 앱 정보·오픈소스 고지 창. 고지 원문은 앱 안 파일(licenses/)에서 펼칠 때 읽는다.
export const APP_VERSION = '0.1.0';

let loaded = false;

export async function showAbout(platform, engineVersion, buildDate = '') {
  const dlg = document.getElementById('dlg_about');
  const ver = await engineVersion().catch(() => '?');
  document.getElementById('spa_version').textContent = `버전: ${APP_VERSION}${buildDate ? ` (${buildDate})` : ''}`;
  document.getElementById('spa_engine').textContent = `rhwp ${ver}`;

  if (!loaded) {
    loaded = true;
    const list = await (await fetch('licenses/licenses.json')).json();
    const box = document.getElementById('sec_licenses');
    for (const item of list.filter((x) => !x.platform || x.platform === platform)) {
      const det = document.createElement('details');
      const sum = document.createElement('summary');
      sum.textContent = `${item.name} — ${item.license}`;
      const pre = document.createElement('pre');
      det.append(sum, pre);
      det.addEventListener('toggle', async () => {
        if (det.open && !pre.textContent) {
          const texts = [];
          for (const f of item.files) {
            const res = await fetch(f);
            texts.push(res.ok ? await res.text() : `(${f} 를 읽지 못했습니다)`);
          }
          pre.textContent = texts.join('\n\n────────\n\n');
        }
      });
      box.append(det);
    }
  }
  dlg.showModal();
}
