#requires -Version 7.0
param([switch]$TestOnly, [string]$Guide)
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    $version = (Get-Content package.json -Raw | ConvertFrom-Json).version -replace '\.0$',''
    $name = "LogicForge-v$version"
    $stage = Join-Path $env:TEMP ("LF-build-" + [guid]::NewGuid().ToString('N'))
    $app = Join-Path $stage $name
    New-Item -ItemType Directory -Path $app | Out-Null
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    if (!(Test-Path -LiteralPath $compiler)) { throw 'Missing .NET Framework C# compiler' }
    dotnet publish desktop/LogicForge.csproj -c Release -p:DebugSymbols=false -p:DebugType=None -o $app --nologo
    if ($LASTEXITCODE) {throw 'Desktop build failed'}
    Copy-Item -LiteralPath LICENSE -Destination $app
    if ($Guide) {Copy-Item -LiteralPath $Guide -Destination "$app/$name-Guide.html"}
    # Package tracked Skill files only. Never include a local profile, history or workspace.
    $skill = 'tiaxmz-tgdwjp'
    $tracked = git -c core.quotepath=false ls-files -- $skill
    if ($LASTEXITCODE -or !$tracked) {throw 'Build Windows packages in a Git checkout'}
    foreach($file in $tracked) {
        $dest = Join-Path $app $file
        New-Item -ItemType Directory -Path (Split-Path $dest) -Force | Out-Null
        Copy-Item -LiteralPath $file -Destination $dest
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $payload = Join-Path $stage 'payload.zip'
    [IO.Compression.ZipFile]::CreateFromDirectory($app,$payload)
    $common = @('/nologo','/optimize+','/utf8output','/codepage:65001',"/resource:$payload,payload.zip",
        '/r:System.IO.Compression.dll','/r:System.IO.Compression.FileSystem.dll','/r:System.Windows.Forms.dll',
        '/r:System.Drawing.dll','/r:Microsoft.CSharp.dll','/win32icon:desktop\Desk.ico')
    $exe = "$stage\$name-Setup.exe"
    & $compiler @common /target:winexe "/out:$exe" installer\Setup.cs
    if ($LASTEXITCODE) {throw 'Setup build failed'}
    & $compiler @common /define:TEST /target:exe "/out:$stage\test.exe" installer\Setup.cs installer\Setup.Tests.cs
    if ($LASTEXITCODE) {throw 'Setup test build failed'}
    & "$stage\test.exe"
    if ($LASTEXITCODE) {throw 'Setup tests failed'}
    if (!$TestOnly) {
        New-Item -ItemType Directory -Path dist -Force | Out-Null
        Copy-Item -LiteralPath $exe -Destination dist
        Compress-Archive -LiteralPath $app -DestinationPath "dist/$name-Windows.zip" -Force
        Write-Host "Ready: dist/$name-Setup.exe and dist/$name-Windows.zip"
    }
} finally {
    Pop-Location
    if ($stage -and (Split-Path $stage) -eq $env:TEMP.TrimEnd('\') -and (Split-Path $stage -Leaf) -match '^LF-build-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
