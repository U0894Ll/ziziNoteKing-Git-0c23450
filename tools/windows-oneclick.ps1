# 一键打包 Windows 安装包：在项目文件夹里双击「一键打包Windows安装包.bat」即可。
# 需要联网。缺 Python 3.12 时用 winget 自动安装，然后依次编译窗口程序、准备随附的 Python、生成安装包。
# 本文件用带 BOM 的 UTF-8 保存，Windows 自带的 PowerShell 5 才能正确显示中文。
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location $root
# python.org 和 nuget.org 只接受 TLS 1.2，较旧的 Windows 默认可能没打开。
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

function Say([string]$text) {
    Write-Host ''
    Write-Host $text -ForegroundColor Cyan
}

function Find-Python {
    foreach ($path in "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe", "$env:ProgramFiles\Python312\python.exe") {
        if (Test-Path $path) { return $path }
    }
    $launcher = Get-Command py -ErrorAction SilentlyContinue
    if ($launcher) {
        # Windows PowerShell 5 turns a program's error output into an exception here, so catch it.
        try { $path = & $launcher.Source -3.12 -c 'import sys; print(sys.executable)' 2>$null } catch { $path = $null }
        if ($LASTEXITCODE -eq 0 -and $path) { return "$path".Trim() }
    }
    return $null
}

$started = Get-Date
try {
    Say '第 1 步 / 共 4 步：检查 Python 3.12'
    $python = Find-Python
    if (!$python) {
        if (!(Get-Command winget -ErrorAction SilentlyContinue)) {
            throw '没找到 Python 3.12，这台电脑也没有 winget。请先安装 64 位 Python 3.12：https://www.python.org/downloads/release/python-31210/'
        }
        Say '没找到 Python 3.12，正在自动安装（只装给当前用户，需要几分钟）……'
        winget install -e --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements
        $python = Find-Python
        if (!$python) { throw 'Python 3.12 安装后仍然找不到，请重新运行一次本脚本。' }
    }
    Write-Host "使用 $python"
    if (!(Test-Path "$env:WINDIR\System32\msvcp140.dll") -and (Get-Command winget -ErrorAction SilentlyContinue)) {
        Say '正在安装 Microsoft Visual C++ 运行库（可能会弹出管理员确认，请点「是」）……'
        winget install -e --id Microsoft.VCRedist.2015+.x64 --silent --accept-package-agreements --accept-source-agreements
    }

    Say '第 2 步 / 共 4 步：编译窗口程序和文字识别'
    & (Join-Path $root 'tools\build-windows.ps1')

    Say '第 3 步 / 共 4 步：准备随附的 Python（会下载 PyMuPDF 和 Pillow）'
    & (Join-Path $root 'tools\prepare-windows-runtime.ps1') -Python $python

    Say '第 4 步 / 共 4 步：生成安装包'
    & $python (Join-Path $root 'packaging\build_windows.py') --runtime (Join-Path $root '.build\runtime')
    if ($LASTEXITCODE -ne 0) { throw '生成安装包失败。' }

    $exe = Get-ChildItem (Join-Path $root 'installers') -Filter 'ZiziNotes-Setup-*-x64.exe' |
        Sort-Object LastWriteTime | Select-Object -Last 1
    if (!$exe) { throw '没有在 installers 文件夹里找到生成的安装包。' }
    $minutes = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
    Write-Host ''
    Write-Host "打包完成（用时 $minutes 分钟）：$($exe.FullName)" -ForegroundColor Green
    Start-Process explorer.exe "/select,`"$($exe.FullName)`""
} catch {
    Write-Host ''
    Write-Host ('打包失败：' + $_.Exception.Message) -ForegroundColor Red
    Write-Host '把这个窗口的内容截图或复制下来发给 Claude 就行。' -ForegroundColor Yellow
} finally {
    Write-Host ''
    Read-Host '按回车键关闭窗口' | Out-Null
}
