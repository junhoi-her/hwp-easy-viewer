// 앱 정보 창과 오픈소스 라이선스 고지 창. 고지 원문은 앱 안 파일(licenses/ 등)에서 항목을 펼칠 때 읽는다.
export const APP_VERSION = '0.1.0';

export async function showAbout(engineVersion, buildDate = '') {
  const ver = await engineVersion().catch(() => '?');
  document.getElementById('spa_version').textContent = `버전 ${APP_VERSION}${buildDate ? ` (${buildDate})` : ''}`;
  document.getElementById('spa_engine').textContent = `rhwp ${ver}`;
  document.getElementById('dlg_about').showModal();
}

let loaded = false;

/** 갈래(문서 엔진·구성 요소·글꼴)별로 이름·버전·라이선스를 늘어놓는다. platform 에 해당하는 항목만 보인다. */
export async function showLicenses(platform) {
  const dlg = document.getElementById('dlg_licenses');
  const box = document.getElementById('sec_licenses');
  if (!loaded) {
    const list = await (await fetch('licenses/licenses.json')).json();
    // 갈래 제목은 목록을 넘겨도 위에 붙어 있고(css sticky), 옆에 항목 수를 보인다
    const items = list.filter((x) => !x.platform || x.platform === platform);
    const counts = new Map();
    for (const item of items) {
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }
    let category = '';
    for (const item of items) {
      if (item.category !== category) {
        category = item.category;
        const head = document.createElement('h3');
        head.textContent = category;
        const n = document.createElement('small');
        n.textContent = `${counts.get(category)}개`;
        head.append(n);
        box.append(head);
      }
      box.append(licenseItem(item));
    }
    loaded = true;
  }
  dlg.showModal();
  box.scrollTop = 0;
}

function licenseItem(item) {
  const det = document.createElement('details');
  const sum = document.createElement('summary');
  const name = document.createElement('span');
  name.className = 'lic-name';
  name.textContent = item.name;
  if (item.version) {
    const ver = document.createElement('small');
    ver.textContent = item.version;
    name.append(ver);
  }
  const kind = document.createElement('span');
  kind.className = 'lic-kind';
  kind.textContent = item.license;
  sum.append(name, kind);

  // 앱은 외부로 나가지 않으므로 주소는 누르는 링크가 아니라 글자로만 보인다
  const url = document.createElement('p');
  url.className = 'lic-url';
  url.textContent = item.url ?? '';
  url.hidden = !item.url;
  const pre = document.createElement('pre');
  det.append(sum, url, pre);
  det.addEventListener('toggle', async () => {
    if (det.open && !pre.textContent) {
      pre.textContent = '불러오는 중…';
      const texts = [];
      for (const f of item.files) {
        const res = await fetch(f).catch(() => null);
        texts.push(res?.ok ? await res.text() : `(${f} 를 읽지 못했습니다)`);
      }
      pre.textContent = texts.join('\n\n────────\n\n');
    }
  });
  return det;
}
