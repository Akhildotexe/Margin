#Requires -Version 7.2
[CmdletBinding()]
param([string] $WorkDir = (Join-Path ([IO.Path]::GetTempPath()) "mg-$([IO.Path]::GetRandomFileName())"))
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Build on Windows x64.' }
$repo = Split-Path $PSScriptRoot
if ($env:RUNNER_ENVIRONMENT -eq 'github-hosted' -and !$PSBoundParameters.ContainsKey('WorkDir')) {
    $WorkDir = Join-Path ([IO.Path]::GetPathRoot($repo)) "mg-$([IO.Path]::GetRandomFileName())"
}
$WorkDir = [IO.Path]::GetFullPath($WorkDir)
$release = Join-Path $repo release
$engine = Join-Path $WorkDir code-oss
$pin = '645f29cc3176500b4b5762ba887cf2a7f0ffdf2c'
$nodeDir = Join-Path $WorkDir node-v24.18.0-win-x64
$package = Join-Path $WorkDir VSCode-win32-x64
$version = (Get-Content "$repo/source/package.json" -Raw | ConvertFrom-Json).version

function Invoke-Program([string] $Exe, [string[]] $Arguments) {
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Exe failed with exit code $LASTEXITCODE" }
}
function Get-VerifiedFile([string] $Uri, [string] $File, [string] $Expected) {
    Invoke-Program curl.exe @('-fsSL', '--retry', '4', '--proto', '=https', '--proto-redir', '=https', $Uri, '-o', $File)
    if ((Get-FileHash -Algorithm SHA256 $File).Hash -ne $Expected) { throw "SHA-256 mismatch for $File" }
}
function Copy-Tree([string] $Source, [string] $Destination, [string[]] $Options = @()) {
    if (!(Test-Path -LiteralPath $Source -PathType Container)) { throw "Missing $Source" }
    & robocopy.exe $Source $Destination /E /XJ /IS /IT /R:2 /W:1 /NFL /NDL /NJH /NJS /NP @Options
    if ($LASTEXITCODE -ge 8) { throw "Copying $Source failed" }
    $global:LASTEXITCODE = 0
}
function Initialize-Compiler {
    $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
    $vs = & $vswhere -version '[17.0,18.0)' -products '*' -latest -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (!$vs) { throw 'Visual Studio 2022 and its Desktop development with C++ workload are required.' }
    $env:vs2022_install = $vs
    $spectre = 'Microsoft.VisualStudio.Component.VC.Runtimes.x86.x64.Spectre'
    $lib = "$vs\VC\Tools\MSVC\*\lib\spectre\x64\libcmt.lib"
    if (!(Test-Path $lib) -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted') {
        Write-Host 'Adding the MSVC v143 x64 Spectre libraries to the temporary runner'
        $installer = Join-Path (Split-Path $vswhere) 'setup.exe'
        $proc = Start-Process -FilePath $installer -Wait -PassThru -WorkingDirectory $WorkDir -ArgumentList "modify --installPath `"$vs`" --add $spectre --quiet --norestart --noUpdateInstaller"
        Write-Host "Visual Studio installer returned $($proc.ExitCode)"
    }
    if (!(Test-Path $lib)) { throw "Install the VS 2022 C++ x64 Spectre-mitigated libraries ($spectre)." }
}
if (Test-Path $WorkDir) { throw "WorkDir must be a new folder: $WorkDir" }
if (Test-Path $release) { throw 'Move the existing release folder before starting a new build.' }
$WorkDir = (New-Item -ItemType Directory -Path $WorkDir).FullName
$env:GIT_TERMINAL_PROMPT = '0'
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
$env:ELECTRON_SKIP_BINARY_DOWNLOAD = '1'
$env:npm_config_fund = 'false'
$env:npm_config_audit = 'false'
$env:npm_config_update_notifier = 'false'
$env:NODE_OPTIONS = '--max-old-space-size=8192'
$env:VSCODE_ARCH = 'x64'
$env:GOMAXPROCS = '4'
$env:GOMEMLIMIT = '6GiB'

Write-Host "Preparing Margin $version for Windows x64"
Write-Host "Workspace $WorkDir"
Get-PSDrive -PSProvider FileSystem | Select-Object Name, Free | Format-Table
Initialize-Compiler
Get-VerifiedFile 'https://nodejs.org/dist/v24.18.0/node-v24.18.0-win-x64.zip' "$WorkDir/node.zip" '0ae68406b42d7725661da979b1403ec9926da205c6770827f33aac9d8f26e821'
Invoke-Program tar.exe @('-xf', "$WorkDir/node.zip", '-C', $WorkDir)
$env:Path = "$nodeDir;$env:Path"
Invoke-Program node.exe @('--version')
Invoke-Program npm.cmd @('--version')
Invoke-Program git.exe @('-c','core.longpaths=true','-c','core.autocrlf=false','clone','--depth','1','--single-branch','--branch','1.137.0','--quiet','https://github.com/microsoft/vscode.git', $engine)
if ((git.exe -C $engine rev-parse HEAD) -ne $pin) { throw 'Unexpected Code-OSS revision' }
Copy-Tree "$repo/source" $WorkDir @('/XD', '.git', 'node_modules', 'out', 'dist', '.build', 'artifacts', 'release', '/XF', '.env', '.env.*', '.DS_Store')
Push-Location $engine
try {
    Invoke-Program node.exe @("$repo/windows/prepare.mjs")
    Write-Host 'Installing pinned dependencies'
    Invoke-Program npm.cmd @('ci','--prefix','extensions/margin-tutor','--include=dev','--ignore-scripts')
    Invoke-Program npm.cmd @('ci','--prefix',"$WorkDir/margin/harness",'--ignore-scripts')
    Invoke-Program npm.cmd @('ci','--foreground-scripts')
    Write-Host 'Type checking Margin'
    Invoke-Program node.exe @('node_modules/@typescript/native/bin/tsc', '-p','extensions/margin-tutor','--noEmit')
    Invoke-Program node.exe @('node_modules/@typescript/native/bin/tsc', '-p','src/tsconfig.json','--noEmit','--skipLibCheck')
    Write-Host 'Building Windows desktop'
    Invoke-Program npm.cmd @('run','gulp','--','vscode-win32-x64-min')
    Invoke-Program node.exe @('extensions/margin-tutor/esbuild.mts')
} finally { Pop-Location }
if (!(Test-Path "$package/Margin.exe")) { throw 'Missing Margin.exe' }
New-Item -ItemType Directory -Path $release | Out-Null
Write-Host 'Assembling the Windows release'
. "$repo/windows/assemble.ps1"
# Collect candidate files and a separate diagnostic report on the preview branch.
Get-ChildItem -File -Recurse $package | Sort-Object { $_.FullName.Length } -Descending | Select-Object -First 5 | ForEach-Object { Write-Host $_.FullName.Length $_.FullName }
try {
    . "$repo/windows/package.ps1"
    . "$repo/windows/test.ps1"
    'Installed desktop passed' | Out-File "$release/installer-check.txt"
} catch {
    Write-Warning $_
    'Failed' | Out-File "$release/installer-check.txt"
    try { Invoke-Program node.exe @("$repo/windows/desktop-test.mjs",$engine,$package,$release) } catch { Write-Warning $_ }
}
try {
$env:MARGIN_DESKTOP_TEST = "$runtime\MarginDesktop.exe"
$env:MARGIN_RUNNER_TEST = "$harness\run-windows.cjs"
Push-Location $WorkDir
try {
    Invoke-Program node.exe @('--test',"$repo/windows/runtime-test.mjs",'margin/tests/*.test.mjs')
    Invoke-Program node.exe @("$repo/windows/claude-status-test.mjs")
    $env:MARGIN_TEST_APP = $package
    Invoke-Program node.exe @('margin/tests/codex-usage.mjs')
} finally { Pop-Location }
    'Passed' | Out-File "$release/runtime-check.txt"
} catch { Write-Warning $_; 'Failed' | Out-File "$release/runtime-check.txt" }
