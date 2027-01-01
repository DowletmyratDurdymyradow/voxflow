param([Parameter(Mandatory = $true)][string]$Setup)

$ErrorActionPreference = 'Stop'
$setupPath = (Resolve-Path -LiteralPath $Setup).Path
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('voxflow-smoke-' + [Guid]::NewGuid().ToString('N'))
$target = Join-Path $testRoot 'Payload with spaces'
$server = $null
$old = @{}
$settings = @{
  NODE_ENV = 'production'
  VOXFLOW_DIST_DIR = (Join-Path $target 'app-dist')
  GEMINI_API_KEY = 'MY_GEMINI_API_KEY'
  VOXFLOW_INSTANCE = 'installer-smoke'
  PORT = '0'
}

try {
  New-Item -ItemType Directory -Path $testRoot | Out-Null
  $arguments = '--extract-only --dir "' + $target + '"'
  $extract = Start-Process -FilePath $setupPath -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
  if ($extract.ExitCode -ne 0) { throw "Setup extraction returned $($extract.ExitCode)" }
  $protected = Start-Process -FilePath $setupPath -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
  if ($protected.ExitCode -ne 2) { throw 'Setup accepted a non-empty extraction target.' }
  $unrelated = Join-Path $testRoot 'Unrelated'
  New-Item -ItemType Directory -Path $unrelated | Out-Null
  $sentinel = Join-Path $unrelated 'keep.txt'
  Set-Content -LiteralPath $sentinel -Value 'keep this file'
  $refuse = Start-Process -FilePath $setupPath -ArgumentList ('--silent --no-launch --dir "' + $unrelated + '"') -WindowStyle Hidden -Wait -PassThru
  if ($refuse.ExitCode -ne 1 -or (Get-Content -LiteralPath $sentinel) -ne 'keep this file' -or
      (Get-ChildItem -LiteralPath $unrelated -Force).Count -ne 1) {
    throw 'Setup touched a non-empty, unrelated directory.'
  }
  foreach ($file in @('VoxFlow.exe', 'runtime/node.exe', 'runtime/LICENSE', 'backend/server.cjs', 'app-dist/index.html', '.env.example', 'LICENSE')) {
    if (!(Test-Path -LiteralPath (Join-Path $target $file) -PathType Leaf)) { throw "Missing installer payload file $file" }
  }
  if (Get-ChildItem -LiteralPath $target -Recurse -Force | Where-Object {
    $_.Name -eq 'EdgeProfile' -or ($_.Name -match '^\.env($|\.)' -and $_.Name -ne '.env.example')
  }) { throw 'A private environment file or profile shipped in the installer.' }

  foreach ($name in $settings.Keys) {
    $old[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $settings[$name], 'Process')
  }
  $stdout = Join-Path $testRoot 'stdout.txt'
  $stderr = Join-Path $testRoot 'stderr.txt'
  $server = Start-Process -FilePath (Join-Path $target 'runtime/node.exe') -ArgumentList 'backend/server.cjs' -WorkingDirectory $target -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru
  $origin = $null
  for ($attempt = 0; $attempt -lt 30 -and !$origin; $attempt++) {
    if ($server.HasExited) { throw "Bundled server exited with code $($server.ExitCode)." }
    $line = Get-Content -LiteralPath $stdout -Raw -ErrorAction SilentlyContinue
    if ($line -match 'http://127\.0\.0\.1:\d+') { $origin = $Matches[0] }
    if (!$origin) { Start-Sleep -Milliseconds 250 }
  }
  if (!$origin) { throw 'Bundled server did not start.' }
  $health = Invoke-RestMethod -Uri "$origin/api/health" -TimeoutSec 5
  if (!$health.ok -or $health.geminiConfigured -or $health.instance -ne 'installer-smoke') {
    throw 'Bundled server returned unexpected health data.'
  }
  $page = Invoke-WebRequest -Uri $origin -UseBasicParsing -TimeoutSec 5
  if ($page.Content -notmatch 'src="(/assets/[^"]+\.js)"') { throw 'Installer did not serve the frontend entry point.' }
  $asset = Invoke-WebRequest -Uri ($origin + $Matches[1]) -UseBasicParsing -TimeoutSec 5
  if ($asset.StatusCode -ne 200 -or $asset.Content.Length -lt 1000) { throw 'Frontend module could not be loaded.' }
  Write-Host 'Installer extraction, payload, bundled runtime, health and frontend asset passed.'
}
finally {
  if ($server -and !$server.HasExited) { Stop-Process -Id $server.Id }
  foreach ($name in $old.Keys) { [Environment]::SetEnvironmentVariable($name, $old[$name], 'Process') }
  if (Test-Path -LiteralPath $testRoot) {
    $resolved = (Resolve-Path -LiteralPath $testRoot).Path
    if ([IO.Path]::GetDirectoryName($resolved) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
        [IO.Path]::GetFileName($resolved) -like 'voxflow-smoke-*') {
      Remove-Item -LiteralPath $resolved -Recurse -Force
    }
  }
}
