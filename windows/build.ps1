#Requires -Version 7.2
[CmdletBinding()]
param([string] $WorkDir = (Join-Path ([IO.Path]::GetTempPath()) "mg-$([IO.Path]::GetRandomFileName())"))
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') { throw 'Build on Windows x64.' }
$repo = Split-Path $PSScriptRoot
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
Get-VerifiedFile 'https://nodejs.org/dist/v24.18.0/node-v24.18.0-win-x64.zip' "$WorkDir/node.zip" '0ae68406b42d7725661da979b1403ec9926da205c6770827f33aac9d8f26e821'
Invoke-Program tar.exe @('-xf', "$WorkDir/node.zip", '-C', $WorkDir)
$env:Path = "$nodeDir;$env:Path"
Invoke-Program node.exe @('--version')
Invoke-Program npm.cmd @('--version')

$runtime = $WorkDir
Get-Command 7z.exe
Write-Host 'Inno present' (Test-Path "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe")
$framework = "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319"
$speech = Get-ChildItem "$env:WINDIR/Microsoft.NET/assembly/GAC_MSIL/System.Speech/*/System.Speech.dll" | Select-Object -First 1
if (!$speech) { throw 'System.Speech is required to build text-to-speech.' }
Invoke-Program "$framework/csc.exe" @('/nologo','/optimize+','/platform:x64',"/out:$runtime\MarginDesktop.exe",'/r:System.Web.dll','/r:System.Management.dll',"/r:$($speech.FullName)","$repo\windows\MarginDesktop.cs")

$package = "$WorkDir\Smoke"
$icon = "$package\resources\app\resources\win32"
New-Item -ItemType Directory $icon | Out-Null
Copy-Item "$repo\source\code-oss\resources\win32\code.ico" $icon
Copy-Item "$runtime\MarginDesktop.exe" "$package\Margin.exe"
New-Item -ItemType Directory $release | Out-Null
. "$repo\windows\package.ps1"
Remove-Item "$release\Margin*" -Force
$env:MARGIN_DESKTOP_TEST = "$runtime\MarginDesktop.exe"
Push-Location "$repo/source"
Invoke-Program npm.cmd @('ci','--prefix','code-oss/extensions/margin-tutor','--include=dev','--ignore-scripts')
Invoke-Program node.exe @('--test',"$repo/windows/runtime-test.mjs",'margin/tests/*.test.mjs')
Invoke-Program node.exe @("$repo/windows/claude-status-test.mjs")
$env:MARGIN_TEST_APP = $WorkDir
$res = "$WorkDir\resources\app\extensions\margin-tutor\resources"
Copy-Tree "$repo/source/margin/harness" "$res\Harness" @('/XD','node_modules')
New-Item -ItemType Directory "$res\Runtime" | Out-Null
Invoke-Program curl.exe @('-fsSL','--retry','3','https://registry.npmjs.org/@openai/codex/-/codex-0.149.1-win32-x64.tgz','-o',"$WorkDir/cli.tgz")
if ([Convert]::ToBase64String([Security.Cryptography.SHA512]::HashData([IO.File]::ReadAllBytes("$WorkDir/cli.tgz"))) -cne 'G3QXGAg7nyyhqOeooAMUekBCeHd8a1QByhKcVAFyzNBaI06t6Ft7nsF+1SzFS0spuIdU4YyMi5YD26ukADBQUQ==') {throw 'Wrong CLI'}
Invoke-Program tar.exe @('-xf',"$WorkDir/cli.tgz",'-C',$WorkDir)
Copy-Item "$WorkDir/package/vendor/x86_64-pc-windows-msvc/bin/codex.exe" "$res\Runtime"
Invoke-Program npm.cmd @('ci','--prefix',"$res\Harness",'--ignore-scripts')
Invoke-Program node.exe @('margin/tests/codex-usage.mjs')
Pop-Location
'passed' | Out-File "$release/verification.txt"
