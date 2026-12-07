# 앱(및 그 자식 프로세스 — WebView2)이 띄운 「다른 이름으로 저장」 창에만 파일 이름을 넣고 저장을 누른다.
# 키 입력(SendKeys)을 쓰지 않는다 — 포커스가 다른 창에 있으면 엉뚱한 곳에 입력되기 때문이다.
# UI Automation 으로 해당 프로세스의 창만 찾아 값 넣기·버튼 누르기를 한다. 찾지 못하면 아무것도 하지 않고 실패를 알린다.
param([int]$AppPid, [string]$Path, [int]$TimeoutSec = 15)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [System.Windows.Automation.AutomationElement]

# 앱과 그 자손 프로세스 id
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
$ids = @($AppPid)
do {
  $more = $all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId
  $ids += $more
} while ($more)

# 이 프로세스들이 띄운 대화상자(#32770) 하나. 없으면 $null.
function Find-Dialog {
  foreach ($id in $ids) {
    $cond = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, [int]$id)
    $wins = $A::RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond) |
      Where-Object { $_.Current.ClassName -eq '#32770' }
    if ($wins) { return @($wins)[0] }
  }
  return $null
}

$deadline = (Get-Date).AddSeconds($TimeoutSec)
$dlg = $null
while (-not $dlg -and (Get-Date) -lt $deadline) {
  $dlg = Find-Dialog
  if (-not $dlg) { Start-Sleep -Milliseconds 500 }
}
if (-not $dlg) { Write-Output 'NO_DIALOG'; exit 2 }
Write-Output ("DIALOG pid={0} title={1}" -f $dlg.Current.ProcessId, $dlg.Current.Name)

# 같은 id(1001)를 주소 표시줄(ToolbarWindow32)도 쓴다 — 클래스 이름까지 맞춘다
function Find-Control([string]$Id, [string]$Class) {
  $dlg.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition($A::AutomationIdProperty, $Id))) |
    Where-Object { $_.Current.ClassName -eq $Class } | Select-Object -First 1
}
$edit = Find-Control '1001' 'Edit'
$save = Find-Control '1' 'Button'
if (-not $edit -or -not $save) { Write-Output 'NO_CONTROLS'; exit 3 }
# 이 Edit 창 핸들에만 WM_SETTEXT 를 보낸다(UIA SetValue 는 이 옛 Edit 에서 먹지 않는다)
Add-Type -Namespace Win32 -Name Msg -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern System.IntPtr SendMessage(System.IntPtr h, int msg, System.IntPtr w, string l);
[DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr h, int msg, System.IntPtr w, System.IntPtr l);
'@
[void][Win32.Msg]::SendMessage([IntPtr]$edit.Current.NativeWindowHandle, 0x000C, [IntPtr]::Zero, $Path)
Start-Sleep -Milliseconds 300
# 값이 제대로 들어갔을 때만 저장을 누른다(엉뚱한 이름으로 저장되지 않게)
$now = $edit.Current.Name   # 이 Edit 는 글자를 Name 으로 알려 준다
if ($now -ne $Path) { Write-Output "VALUE_NOT_SET [$now]"; exit 4 }
# 이 버튼은 UIA Invoke 를 지원하지 않는다 — 버튼 창 핸들에만 BM_CLICK 을 보낸다
[void][Win32.Msg]::PostMessage([IntPtr]$save.Current.NativeWindowHandle, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
Write-Output 'SAVE_CLICKED'
# 창이 닫혔는지 다시 찾아서 본다(처음 찾은 요소는 창이 닫혀도 옛 정보를 돌려준다).
# 남아 있으면 그 안의 글자와 버튼을 적어 둔다(덮어쓰기 확인 등 — 누르지는 않는다).
# 참고 : AppData·Windows 같은 폴더를 고르면 저장 창은 닫히고 WebView2 가 "이 폴더에서 파일을 열 수 없습니다" 안내를 띄운다(Chromium 의 차단 폴더).
Start-Sleep -Seconds 2
$left = Find-Dialog
if ($left) {
  Write-Output 'DIALOG_STILL_OPEN'
  foreach ($d in $left.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($d.Current.ClassName -match '^(Button|Static|DirectUIHWND|#32770|Edit)$' -and $d.Current.Name) {
      Write-Output ("  {0} id={1} name={2}" -f $d.Current.ClassName, $d.Current.AutomationId, $d.Current.Name)
    }
  }
} else {
  Write-Output 'DIALOG_CLOSED'
}

