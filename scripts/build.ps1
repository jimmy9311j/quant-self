# 量化自用 App 一键构建（不依赖 Gradle / Android Studio）
# 用法：powershell -ExecutionPolicy Bypass -File scripts\build.ps1
# 复用 英语学习App_workbuddy_v6\tools 下的 JDK 与 Android SDK（只读引用）。
param([string]$Version = "1.0.0")
$ErrorActionPreference = "Stop"

$root     = Split-Path -Parent $PSScriptRoot
$toolsRef = "E:\tai\英语学习App_workbuddy_v6\tools"
$jdk      = Join-Path $toolsRef "jdk"
$sdk      = Join-Path $toolsRef "android-sdk"
$bt       = Join-Path $sdk "build-tools\34.0.0"
$platform = Join-Path $sdk "platforms\android-36\android.jar"
$app      = Join-Path $root "app"
$dist     = Join-Path $root "dist"
$stage    = Join-Path $env:TEMP "quant-apk-build"
$keystore = Join-Path $root "keystore\debug.keystore"

if (-not (Test-Path "$jdk\bin\javac.exe")) { throw "缺少 JDK：$jdk" }
if (-not (Test-Path $platform)) { throw "缺少 Android 平台：$platform" }
if (-not (Test-Path "$bt\aapt2.exe")) { throw "缺少 aapt2：$bt" }
$manifestCheck = Get-Content (Join-Path $app "AndroidManifest.xml") -Raw -Encoding UTF8
if ($manifestCheck -notmatch ('android:versionName="' + [regex]::Escape($Version) + '"')) { throw "Manifest versionName 与 -Version $Version 不一致" }

# 资源完整性校验（缺文件早失败）
foreach ($f in @("assets\index.html", "assets\core.js", "assets\app.js", "assets\style.css")) {
    if (-not (Test-Path (Join-Path $app $f))) { throw "缺少 $f" }
}
& node (Join-Path $root "tests\core.test.js")
if ($LASTEXITCODE -ne 0) { throw "核心算法单测未通过" }

$env:JAVA_HOME = $jdk
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:PATH = "$jdk\bin;$bt;$env:PATH"

if (Test-Path $stage) { Remove-Item -Recurse -Force $stage }
New-Item -ItemType Directory -Force -Path $stage, "$stage\gen", "$stage\classes", "$stage\dex", "$stage\assets", $dist | Out-Null

Copy-Item -Recurse "$app\res" "$stage\res"
Copy-Item -Recurse "$app\src" "$stage\src"
Copy-Item "$app\AndroidManifest.xml" "$stage\AndroidManifest.xml"
Copy-Item "$app\assets\*" "$stage\assets\" -Force
# 自用版：若环境里有中转 API 配置，则在构建阶段注入 builtin_ai.js（只进 APK，不进源码库）
$relayKey = $env:DSH_SECRET_RELAY_AI_CONFIG
if ($relayKey) {
    $builtin = @{ baseUrl = "https://amr-link.open-design.ai/v1"; model = "deepseek-v4.1-flash"; apiKey = $relayKey.Trim(); session = ([guid]::NewGuid().ToString("N").Substring(0, 24)) } | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText("$stage\assets\builtin_ai.js", "window.__QUANT_BUILTIN_AI__ = $builtin;", (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "[builtin_ai] relay AI config injected into APK (key not printed)"
} else {
    Write-Host "[builtin_ai] no relay secret in env; builtin_ai.js left empty"
}
Copy-Item $platform "$stage\android.jar"
$platform = Join-Path $stage "android.jar"

if (-not (Test-Path $keystore)) {
    New-Item -ItemType Directory -Force -Path (Split-Path $keystore) | Out-Null
    & "$jdk\bin\keytool.exe" -genkeypair -keystore $keystore -alias quant -keyalg RSA -keysize 2048 -validity 10000 -storepass android -keypass android -dname "CN=QuantSelf, OU=Personal, O=QuantSelf, L=Beijing, ST=Beijing, C=CN" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "keytool 生成签名失败" }
}
Copy-Item $keystore "$stage\debug.keystore" -Force

Write-Host "[1/6] aapt2 compile"
& "$bt\aapt2.exe" compile --dir "$stage\res" -o "$stage\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile 失败" }

Write-Host "[2/6] aapt2 link"
$assetsArg = $stage.Replace('\', '/') + '/assets'
& "$bt\aapt2.exe" link -o "$stage\base.apk" -I $platform --manifest "$stage\AndroidManifest.xml" -A $assetsArg -R "$stage\res.zip" --java "$stage\gen" --auto-add-overlay
if ($LASTEXITCODE -ne 0) { throw "aapt2 link 失败" }

Write-Host "[3/6] javac"
$sources = @()
$sources += Get-ChildItem "$stage\gen" -Recurse -Filter *.java | ForEach-Object { $_.FullName }
$sources += Get-ChildItem "$stage\src" -Recurse -Filter *.java | ForEach-Object { $_.FullName }
$prevEap = $ErrorActionPreference; $ErrorActionPreference = "Continue"
& "$jdk\bin\javac.exe" -encoding UTF-8 -source 11 -target 11 -nowarn -classpath $platform -d "$stage\classes" @sources 2> "$stage\javac.log"
$javacRc = $LASTEXITCODE
$ErrorActionPreference = $prevEap
if (Test-Path "$stage\javac.log") { Get-Content "$stage\javac.log" -Encoding UTF8 | Out-Host }
if ($javacRc -ne 0) { throw "javac 编译失败" }

Write-Host "[4/6] d8"
$classes = @()
$classes += Get-ChildItem "$stage\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName }
$d8Args = @("--lib", $platform, "--min-api", "24", "--output", "$stage\dex") + $classes
$d8ArgFile = Join-Path $stage "d8.args"
[System.IO.File]::WriteAllLines($d8ArgFile, $d8Args)
& "$bt\d8.bat" "@$d8ArgFile"
if ($LASTEXITCODE -ne 0) { throw "d8 失败" }

Write-Host "[5/6] 打包 + zipalign"
Copy-Item "$stage\base.apk" "$stage\unsigned.apk" -Force
Push-Location "$stage\dex"
& "$jdk\bin\jar.exe" -uf "$stage\unsigned.apk" classes.dex
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "写入 classes.dex 失败" }
& "$bt\zipalign.exe" -f 4 "$stage\unsigned.apk" "$stage\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign 失败" }

Write-Host "[6/6] 签名 + 校验"
$outApk = Join-Path $dist "QuantSelf-v$Version.apk"
& "$bt\apksigner.bat" sign --ks "$stage\debug.keystore" --ks-pass pass:android --key-pass pass:android --ks-key-alias quant --v1-signing-enabled true --v2-signing-enabled true --out "$stage\signed.apk" "$stage\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner 签名失败" }
Copy-Item "$stage\signed.apk" $outApk -Force
& "$bt\apksigner.bat" verify $outApk
if ($LASTEXITCODE -ne 0) { throw "APK 签名校验失败" }
& "$bt\aapt2.exe" dump badging $outApk | Select-Object -First 4 | Out-Host
Write-Host ""
Write-Host "DONE: $outApk"
exit 0
