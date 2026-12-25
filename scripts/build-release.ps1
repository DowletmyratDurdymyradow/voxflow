$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Assert-LastExitCode([string]$StepName) {
  if ($LASTEXITCODE -ne 0) {
    throw "$StepName завершился с кодом $LASTEXITCODE"
  }
}

Write-Host '==> [1/6] Запуск модульных тестов...' -ForegroundColor Cyan
npx tsx --test src/utils/flowLogic.test.ts
Assert-LastExitCode 'Модульные тесты'

Write-Host '==> [2/6] Проверка типов TypeScript...' -ForegroundColor Cyan
npm run lint
Assert-LastExitCode 'Проверка TypeScript (npm run lint)'

Write-Host '==> [3/6] Сборка веб-интерфейса (Vite)...' -ForegroundColor Cyan
npm run build
Assert-LastExitCode 'Сборка frontend (npm run build)'

Write-Host '==> [4/6] Сборка серверного бандла (esbuild -> server.cjs)...' -ForegroundColor Cyan
npm run build:backend
Assert-LastExitCode 'Сборка backend (npm run build:backend)'

$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path $csc)) {
  throw "Не найден компилятор C# (.NET Framework 4 x64): $csc"
}

Write-Host '==> [5/6] Компиляция Windows-приложения VoxFlow.exe...' -ForegroundColor Cyan
& $csc /nologo /platform:x64 /target:winexe /optimize+ `
  "/win32icon:$root\electron\icon.ico" `
  "/out:$root\windows-app\VoxFlow.exe" `
  /reference:System.Web.Extensions.dll `
  "$root\windows-app\VoxFlowHost.cs" `
  "$root\windows-app\VoxFlowCommon.cs"
Assert-LastExitCode 'Компиляция VoxFlow.exe'

Write-Host '==> [6/6] Упаковка единого установщика VoxFlow-Setup-v1.0.0.exe...' -ForegroundColor Cyan
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }
if (!(Test-Path $nodeExe)) {
  throw "Не найден исполняемый файл Node.js: $nodeExe"
}

$buildDir = Join-Path $root 'build'
$payloadDir = Join-Path $buildDir 'payload'
$payloadZip = Join-Path $buildDir 'payload.zip'
$releaseDir = Join-Path $root 'release'
$setupExe = Join-Path $releaseDir 'VoxFlow-Setup-v1.0.0.exe'

if (Test-Path $payloadDir) { Remove-Item $payloadDir -Recurse -Force }
if (Test-Path $payloadZip) { Remove-Item $payloadZip -Force }
New-Item -ItemType Directory -Path $payloadDir -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $payloadDir 'runtime') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $payloadDir 'backend') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $payloadDir 'app-dist') -Force | Out-Null
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null

Copy-Item "$root\windows-app\VoxFlow.exe" "$payloadDir\VoxFlow.exe" -Force
Copy-Item $nodeExe "$payloadDir\runtime\node.exe" -Force
Copy-Item "$root\electron\backend\server.cjs" "$payloadDir\backend\server.cjs" -Force
Copy-Item "$root\dist\*" "$payloadDir\app-dist\" -Recurse -Force
Copy-Item "$root\electron\icon.ico" "$payloadDir\icon.ico" -Force
Copy-Item "$root\electron\icon.png" "$payloadDir\icon.png" -Force
Copy-Item "$root\.env.example" "$payloadDir\.env.example" -Force

# Жёсткая проверка: никаких личных ключей, .env или профиля браузера в дистрибутиве
$forbidden = Get-ChildItem -Path $payloadDir -Recurse -Force | Where-Object {
  $_.Name -match '^\.env(\..+)?$' -and $_.Name -ne '.env.example' -or $_.Name -eq 'EdgeProfile'
}
if ($forbidden) {
  throw "Обнаружены запрещённые файлы в payload: $($forbidden.FullName -join ', ')"
}

$apiKeyHits = Select-String -Path "$payloadDir\backend\*", "$payloadDir\app-dist\assets\*" -Pattern 'AIza[0-9A-Za-z_-]{20,}' -ErrorAction SilentlyContinue
if ($apiKeyHits) {
  throw 'Обнаружен потенциальный API-ключ в собранных файлах payload!'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $payloadDir,
  $payloadZip,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)

& $csc /nologo /platform:x64 /target:winexe /optimize+ `
  "/win32icon:$root\electron\icon.ico" `
  "/out:$setupExe" `
  /reference:System.IO.Compression.dll `
  /reference:System.IO.Compression.FileSystem.dll `
  "/resource:$payloadZip,VoxFlowSetup.payload.zip" `
  "/resource:$root\electron\icon.png,VoxFlowSetup.icon.png" `
  "$root\windows-app\VoxFlowSetup.cs" `
  "$root\windows-app\VoxFlowCommon.cs"
Assert-LastExitCode 'Компиляция VoxFlow-Setup-v1.0.0.exe'

$info = Get-Item $setupExe
$hash = (Get-FileHash $setupExe -Algorithm SHA256).Hash
$sizeMb = [Math]::Round($info.Length / 1MB, 2)

Write-Host ''
Write-Host "Установщик готов: $setupExe" -ForegroundColor Green
Write-Host "Размер: $sizeMb МБ | SHA256: $hash" -ForegroundColor Green
