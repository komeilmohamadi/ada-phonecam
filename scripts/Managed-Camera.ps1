param([ValidateSet('Install','Remove','InstallFilters','RemoveFilters')][string]$Action = 'Install', [string]$DataDirectory = '', [string]$FilterSource = '')
$ErrorActionPreference = 'Stop'
# A Node/Electron parent may inherit PowerShell 7 module paths. Use Windows built-ins.
$env:PSModulePath = Join-Path $PSHOME 'Modules'
$root = Split-Path -Parent $PSScriptRoot
$programFiles = [Environment]::GetFolderPath([System.Environment+SpecialFolder]::ProgramFiles)
$folder = Join-Path $programFiles 'AdaPhoneCam\CameraFilter'
$data = if ($DataDirectory) { [IO.Path]::GetFullPath($DataDirectory) } else { Join-Path $root 'runtime' }
$helper = Join-Path $data 'native-camera\AdaCameraBridge.exe'
$marker = Join-Path $data 'native-camera\installed.json'
$deferred = Join-Path $data 'native-camera\setup-deferred'
$category = 'SOFTWARE\Classes\CLSID\{860BB310-5D01-11D0-BD3B-00A0C911CE86}\Instance'
$prefix = '5C2CD55C-92AD-4999-8666-912BD3E700'
$revision = '3ed54c325e0ad71afcf4f246c07e5e17b3d7f2d2'
$filters = @(
    @{ View = [Microsoft.Win32.RegistryView]::Registry64; Id = "{$($prefix)10}"; File = 'UnityCaptureFilter64.dll'; Hash = 'cd6d7de9e25fe67e6ba1c8e57b01a634412e562d'; Sha256 = '72812f5363d8ecb45632253f8c8c888844b1b62e27616f3c8cc21064ccde25e5'; Regsvr = 'System32\regsvr32.exe' },
    @{ View = [Microsoft.Win32.RegistryView]::Registry32; Id = "{$($prefix)20}"; File = 'UnityCaptureFilter32.dll'; Hash = 'da0b41011faa1de004c8b58f57ad02eea3d10233'; Sha256 = 'aa3ebdf03dea7f3aab3dd7b724751f49ed71672256b57c6a19aa6809cabf30ba'; Regsvr = 'SysWOW64\regsvr32.exe' }
)
function Assert-Platform {
    if (-not [Environment]::Is64BitOperatingSystem -or -not [Environment]::Is64BitProcess -or $env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
        throw 'This preview requires 64-bit x86 Windows and 64-bit Windows PowerShell.'
    }
}
function Assert-NoReparse([string]$Path) {
    if ((Test-Path -LiteralPath $Path) -and ((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Refusing to use a reparse point: $Path"
    }
}
function Git-BlobHash([string]$Path) {
    $bytes = [IO.File]::ReadAllBytes($Path)
    $header = [Text.Encoding]::ASCII.GetBytes("blob $($bytes.Length)" + [char]0)
    $combined = New-Object byte[] ($header.Length + $bytes.Length)
    [Array]::Copy($header, 0, $combined, 0, $header.Length)
    [Array]::Copy($bytes, 0, $combined, $header.Length, $bytes.Length)
    $sha = [Security.Cryptography.SHA1]::Create()
    try { return ([BitConverter]::ToString($sha.ComputeHash($combined))).Replace('-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}
function Assert-FilterHash([string]$Path, $Filter) {
    if ((Git-BlobHash $Path) -ne $Filter.Hash -or (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Filter.Sha256) { throw "Pinned filter checksum mismatch: $Path" }
}
function Open-Registry($Filter) {
    return [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, $Filter.View)
}
function Assert-NoConflict($Filter) {
    $expected = Join-Path $folder $Filter.File
    $reg = Open-Registry $Filter
    try {
        $classes = $reg.OpenSubKey('SOFTWARE\Classes\CLSID')
        try {
            foreach ($id in $classes.GetSubKeyNames()) {
                if (-not $id.StartsWith("{$prefix", [StringComparison]::OrdinalIgnoreCase)) { continue }
                $server = $classes.OpenSubKey("$id\InprocServer32")
                if (-not $server) { throw "Existing UnityCapture COM entry requires manual review: $id" }
                try {
                    $actual = [string]$server.GetValue('')
                    $propertyId = if ($Filter.View -eq [Microsoft.Win32.RegistryView]::Registry64) { "{$($prefix)11}" } else { "{$($prefix)21}" }
                    if ($actual -ne $expected -or ($id -ne $Filter.Id -and $id -ne $propertyId)) {
                        throw "Existing UnityCapture registration detected ($id). Uninstall the previous UnityCapture installation before installing Ada. Nothing has been overwritten."
                    }
                } finally { $server.Dispose() }
            }
        } finally { $classes.Dispose() }
        $entries = $reg.OpenSubKey($category)
        if ($entries) {
            try {
                foreach ($id in $entries.GetSubKeyNames()) {
                    $entry = $entries.OpenSubKey($id)
                    try {
                        if ($entry.GetValue('FriendlyName') -eq 'Ada PhoneCam' -and $id -ne $Filter.Id) {
                            throw 'An existing Ada PhoneCam alias uses another backend. Remove it first (Virtual-Camera.cmd Remove if it is the old OBS alias).'
                        }
                    } finally { $entry.Dispose() }
                }
            } finally { $entries.Dispose() }
        }
    } finally { $reg.Dispose() }
}
function Is-Registered($Filter) {
    $reg = Open-Registry $Filter
    try {
        $entry = $reg.OpenSubKey("$category\$($Filter.Id)")
        $server = $reg.OpenSubKey("SOFTWARE\Classes\CLSID\$($Filter.Id)\InprocServer32")
        try {
            return ($null -ne $entry -and $null -ne $server -and $entry.GetValue('FriendlyName') -eq 'Ada PhoneCam' -and $server.GetValue('') -eq (Join-Path $folder $Filter.File))
        } finally {
            if ($entry) { $entry.Dispose() }
            if ($server) { $server.Dispose() }
        }
    } finally { $reg.Dispose() }
}
function Has-OwnedRegistration($Filter) {
    $reg = Open-Registry $Filter
    try {
        $expected = Join-Path $folder $Filter.File
        $propertyId = if ($Filter.View -eq [Microsoft.Win32.RegistryView]::Registry64) { "{$($prefix)11}" } else { "{$($prefix)21}" }
        foreach ($id in @($Filter.Id, $propertyId)) {
            $entry = $reg.OpenSubKey("SOFTWARE\Classes\CLSID\$id\InprocServer32")
            if ($entry) {
                try { if ($entry.GetValue('') -eq $expected) { return $true } }
                finally { $entry.Dispose() }
            }
        }
        return $false
    } finally { $reg.Dispose() }
}
function Invoke-Regsvr($Filter, [bool]$Remove) {
    $dll = Join-Path $folder $Filter.File
    Assert-NoReparse $dll
    Assert-FilterHash $dll $Filter
    $arg = if ($Remove) { "/s /u `"$dll`"" } else { "/s `"/i:UnityCaptureName=Ada PhoneCam`" `"$dll`"" }
    $process = Start-Process -FilePath (Join-Path $env:SystemRoot $Filter.Regsvr) -ArgumentList $arg -PassThru -Wait -WindowStyle Hidden
    if ($process.ExitCode -ne 0) { throw "Camera registration failed for $($Filter.File), exit $($process.ExitCode)." }
}
function Invoke-Admin([string]$Operation) {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $parameters = @{
        FilePath = $ps
        ArgumentList = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Action $Operation"
        Wait = $true
        PassThru = $true
        WindowStyle = 'Hidden'
    }
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { $parameters.Verb = 'RunAs' }
    $proc = Start-Process @parameters
    if ($proc.ExitCode -ne 0) { throw 'Elevated camera setup failed or was cancelled. Run native-camera.cmd status and check for registration conflicts.' }
}
try {
    Assert-Platform
    if ($Action -eq 'InstallFilters' -or $Action -eq 'RemoveFilters') {
        $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
        if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Administrator approval is required for filter registration.' }
        Assert-NoReparse (Split-Path -Parent $folder)
        Assert-NoReparse $folder
        foreach ($filter in $filters) { Assert-NoConflict $filter }
        if ($Action -eq 'InstallFilters') {
            New-Item -ItemType Directory -Path $folder -Force | Out-Null
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            foreach ($filter in $filters) {
                $dll = Join-Path $folder $filter.File
                Assert-NoReparse $dll
                if (-not (Test-Path -LiteralPath $dll)) {
                    $temporary = Join-Path $folder ([Guid]::NewGuid().ToString('N') + '.download')
                    try {
                        $url = "https://raw.githubusercontent.com/schellingb/UnityCapture/$revision/Install/$($filter.File)"
                        if ($FilterSource) {
                            $cached = Join-Path $FilterSource $filter.File
                            Assert-NoReparse $FilterSource
                            Assert-NoReparse $cached
                            Assert-FilterHash $cached $filter
                            Copy-Item -LiteralPath $cached -Destination $temporary
                        } else { Invoke-WebRequest -Uri $url -UseBasicParsing -OutFile $temporary -TimeoutSec 90 }
                        Assert-FilterHash $temporary $filter
                        Move-Item -LiteralPath $temporary -Destination $dll
                    } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
                }
                Assert-FilterHash $dll $filter
            }
            foreach ($filter in $filters) {
                if (-not (Is-Registered $filter)) { Invoke-Regsvr $filter $false }
                if (-not (Is-Registered $filter)) { throw "Camera registration did not verify in $($filter.View)." }
            }
            Write-Host 'Ada PhoneCam DirectShow filter installed in both registry views.'
        } else {
            foreach ($filter in $filters) {
                $dll = Join-Path $folder $filter.File
                if ((Is-Registered $filter) -or (Has-OwnedRegistration $filter)) {
                    Invoke-Regsvr $filter $true
                    if ((Is-Registered $filter) -or (Has-OwnedRegistration $filter)) { throw 'Camera registration still exists; close camera applications and retry.' }
                }
                if (Test-Path -LiteralPath $dll) {
                    Assert-NoReparse $dll
                    Assert-FilterHash $dll $filter
                    try { Remove-Item -LiteralPath $dll -ErrorAction Stop }
                    catch {
                        # A camera client may retain the DLL after COM unregistration.
                        # Keep the verified binary for a later setup; never weaken its ACL.
                        Write-Warning "Camera registration removed; $($filter.File) remains in use. Close camera clients before cleanup or restart Windows."
                    }
                }
            }
            Write-Host 'Managed Ada PhoneCam filter removed.'
        }
    } elseif ($Action -eq 'Install') {
        $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
        if (-not (Test-Path -LiteralPath $csc)) { throw 'Windows .NET Framework 4.x C# compiler is unavailable.' }
        if (Test-Path -LiteralPath (Join-Path $data 'server.json')) { throw 'Stop Ada PhoneCam with Stop.bat before installing the Windows camera.' }
        Assert-NoReparse $root
        Assert-NoReparse $data
        Assert-NoReparse (Split-Path -Parent $helper)
        Assert-NoReparse $helper
        Assert-NoReparse $marker
        New-Item -ItemType Directory -Path (Split-Path -Parent $helper) -Force | Out-Null
        if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker }
        & $csc /nologo /target:exe /platform:x64 /optimize+ "/out:$helper" (Join-Path $PSScriptRoot 'AdaCameraBridge.cs')
        if ($LASTEXITCODE -ne 0) { throw 'Ada camera helper compilation failed.' }
        $needsRegistration = $false
        foreach ($filter in $filters) {
            Assert-NoConflict $filter
            if (-not (Is-Registered $filter)) { $needsRegistration = $true }
            else { Assert-FilterHash (Join-Path $folder $filter.File) $filter }
        }
        if ($needsRegistration) { Invoke-Admin 'InstallFilters' }
        foreach ($filter in $filters) { if (-not (Is-Registered $filter)) { throw 'Camera registration could not be verified.' } }
        $sourceHash = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'AdaCameraBridge.cs') -Algorithm SHA256).Hash.ToLowerInvariant()
        $helperHash = (Get-FileHash -LiteralPath $helper -Algorithm SHA256).Hash.ToLowerInvariant()
        @{ version = 2; backend = 'unitycapture'; sourceSha256 = $sourceHash; helperSha256 = $helperHash } | ConvertTo-Json | Set-Content -LiteralPath $marker -Encoding ASCII
        if (Test-Path -LiteralPath $deferred) { Remove-Item -LiteralPath $deferred }
        Write-Host 'Managed camera setup complete. Enable Windows camera output in Studio to start the helper.'
    } else {
        if (Test-Path -LiteralPath (Join-Path $data 'server.json')) { throw 'Stop Ada PhoneCam with Stop.bat before removing the Windows camera.' }
        Invoke-Admin 'RemoveFilters'
        if (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker }
        New-Item -ItemType Directory -Path (Split-Path -Parent $helper) -Force | Out-Null
        Set-Content -LiteralPath $deferred -Encoding ASCII -Value 'Removed by user.'
        if (Test-Path -LiteralPath $helper) { Remove-Item -LiteralPath $helper }
        Write-Host 'Managed camera removed; other Ada PhoneCam features are unchanged.'
    }
} catch {
    Write-Host ("Windows camera setup failed: " + $_.Exception.Message) -ForegroundColor Red
    exit 1
}
