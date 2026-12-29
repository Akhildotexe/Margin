# Called by build.ps1 with a freshly compiled Code-OSS tree.
$app = "$package\resources\app"
$ext = "$app\extensions"
$tutor = "$ext\margin-tutor"
$resources = "$package\resources\Margo"
$runtime = "$resources\Runtime"
$harness = "$resources\Harness"
$src = "$engine/extensions/margin-tutor"
if ((Get-Content "$src/package.json" -Raw | ConvertFrom-Json).version -ne $version) { throw 'Inconsistent release versions' }
if (Test-Path "$ext/copilot") { Remove-Item -LiteralPath "$ext/copilot" -Recurse -Force }
if (Test-Path $tutor) { Remove-Item -LiteralPath $tutor -Recurse -Force }
New-Item -ItemType Directory -Path $tutor, $runtime, $harness -Force | Out-Null
Copy-Item "$src/package.json","$src/package.nls.json" $tutor
Copy-Tree "$src/dist" "$tutor/dist" @('/XF','*.map')
Copy-Tree "$src/media" "$tutor/media"
Copy-Tree "$WorkDir/margin/samples" "$resources/Samples"
Copy-Item "$WorkDir/margin/THIRD_PARTY_NOTICES.md" "$package/resources"
Copy-Item "$nodeDir/node.exe","$nodeDir/LICENSE" $runtime
Copy-Item "$engine/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe" $runtime
foreach ($file in @('bridge.mjs','claude-status.mjs','usage.mjs','prompts.cjs','run-windows.cjs','package.json','package-lock.json')) {
    Copy-Item "$WorkDir/margin/harness/$file" $harness
}
Copy-Tree "$WorkDir/margin/harness/node_modules" "$harness/node_modules" @('/XD','.bin')
$framework = "$env:WINDIR/Microsoft.NET/Framework64/v4.0.30319"
$speech = Get-ChildItem "$env:WINDIR/Microsoft.NET/assembly/GAC_MSIL/System.Speech/*/System.Speech.dll" | Select-Object -First 1
if (!$speech) { throw 'System.Speech is required to build text-to-speech.' }
Invoke-Program "$framework/csc.exe" @('/nologo','/optimize+','/platform:x64',"/out:$runtime\MarginDesktop.exe",'/r:System.Web.dll','/r:System.Management.dll',"/r:$($speech.FullName)","$repo\windows\MarginDesktop.cs")
Get-VerifiedFile 'https://open-vsx.org/api/detachhead/basedpyright/1.40.1/file/detachhead.basedpyright-1.40.1.vsix' "$WorkDir/python.vsix" 'd6fb62728d1eda5549e3764461c4295edf27943e7ef0a5b17b6a35abc7f4c995'
Invoke-Program 7z.exe @('x','-y','-bso0',"$WorkDir/python.vsix","-o$WorkDir/python")
Copy-Tree "$WorkDir/python/extension" "$ext/basedpyright"
Invoke-Program node.exe @("$WorkDir/scripts/verify-workbench.mjs", $package)
Invoke-Program "$runtime/codex.exe" @('--version')
Invoke-Program "$runtime/node.exe" @('--version')
