param([switch]$Publish, [string]$Notes = '')

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path $PSScriptRoot -Parent
$package = Get-Content (Join-Path $repoRoot 'apps/desktop/package.json') -Raw | ConvertFrom-Json
$version = $package.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a stable desktop version.' }
$repository = 'NguyenNQ-2004/fb-marketing-pro'
$tag = "v$version"
$releaseDir = Join-Path $repoRoot 'apps/desktop/release'
$installerName = "FB-POST-PRO-Desktop-Setup-$version.exe"
$assetNames = @($installerName, "$installerName.blockmap", 'latest.yml')
foreach ($name in $assetNames) {
  if (-not (Test-Path -LiteralPath (Join-Path $releaseDir $name))) { throw "Missing release asset: $name" }
}
$metadata = Get-Content (Join-Path $releaseDir 'latest.yml') -Raw
if ($metadata -notmatch "(?m)^version: $([regex]::Escape($version))\s*$") { throw 'Update metadata has the wrong version.' }
$hasher = [System.Security.Cryptography.SHA512]::Create()
try {
  $sha = [Convert]::ToBase64String($hasher.ComputeHash([IO.File]::ReadAllBytes((Join-Path $releaseDir $installerName))))
} finally {
  $hasher.Dispose()
}
if (-not $metadata.Contains("sha512: $sha")) { throw 'Installer does not match the update metadata checksum.' }

# Keep the credential in memory. Never write it to release artifacts or logs.
$accessToken = $env:GH_TOKEN
if (-not $accessToken) {
  $env:GIT_TERMINAL_PROMPT = '0'
  $env:GCM_INTERACTIVE = 'never'
  $credentialInput = @('protocol=https', 'host=github.com', '') -join "`n"
  $credential = $credentialInput | git credential fill 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'Sign in to GitHub with Git Credential Manager or set GH_TOKEN before publishing.' }
  $passwordLine = $credential | Where-Object { $_.StartsWith('password=') } | Select-Object -First 1
  if ($passwordLine) { $accessToken = $passwordLine.Substring(9) }
  Remove-Variable credential, passwordLine
}
if (-not $accessToken) { throw 'A GitHub credential is required to publish the release.' }
$headers = @{ Authorization = "Bearer $accessToken"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'FB-POST-PRO-release' }
$api = "https://api.github.com/repos/$repository"
$commit = (git -C $repoRoot rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cannot resolve the release commit.' }

$release = $null
try {
  $release = Invoke-RestMethod -Uri "$api/releases/tags/$tag" -Headers $headers
} catch {
  if ([int]$_.Exception.Response.StatusCode -ne 404) { throw }
}
if ($release -and -not $release.draft) { throw "$tag is already published. Use a new version instead of replacing a public release." }
if (-not $release) {
  $body = @{
    tag_name = $tag; target_commitish = $commit; name = "FB POST PRO $tag"
    draft = $true; prerelease = $false
    body = $(if ($Notes) { $Notes } else { "Bản cập nhật desktop v$version. Cải thiện đồng bộ hồ sơ Facebook và cập nhật trong ứng dụng." })
  } | ConvertTo-Json
  $release = Invoke-RestMethod -Method Post -Uri "$api/releases" -Headers $headers -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body))
}
$uploadBase = $release.upload_url -replace '\{.*$', ''
foreach ($name in $assetNames) {
  # A draft can be resumed after an interrupted upload; published assets are never replaced.
  $existing = $release.assets | Where-Object name -eq $name
  if ($existing) { Invoke-RestMethod -Method Delete -Uri $existing.url -Headers $headers | Out-Null }
  $uploadUri = "${uploadBase}?name=$([Uri]::EscapeDataString($name))"
  Invoke-RestMethod -Method Post -Uri $uploadUri -Headers $headers -ContentType 'application/octet-stream' -InFile (Join-Path $releaseDir $name) | Out-Null
  Write-Output "Uploaded $name"
}
$uploaded = Invoke-RestMethod -Uri "$api/releases/$($release.id)" -Headers $headers
foreach ($name in $assetNames) {
  $asset = $uploaded.assets | Where-Object name -eq $name
  if (-not $asset -or $asset.state -ne 'uploaded' -or $asset.size -ne (Get-Item -LiteralPath (Join-Path $releaseDir $name)).Length) { throw "Incomplete asset: $name" }
}
if ($Publish) {
  $release = Invoke-RestMethod -Method Patch -Uri "$api/releases/$($release.id)" -Headers $headers -ContentType 'application/json' -Body '{"draft":false,"prerelease":false,"make_latest":"true"}'
  Write-Output "Published $($release.html_url)"
} else {
  Write-Output "Draft ready: $($release.html_url)"
}
