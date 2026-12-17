# CalendarFIF Windows build-install과 deploy가 함께 쓰는 도구 준비. Windows-build-install.cmd와 Windows-deploy.cmd가 부른다.
#
#   powershell -File scripts\deploy\ensure-tools.ps1            Node를 준비한 뒤 node scripts\deploy\windows.mjs
#   powershell -File scripts\deploy\ensure-tools.ps1 -Deploy    Node와 git을 준비한 뒤 node scripts\deploy\windows.mjs --deploy
#
# 도구마다 먼저 검사하고, 없거나 버전이 낮을 때만 설치한다. 이미 맞는 것은 건드리지 않는다.
#   1. 지금 PATH에서 찾는다.  2. 레지스트리의 PATH를 다시 읽어 찾는다(방금 설치했는데 창을 다시 열지 않은 경우).
#   3. winget으로 설치한다(--no-upgrade: 이미 깔린 것을 올리지 않는다).  4. PATH를 다시 읽어 같은 실행 안에서 이어 간다.
# 관리자 권한이나 회사 보안 프로그램에 막혀 설치하지 못하면 무엇을 어떻게 설치하면 되는지 알리고 멈춘다.
# 필요한 Node 버전은 저장소의 .nvmrc(package.json의 engines와 같다)에서 읽는다. npm 의존성(npm ci)은 windows.mjs가 맡는다.
# 이 파일은 PowerShell 5.1이 한글을 읽도록 BOM이 붙은 UTF-8로 둔다.
param([switch]$Deploy)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
# Windows-*.cmd는 실행 정책이 그룹 정책(AllSigned ㆍ Restricted)으로 막힌 PC에서는 이 파일을 -File 대신 스크립트 블록으로 부른다.
# 그때는 $PSScriptRoot가 비어 있고, .cmd가 이미 저장소 폴더로 옮겨 두었으므로 지금 폴더를 쓴다.
$root = if ($PSScriptRoot) { (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path } else { (Get-Location).Path }
Set-Location -LiteralPath $root

# 회사망처럼 HTTPS를 가운데서 풀어 보는 곳에서는 Node가 Windows 인증서 저장소를 믿어야 npm ci ㆍ Electron 받기 ㆍ GitHub 올리기가 된다.
# 이 PC는 사용자 환경 변수로 켜 두었고(없으면 npm 저장소가 막혔다) 다른 PC에는 없을 수 있어, 이 창에서만 켠다(2026-12-17).
if (-not $env:NODE_USE_SYSTEM_CA) { $env:NODE_USE_SYSTEM_CA = '1' }

$needNode = [int](((Get-Content -LiteralPath (Join-Path $root '.nvmrc') -Raw).Trim().TrimStart('v') -split '\.')[0])

function Update-PathFromRegistry {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = (@($machine, $user, $env:Path) | Where-Object { $_ }) -join ';'
}

function Get-NodeMajor {
  $cmd = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $cmd) { return 0 }
  $v = & $cmd.Source -p "process.versions.node.split('.')[0]" 2>$null
  if ($LASTEXITCODE -ne 0) { return 0 }
  return [int]$v
}

function Test-Git {
  return [bool](Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue)
}

# 도구가 갖춰져 있으면 아무것도 찍지 않는다(windows.mjs가 머리말부터 찍는다. 2026-12-16 오너: 쓸데없는 로그 지우기).
# 준비하지 못하면 windows.mjs와 같은 빨간 띠로 끝낸다.
function Stop-WithGuide([string]$what, [string]$guide) {
  Write-Host ''
  Write-Host $guide
  Write-Host ''
  Write-Host '==============================' -ForegroundColor Red
  Write-Host "실패: $what 을(를) 자동으로 설치하지 못했습니다. 위 안내대로 설치한 뒤 다시 눌러 주세요." -ForegroundColor Red
  Write-Host '==============================' -ForegroundColor Red
  exit 1
}

# 검사 → PATH 다시 읽기 → winget 설치 → PATH 다시 읽기. 준비되지 않으면 안내하고 멈춘다.
function Initialize-Tool([string]$name, [scriptblock]$ready, [string]$wingetId, [string]$guide) {
  if (& $ready) { return }
  Update-PathFromRegistry
  if (& $ready) {
    Write-Host "${name}: 이 창의 PATH에 없어 시스템 PATH를 다시 읽어 찾았습니다."
    return
  }
  if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
    Stop-WithGuide $name "winget(앱 설치 관리자)이 없습니다.`n$guide"
  }
  Write-Host "${name}이(가) 없거나 버전이 낮아 winget으로 설치합니다: $wingetId (몇 분 걸릴 수 있고, 관리자 확인 창이 뜨면 '예'를 눌러 주세요)"
  & winget.exe install --id $wingetId --exact --source winget --silent --no-upgrade `
    --accept-package-agreements --accept-source-agreements --disable-interactivity
  $code = $LASTEXITCODE
  Update-PathFromRegistry
  if (& $ready) {
    Write-Host "${name}: 설치했고 PATH를 다시 읽어 이어 갑니다."
    return
  }
  Stop-WithGuide $name ("winget 종료 코드 $code. 관리자 권한이 필요하거나 회사 보안 프로그램(AhnLab MDS 등)이 설치를 막았을 수 있습니다.`n" + $guide)
}

Initialize-Tool "Node.js $needNode" { (Get-NodeMajor) -ge $needNode } "OpenJS.NodeJS.$needNode" (
  "  방법 1: 시작 메뉴에서 PowerShell을 '관리자 권한으로 실행'하고 다음을 입력한 뒤 이 파일을 다시 더블클릭합니다.`n" +
  "          winget install --id OpenJS.NodeJS.$needNode --exact --source winget`n" +
  "  방법 2: https://nodejs.org 에서 Node.js $needNode 설치 파일(.msi)을 받아 설치한 뒤 다시 더블클릭합니다.`n" +
  "  회사 PC에서 보안 프로그램이 막으면 IT 담당자에게 Node.js $needNode 설치를 요청해 주세요.")
$nodeExe = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source

if ($Deploy) {
  Initialize-Tool 'Git' { Test-Git } 'Git.Git' (
    "  방법 1: 관리자 권한 PowerShell에서 winget install --id Git.Git --exact --source winget 을 입력한 뒤 다시 더블클릭합니다.`n" +
    "  방법 2: https://git-scm.com/download/win 에서 받아 설치한 뒤 다시 더블클릭합니다.")
}

$nodeArgs = @('scripts\deploy\windows.mjs')
if ($Deploy) { $nodeArgs += '--deploy' }
& $nodeExe @nodeArgs
exit $LASTEXITCODE
