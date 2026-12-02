# rhwp 엔진(@rhwp/core)을 web/vendor/rhwp 로 복사한다.
# 엔진 버전을 올릴 때 : spike/rhwp-core 에서 npm install @rhwp/core@<버전> --ignore-scripts 후 이 스크립트를 실행한다.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root 'spike\rhwp-core\node_modules\@rhwp\core'
$dst = Join-Path $root 'web\vendor\rhwp'

if (-not (Test-Path (Join-Path $src 'rhwp_bg.wasm'))) {
    throw "엔진 패키지가 없습니다: $src"
}
if (Test-Path $dst) {
    Remove-Item -Recurse -Force $dst
}
New-Item -ItemType Directory -Force $dst | Out-Null
foreach ($f in 'rhwp.js', 'rhwp_bg.wasm', 'LICENSE', 'package.json') {
    Copy-Item (Join-Path $src $f) $dst
}
# 라이선스 고지(앱 정보 화면·배포물에 포함해야 한다)
Copy-Item -Recurse (Join-Path $src 'notices') (Join-Path $dst 'notices')

$ver = (Get-Content (Join-Path $src 'package.json') -Raw | ConvertFrom-Json).version
Write-Host "rhwp $ver -> $dst"
