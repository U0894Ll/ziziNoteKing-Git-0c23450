param([string]$SdkDirectory, [string]$InkAssembly)
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path (Join-Path $PSScriptRoot '../Pageink')).Path
$sites = Join-Path $app 'sites'
$framework = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319'
$csc = Join-Path $framework 'csc.exe'
function Compile([string[]]$Options, [string]$Target = 'winexe') {
    & $csc /nologo /target:$Target /platform:x64 /codepage:65001 @Options
    if ($LASTEXITCODE -ne 0) { throw 'C# compilation failed' }
}
$metadata = Join-Path $env:WINDIR 'System32/WinMetadata'

# The handwriting pad needs Microsoft.Ink.dll to compile against. Desktop Windows keeps it under
# Common Files; build servers such as GitHub's may only have it in the assembly cache or component store.
function Find-InkAssembly {
    foreach ($path in "$env:CommonProgramFiles\Microsoft Shared\Ink\Microsoft.Ink.dll",
                      "${env:CommonProgramFiles(x86)}\Microsoft Shared\Ink\Microsoft.Ink.dll") {
        if (Test-Path $path) { return $path }
    }
    $folders = @("$env:WINDIR\Microsoft.NET\assembly\GAC_MSIL\Microsoft.Ink", "$env:WINDIR\assembly\GAC_MSIL\Microsoft.Ink")
    $folders += Get-ChildItem "$env:WINDIR\WinSxS" -Directory -Filter '*microsoft.ink_*' -ErrorAction SilentlyContinue | ForEach-Object FullName
    foreach ($folder in $folders) {
        if (!(Test-Path $folder)) { continue }
        $found = Get-ChildItem $folder -Recurse -Filter 'Microsoft.Ink.dll' -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($found) { return $found.FullName }
    }
    return $null
}
if (!$InkAssembly) { $InkAssembly = Find-InkAssembly }
if (!$InkAssembly -and (Get-Command Install-WindowsFeature -ErrorAction SilentlyContinue)) {
    # Windows Server: the Ink and Handwriting Services feature provides the assembly.
    Install-WindowsFeature InkAndHandwritingServices | Out-Null
    $InkAssembly = Find-InkAssembly
}
if (!$InkAssembly) { throw 'Microsoft.Ink.dll not found; pass -InkAssembly with its path' }
Write-Host "Microsoft.Ink: $InkAssembly"
$refs = 'Foundation','Graphics','Media','Storage','Globalization' | ForEach-Object { "/reference:$metadata\Windows.$_.winmd" }
# The OCR helper must be a console program: it sets Console.OutputEncoding, which throws without a
# console. ocr.py starts it with CREATE_NO_WINDOW, so no console window appears.
Compile (@("/out:$app\ocr_engine.exe","/reference:$framework\System.Runtime.dll","/reference:System.Web.Extensions.dll","/reference:$framework\System.Runtime.WindowsRuntime.dll") + $refs + "$app\ocr_engine.cs") 'exe'
if (!$SdkDirectory) {
    $SdkDirectory = Join-Path $PSScriptRoot '../.build/webview2'
    if (!(Test-Path "$SdkDirectory/lib/net45/Microsoft.Web.WebView2.Core.dll")) {
        New-Item -Force -ItemType Directory $SdkDirectory | Out-Null
        $zip = Join-Path $SdkDirectory 'sdk.zip'
        Invoke-WebRequest -UseBasicParsing 'https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2365.46' -OutFile $zip
        Expand-Archive $zip -DestinationPath $SdkDirectory -Force
    }
}
foreach ($name in 'Core','WinForms') {
    Copy-Item "$SdkDirectory/lib/net45/Microsoft.Web.WebView2.$name.dll" $sites -Force
}
Copy-Item "$SdkDirectory/runtimes/win-x64/native/WebView2Loader.dll" $sites -Force
foreach ($entry in @('Reader','Site')) {
    $output = if ($entry -eq 'Reader') { 'PageinkReader' } else { 'PageinkSites' }
    $options = @("/out:$sites\$output.exe","/win32icon:$app\reader.ico","/reference:$sites\Microsoft.Web.WebView2.Core.dll","/reference:$sites\Microsoft.Web.WebView2.WinForms.dll","/reference:System.Drawing.dll","/reference:System.Windows.Forms.dll","$sites\${entry}Window.cs")
    if ($entry -eq 'Reader') {
        $options += @("/reference:$framework\System.Runtime.dll","/reference:$framework\System.Runtime.WindowsRuntime.dll",
            "/reference:$metadata\Windows.Foundation.winmd","/reference:$metadata\Windows.UI.winmd",
            "/reference:$InkAssembly","$sites\NoteHandwriting.cs")
    }
    Compile $options
}
