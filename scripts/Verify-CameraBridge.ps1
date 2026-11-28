$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$destination = Join-Path $project 'runtime\bridge-test'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$bridge = Join-Path $destination 'AdaCameraBridge.exe'
$receiver = Join-Path $destination 'VerifyCameraBridge.exe'
& $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$bridge" (Join-Path $PSScriptRoot 'AdaCameraBridge.cs')
if ($LASTEXITCODE -ne 0) { throw 'Bridge compilation failed.' }
& $compiler /nologo /target:exe /platform:x64 /optimize+ "/out:$receiver" (Join-Path $PSScriptRoot 'Verify-CameraBridge.cs')
if ($LASTEXITCODE -ne 0) { throw 'Receiver compilation failed.' }
& $receiver $bridge
if ($LASTEXITCODE -ne 0) { throw 'Native bridge verification failed.' }
