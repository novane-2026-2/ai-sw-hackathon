param(
    [string]$Destination = (Join-Path $PSScriptRoot '../../release/GHOST.lnk')
)

$ErrorActionPreference = 'Stop'
$desktop = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$root = Split-Path -Parent $desktop
$electron = Join-Path $desktop 'node_modules/electron/dist/electron.exe'
$destination = [IO.Path]::GetFullPath($Destination)
if ([IO.Path]::GetExtension($destination) -ine '.lnk') {
    throw 'The destination must be a .lnk file.'
}

if (-not (Test-Path -LiteralPath (Join-Path $root '.venv/Scripts/python.exe'))) {
    throw 'Set up the root Python environment first. See README.md.'
}
if (-not (Test-Path -LiteralPath $electron)) {
    throw 'Install the desktop npm dependencies first. See README.md.'
}

& npm.cmd --prefix (Join-Path $root 'ui') run build
if ($LASTEXITCODE -ne 0) { throw 'GHOST UI build failed.' }
& npm.cmd --prefix $desktop run build
if ($LASTEXITCODE -ne 0) { throw 'GHOST desktop build failed.' }

$null = [IO.Directory]::CreateDirectory((Split-Path -Parent $destination))
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($destination)
$shortcut.TargetPath = $electron
$shortcut.Arguments = '"' + $desktop + '" --real'
$shortcut.WorkingDirectory = $desktop
$shortcut.Description = 'GHOST'
$shortcut.Save()
Write-Output $destination
