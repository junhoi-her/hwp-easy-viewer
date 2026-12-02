# 포터블 Rust(GNU) + MinGW-w64 환경을 현재 PowerShell 세션에 잡는다. 사용 : . .\env.ps1
# MinGW 는 dlltool·windres 때문에 필요하다(windows-sys 의 raw-dylib, 실행 파일 아이콘 리소스).
$env:RUSTUP_HOME = 'D:\app\tools\rust\rustup'
$env:CARGO_HOME = 'D:\app\tools\rust\cargo'
foreach ($p in 'D:\app\tools\mingw64\bin', 'D:\app\tools\rust\cargo\bin') {
    if (-not ($env:Path -split ';' -contains $p)) {
        $env:Path = "$p;" + $env:Path
    }
}
