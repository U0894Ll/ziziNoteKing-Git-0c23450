# Prepare the Python runtime bundled with the Windows installer: the official x64 embeddable
# Python with PyMuPDF and Pillow, their license files and the Visual C++ runtime PyMuPDF needs.
# Run with a Python of the same minor version (3.12, which still has msilib for the installer).
# Afterwards run: python packaging/build_windows.py --runtime .build/runtime
param(
    [string]$Destination = (Join-Path $PSScriptRoot '../.build/runtime'),
    [string]$PythonVersion = '3.12.10',
    [string]$Python = 'python'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Destination = [IO.Path]::GetFullPath($Destination)
$minor = ($PythonVersion -split '\.')[0..1] -join '.'

if (Test-Path $Destination) { Remove-Item -Recurse -Force $Destination }
New-Item -ItemType Directory -Force $Destination | Out-Null
$zip = Join-Path ([IO.Path]::GetTempPath()) "python-$PythonVersion-embed-amd64.zip"
Invoke-WebRequest -UseBasicParsing "https://www.python.org/ftp/python/$PythonVersion/python-$PythonVersion-embed-amd64.zip" -OutFile $zip
Expand-Archive $zip -DestinationPath $Destination -Force

# The embeddable Python has no pip; install Windows wheels for it with the build Python.
& $Python -m pip install --disable-pip-version-check --no-compile --only-binary=:all: `
    --platform win_amd64 --python-version $minor --implementation cp `
    --target $Destination -r (Join-Path $root 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Installing PyMuPDF and Pillow failed' }
Remove-Item -Recurse -Force (Join-Path $Destination 'bin') -ErrorAction SilentlyContinue
if (!(Test-Path (Join-Path $Destination 'pymupdf'))) { throw 'PyMuPDF did not install a pymupdf folder' }

# PyMuPDF's C++ library needs msvcp140.dll, which not every Windows has. Ship one matching set of
# the Visual C++ runtime next to python.exe (app-local deployment allowed by its redistribution terms).
foreach ($name in 'vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll', 'msvcp140_1.dll') {
    $source = Join-Path $env:WINDIR "System32\$name"
    if (Test-Path $source) { Copy-Item $source $Destination -Force }
}

# License notices of everything in the runtime.
$licenses = Join-Path $Destination 'licenses'
New-Item -ItemType Directory -Force $licenses | Out-Null
$pythonLicense = Join-Path $Destination 'LICENSE.txt'
if (Test-Path $pythonLicense) { Copy-Item $pythonLicense (Join-Path $licenses 'Python-LICENSE.txt') }
Get-ChildItem $Destination -Directory -Filter '*.dist-info' | ForEach-Object {
    $files = Get-ChildItem $_.FullName -Recurse -File |
        Where-Object { $_.Name -match '^(LICEN[CS]E|COPYING|NOTICE|AUTHORS)' -or $_.Directory.Name -eq 'licenses' }
    if ($files) {
        $target = Join-Path $licenses ($_.Name -replace '\.dist-info$', '')
        New-Item -ItemType Directory -Force $target | Out-Null
        $files | Copy-Item -Destination $target -Force
    }
}

# Check the runtime works on its own and record which sources it was built from.
$versions = & (Join-Path $Destination 'python.exe') -c "import pymupdf, PIL; print(pymupdf.version[0]); print(pymupdf.version[1]); print(PIL.__version__)"
if ($LASTEXITCODE -ne 0) { throw 'The prepared runtime cannot import PyMuPDF and Pillow' }
$pymupdf, $mupdf, $pillow = $versions
Write-Host "Python $PythonVersion, PyMuPDF $pymupdf (MuPDF $mupdf), Pillow $pillow"
$sources = @(
    'The matching ZiziNotes source archive is provided alongside the Windows installer.',
    "Python $PythonVersion source: https://www.python.org/downloads/release/python-$($PythonVersion -replace '\.', '')/",
    "PyMuPDF $pymupdf source distribution: https://pypi.org/project/PyMuPDF/$pymupdf/#files",
    "MuPDF $mupdf source: https://github.com/ArtifexSoftware/mupdf/tree/$mupdf",
    "Pillow $pillow source distribution: https://pypi.org/project/pillow/$pillow/#files",
    'Upstream libraries retain their own notices. See runtime/licenses and LICENSE.'
)
[IO.File]::WriteAllText((Join-Path $root 'packaging/SOURCES.txt'), ($sources -join "`n") + "`n")
