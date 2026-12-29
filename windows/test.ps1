if ((Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{C3AB2EA3-E0C9-4B97-8A69-99915061042E}_is1') -or
    (Test-Path 'HKCU:\Software\Classes\margin') -or
    (Test-Path 'HKCU:\Software\Classes\Directory\shell\Margin')) {
    throw 'Margin already has settings for this Windows user. Test with a clean account or VM.'
}
$testRoot = Join-Path $WorkDir 'Margin Test'
$installed = Start-Process $installer -ArgumentList "/SP- /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOICONS /DIR=`"$testRoot`"" -Wait -PassThru
if ($installed.ExitCode -ne 0) { throw "Installation failed ($($installed.ExitCode))" }
try {
    Invoke-Program node.exe @("$WorkDir/scripts/verify-workbench.mjs", $testRoot)
    Invoke-Program node.exe @("$repo/windows/desktop-test.mjs",$engine,$testRoot,$release)
} finally {
    $uninstaller = Get-ChildItem -Path "$testRoot/unins*.exe" | Select-Object -First 1
    if (!$uninstaller) { throw 'Missing Windows uninstaller.' }
    $removed = Start-Process $uninstaller.FullName -ArgumentList '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART' -Wait -PassThru
    if ($removed.ExitCode -ne 0 -or (Test-Path "$testRoot/Margin.exe")) { throw 'Windows uninstall failed.' }
    Write-Host 'Verified per-user install and uninstall'
}
