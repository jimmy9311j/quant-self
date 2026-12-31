# 推送到 GitHub（仓库地址由总控/用户提供）
# 用法：powershell -ExecutionPolicy Bypass -File scripts\push_github.ps1 -RepoUrl https://github.com/<user>/<repo>.git -Token $env:GITHUB_TOKEN
# Token 只在本次进程内用于拼接受保护 URL，不写入 .git/config、不落盘。
param(
    [Parameter(Mandatory = $true)][string]$RepoUrl,
    [string]$Token = $env:GITHUB_TOKEN,
    [string]$Branch = "main"
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    if (-not (Test-Path ".git")) { throw "不是 git 仓库：$root" }
    git branch -M $Branch 2>&1 | Out-Null
    $hasRemote = (git remote) -contains "origin"
    $pushUrl = $RepoUrl
    if ($Token) {
        $uri = [Uri]$RepoUrl
        $pushUrl = "https://x-access-token:$Token@$($uri.Host)$($uri.AbsolutePath)"
    }
    if ($hasRemote) { git remote set-url origin $RepoUrl } else { git remote add origin $RepoUrl }
    & git push -u $pushUrl $Branch 2>&1 | ForEach-Object { $_ -replace [regex]::Escape($Token), '***' }
    if ($LASTEXITCODE -ne 0) { throw "git push 失败（退出码 $LASTEXITCODE）" }
    Write-Host "pushed $Branch -> $RepoUrl"
} finally { Pop-Location }
