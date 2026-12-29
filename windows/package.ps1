$prefix = "Margin-$version-Windows-x64"
Push-Location $package
try {
    Invoke-Program 7z.exe @('a','-tzip','-mx=5','-bso0',"$release/$prefix.zip",'.\*')
    Invoke-Program 7z.exe @('t','-bso0',"$release/$prefix.zip")
} finally { Pop-Location }
function Write-Checksum([string]$file) {
    $hash = (Get-FileHash $file -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $(Split-Path $file -Leaf)" | Set-Content "$file.sha256" -Encoding ascii
}
Write-Checksum "$release/$prefix.zip"
$iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
if (!(Test-Path $iscc) -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted') {
    Invoke-Program choco.exe @('install','innosetup','--version=6.4.3','--yes','--no-progress','--allow-downgrade')
}
if (!(Test-Path $iscc)) { throw 'Install Inno Setup 6.' }
Invoke-Program $iscc @("/DVersion=$version","/DAppTree=$package","/DOutput=$release","$repo\windows\Margin.iss")
$installer = Join-Path $release "$prefix-Setup.exe"
if (!(Test-Path $installer)) { throw 'Missing installer' }
Write-Checksum $installer
