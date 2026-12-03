<#
一键发布到 GitHub 并创建 Release（需 GitHub Personal Access Token，具备 repo 权限）

用法：
  pwsh tools/publish-github.ps1 -Repo <owner/repo> -Token <PAT> -Version 1.0.0

- 会把当前仓库 push 到 main 分支
- 会创建 tag v<Version> 并生成 Release
- 会上传 release-dist 下的两个 zip（全量版 / 单bot版）作为 Release 资产
#>
param(
  [Parameter(Mandatory = $true)][string]$Repo,     # 例如 Achenyan/discord-manage
  [Parameter(Mandatory = $true)][string]$Token,    # GitHub PAT
  [string]$Version = '1.0.0',
  [string]$DistDir = ''
)
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
if (-not $DistDir) { $DistDir = Join-Path (Split-Path $repoRoot -Parent) 'release-dist' }

Push-Location $repoRoot
try {
  if (-not (Test-Path '.git')) { git init | Out-Null }
  git add -A
  git -c user.name='ReleaseBot' -c user.email='release@local' commit -m "release: v$Version" 2>$null | Out-Null
  git branch -M main
  git remote remove origin 2>$null | Out-Null
  git remote add origin "https://x-access-token:$Token@github.com/$Repo.git"
  git push -u origin main
  # 推完后从 remote URL 移除 token
  git remote set-url origin "https://github.com/$Repo.git"

  $headers = @{ Authorization = "token $Token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'release-bot' }
  $tag = "v$Version"
  $relBody = @{ tag_name = $tag; name = $tag; body = "Release $tag"; draft = $false; prerelease = $false } | ConvertTo-Json
  $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases" -Method Post -Headers $headers -Body $relBody -ContentType 'application/json'

  foreach ($z in Get-ChildItem $DistDir -Filter *.zip) {
    $name = $z.Name
    $up = "https://uploads.github.com/repos/$Repo/releases/$($rel.id)/assets?name=$name"
    Invoke-RestMethod -Uri $up -Method Post -Headers $headers -ContentType 'application/zip' -InFile $z.FullName | Out-Null
    Write-Host "已上传资产：$name"
  }
  Write-Host "发布完成：https://github.com/$Repo/releases/tag/$tag"
}
finally { Pop-Location }
