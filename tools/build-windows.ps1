param([string]$SdkDirectory)
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path (Join-Path $PSScriptRoot '../Pageink')).Path
$sites = Join-Path $app 'sites'
$framework = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319'
$csc = Join-Path $framework 'csc.exe'
function Compile([string[]]$Options) {
    & $csc /nologo /target:winexe /platform:x64 /codepage:65001 @Options
    if ($LASTEXITCODE -ne 0) { throw 'C# compilation failed' }
}
$metadata = Join-Path $env:WINDIR 'System32/WinMetadata'
$refs = 'Foundation','Graphics','Media','Storage','Globalization' | ForEach-Object { "/reference:$metadata\Windows.$_.winmd" }
Compile (@("/out:$app\ocr_engine.exe","/reference:$framework\System.Runtime.dll","/reference:System.Web.Extensions.dll","/reference:$framework\System.Runtime.WindowsRuntime.dll") + $refs + "$app\ocr_engine.cs")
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
            "/reference:$env:CommonProgramFiles\Microsoft Shared\Ink\Microsoft.Ink.dll","$sites\NoteHandwriting.cs")
    }
    Compile $options
}
