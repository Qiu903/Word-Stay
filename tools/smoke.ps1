# 词块随身记 · 冒烟测试（Windows PowerShell）
# 用法：powershell -ExecutionPolicy Bypass -File tools\smoke.ps1
# 前置：本地服务已启动（推荐 tools\serve_nocache.py）

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$base = if ($env:SMOKE_BASE) { $env:SMOKE_BASE } else { "http://127.0.0.1:8090" }
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $chrome)) {
    $chrome = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
}

$script:fail = 0
function Pass($message) { Write-Host "  [OK] $message" -ForegroundColor Green }
function Fail($message) { Write-Host "  [FAIL] $message" -ForegroundColor Red; $script:fail++ }

Write-Host "== 1. 静态资源 =="
$resources = @(
    "index.html", "library.html", "card.html", "detect.html", "write.html",
    "confuse.html", "train.html", "stats.html", "feedback.html",
    "theme.css", "app.css", "theme.js", "data.js", "core.js", "ui.js",
    "manifest.webmanifest", "sw.js", "icon-192.png", "icon-512.png"
)
foreach ($item in $resources) {
    try {
        $response = Invoke-WebRequest -Uri "$base/$item" -UseBasicParsing -TimeoutSec 10
        if ($response.StatusCode -eq 200) { Pass $item } else { Fail "$item -> HTTP $($response.StatusCode)" }
    } catch {
        Fail "$item -> $($_.Exception.Message)"
    }
}

Write-Host "== 2. JS 语法 =="
foreach ($js in @("theme.js", "data.js", "core.js", "ui.js", "sw.js")) {
    & node --check (Join-Path $root "prototype\$js") 2>$null
    if ($LASTEXITCODE -eq 0) { Pass $js } else { Fail "$js 语法错误" }
}

Write-Host "== 3. 页面渲染 =="
function Get-Rendered($url) {
    $id = [guid]::NewGuid().ToString("N")
    $profile = Join-Path $env:TEMP ("cizhuhui_smoke_$id")
    $out = Join-Path $env:TEMP ("cizhuhui_smoke_$id.html")
    $err = Join-Path $env:TEMP ("cizhuhui_smoke_$id.err")
    try {
        $arguments = @(
            "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
            "--user-data-dir=$profile", "--virtual-time-budget=4000", "--dump-dom", $url
        )
        Start-Process -FilePath $chrome -ArgumentList $arguments -Wait -NoNewWindow `
            -RedirectStandardOutput $out -RedirectStandardError $err | Out-Null
        return (Get-Content -LiteralPath $out -Raw -Encoding UTF8)
    } finally {
        Remove-Item $profile -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item $out, $err -Force -ErrorAction SilentlyContinue
    }
}
function Expect($html, $pattern, $label) {
    if ($html -match $pattern) { Pass $label } else { Fail "$label（缺 $pattern）" }
}
function ExpectNot($html, $pattern, $label) {
    if ($html -match $pattern) { Fail "$label（仍有 $pattern）" } else { Pass $label }
}

$index = Get-Rendered "$base/index.html?build=20"
Expect $index 'id="planActions"' "首页：今日计划"
ExpectNot $index '考研' "首页：不再显示考研"
ExpectNot $index '继续练' "首页：不再有继续练模块"
ExpectNot $index 'data-exam=' "首页：不再有考试切换卡片"

$library = Get-Rendered "$base/library.html"
Expect $library 'chunk-row' "词库：词块列表已渲染"
Expect $library 'abandon' "词库：能读到词条数据"
ExpectNot $library 'examFilter' "词库：不再有考试筛选"
ExpectNot $library '考研' "词库：不再显示考研"

$card = Get-Rendered "$base/card.html?mode=review&chunk=kaoyan%3Astate%3A%3Astate%20of%20affairs&exam=kaoyan"
Expect $card 'id="chunkCard"' "卡片页：卡片容器"
ExpectNot $card '考研' "卡片页：不再显示考研"
Expect $card 'id="revealDockBtn"' "卡片页：查看答案按钮"
Expect $card 'id="ratingDock"' "卡片页：底部评分栏"

$detect = Get-Rendered "$base/detect.html"
Expect $detect 'id="startBtn"' "检测页：开始按钮"
Expect $detect 'id="poolTitle"' "检测页：题库统计"
ExpectNot $detect 'id="examSwitch"' "检测页：不再有重复考试切换"

$stats = Get-Rendered "$base/stats.html"
Expect $stats 'id="settingsBar"' "我的页：设置横栏"
Expect $stats 'id="feedbackBar"' "我的页：反馈横栏"
Expect $stats '最近 7 天' "我的页：最近 7 天图表"
ExpectNot $stats '考研' "我的页：不再显示考研"
ExpectNot $stats 'scopeSwitch' "我的页：不再有统计范围切换"
ExpectNot $stats '写作缺口' "我的页：不再有写作缺口"
ExpectNot $stats '掌握分布' "我的页：不再有掌握分布"

$confuse = Get-Rendered "$base/confuse.html"
Expect $confuse 'id="startBtn"' "混淆页：开始按钮"
ExpectNot $confuse 'id="examSwitch"' "混淆页：不再有重复考试切换"

$write = Get-Rendered "$base/write.html"
Expect $write 'id="targetList"' "写作页：任务卡"

$train = Get-Rendered "$base/train.html"
Expect $train 'train-grid' "训练页：训练卡"
ExpectNot $train '考研' "训练页：不再显示考研"
ExpectNot $train '怎么选' "训练页：不再有怎么选模块"

$feedback = Get-Rendered "$base/feedback.html"
Expect $feedback '邮箱联系' "反馈页：邮箱联系区块"
Expect $feedback '1484052468@qq.com' "反馈页：联系邮箱"

Write-Host "== 4. PWA 配置 =="
$manifest = Get-Content (Join-Path $root "prototype\manifest.webmanifest") -Raw
$ui = Get-Content (Join-Path $root "prototype\ui.js") -Raw
if ($manifest -match '"display": "standalone"') { Pass "manifest standalone" } else { Fail "manifest 缺 display" }
if ($manifest -match 'build=20') { Pass "manifest start_url 带缓存版本" } else { Fail "manifest start_url 未带 build" }
if ($manifest -match 'icon-512.png') { Pass "manifest 图标" } else { Fail "manifest 缺图标" }
if ($ui -match 'unregister') { Pass "开发期 Service Worker 已注销" } else { Fail "ui.js 未注销 SW" }
if ($ui -match 'serviceWorker\.register') { Fail "ui.js 仍在注册 SW" } else { Pass "ui.js 不再注册 SW" }

Write-Host ""
if ($script:fail -gt 0) {
    Write-Host "冒烟测试未通过：$($script:fail) 项失败" -ForegroundColor Red
    exit 1
}
Write-Host "冒烟测试通过" -ForegroundColor Green
