$ErrorActionPreference = "Stop"
$RootDir = $PSScriptRoot
$ServerScript = Join-Path $RootDir "electron\backend\server.cjs"
$DistDir = Join-Path $RootDir "dist"

$serverHealthy = $false
try {
    $null = Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/health" -TimeoutSec 1
    $serverHealthy = $true
} catch { }

if (-not $serverHealthy) {
    $env:NODE_ENV = "production"
    $env:NODE_USE_ENV_PROXY = "1"
    $env:VOXFLOW_DIST_DIR = $DistDir
    Start-Process -FilePath "node" -ArgumentList "`"$ServerScript`"" -WorkingDirectory $RootDir -WindowStyle Hidden
    for ($i = 0; $i -lt 40; $i++) {
        Start-Sleep -Milliseconds 150
        try {
            $null = Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/health" -TimeoutSec 1
            $serverHealthy = $true
            break
        } catch { }
    }
}

if (-not $serverHealthy) {
    throw "Не удалось запустить локальный сервер VoxFlow на порту 3000."
}

$psFile = Join-Path $env:TEMP "VoxFlow-Windows.ps1"
Invoke-WebRequest -Uri "http://127.0.0.1:3000/api/windows/launcher.ps1" -OutFile $psFile -UseBasicParsing
& $psFile
