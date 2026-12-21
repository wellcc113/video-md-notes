param(
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$HostName = "com.vmd.notes_host"
$BatPath = Join-Path $PSScriptRoot "vmd_native_host.bat"
$ManifestPath = Join-Path $PSScriptRoot "$HostName.json"
$ExtensionPath = Join-Path (Split-Path -Parent $PSScriptRoot) "extension"

function Test-Python3 {
    param(
        [string]$Command,
        [string[]]$Arguments
    )

    $wherePath = Join-Path $env:SystemRoot "System32\where.exe"
    if (-not (Test-Path -LiteralPath $wherePath -PathType Leaf)) {
        return $false
    }

    try {
        $candidatePaths = @(& $wherePath $Command 2>$null)
    } catch {
        return $false
    }
    foreach ($candidatePath in $candidatePaths) {
        if ($candidatePath -match '(?i)\\Microsoft\\WindowsApps\\') {
            continue
        }

        try {
            & $candidatePath @Arguments -c "import sys; sys.exit(0 if sys.version_info.major == 3 else 1)" *> $null
            if ($LASTEXITCODE -eq 0) {
                return $true
            }
        } catch {
            continue
        }
    }

    return $false
}

function Normalize-DirectoryPath {
    param([string]$Path)

    return [System.IO.Path]::GetFullPath($Path).TrimEnd([char[]]@('\', '/'))
}

function ConvertTo-ExtensionOrigin {
    param([string]$Value)

    $extensionId = ($Value -replace '\s', '').Trim()
    $extensionId = $extensionId -replace '(?i)^chrome-extension://', ''
    $extensionId = $extensionId.TrimEnd('/')
    if ($extensionId -cnotmatch '^[a-p]{32}$') {
        throw "無效的擴充功能 ID：請使用 32 碼小寫 a 到 p 英文字母。"
    }

    return "chrome-extension://$extensionId/"
}

function Get-DetectedExtensionIds {
    param(
        [string]$ProjectExtensionPath,
        [string]$ExpectedName
    )

    $detected = @{}
    $scanErrors = New-Object System.Collections.Generic.List[string]
    $browserRoots = @(
        [pscustomobject]@{
            Name = "Edge"
            Path = Join-Path $env:LOCALAPPDATA "Microsoft\Edge\User Data"
        },
        [pscustomobject]@{
            Name = "Chrome"
            Path = Join-Path $env:LOCALAPPDATA "Google\Chrome\User Data"
        }
    )
    $normalizedProjectPath = Normalize-DirectoryPath $ProjectExtensionPath

    foreach ($browserRoot in $browserRoots) {
        if (-not (Test-Path -LiteralPath $browserRoot.Path -PathType Container)) {
            continue
        }

        try {
            $profileDirectories = Get-ChildItem -LiteralPath $browserRoot.Path -Directory -ErrorAction Stop
        } catch {
            $scanErrors.Add("$($browserRoot.Name) 使用者資料夾無法讀取：$($_.Exception.Message)")
            continue
        }

        foreach ($profileDirectory in $profileDirectories) {
            foreach ($preferencesName in @("Secure Preferences", "Preferences")) {
                $preferencesPath = Join-Path $profileDirectory.FullName $preferencesName
                if (-not (Test-Path -LiteralPath $preferencesPath -PathType Leaf)) {
                    continue
                }

                try {
                    $preferences = [System.IO.File]::ReadAllText($preferencesPath, [System.Text.Encoding]::UTF8) |
                        ConvertFrom-Json -ErrorAction Stop
                } catch {
                    $scanErrors.Add("$preferencesPath 無法讀取或解析：$($_.Exception.Message)")
                    continue
                }

                $settings = $preferences.extensions.settings
                if (-not $settings) {
                    continue
                }

                foreach ($setting in $settings.PSObject.Properties) {
                    $extensionId = [string]$setting.Name
                    if ($extensionId -cnotmatch '^[a-p]{32}$') {
                        continue
                    }

                    $extension = $setting.Value
                    $extensionName = $null
                    if ($extension.manifest) {
                        $extensionName = $extension.manifest.name
                    }

                    $pathMatches = $false
                    if ($extension.path) {
                        try {
                            $pathMatches = (Normalize-DirectoryPath ([string]$extension.path)) -ieq $normalizedProjectPath
                        } catch {
                            $scanErrors.Add("$preferencesPath 中擴充功能 $extensionId 的路徑無法解析。")
                        }
                    }

                    if ($pathMatches -or $extensionName -ceq $ExpectedName) {
                        if (-not $detected.ContainsKey($extensionId)) {
                            $detected[$extensionId] = New-Object System.Collections.Generic.List[string]
                        }

                        $location = "$($browserRoot.Name) / $($profileDirectory.Name)"
                        if (-not $detected[$extensionId].Contains($location)) {
                            $detected[$extensionId].Add($location)
                        }
                    }
                }
            }
        }
    }

    return [pscustomobject]@{
        Extensions = $detected
        Errors = $scanErrors
    }
}

$registryPaths = @(
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName",
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
)

if ($Uninstall) {
    foreach ($registryPath in $registryPaths) {
        if (Test-Path -LiteralPath $registryPath) {
            Remove-Item -LiteralPath $registryPath -Force -ErrorAction Stop
            Write-Host "已移除：$registryPath"
        } else {
            Write-Host "已不存在：$registryPath"
        }
    }

    Write-Host "解除安裝完成。"
    exit 0
}

if (-not (Test-Path -LiteralPath $BatPath -PathType Leaf)) {
    throw "找不到 Native Host 啟動器：$BatPath"
}
if (-not (Test-Path -LiteralPath $ExtensionPath -PathType Container)) {
    throw "找不到擴充功能資料夾：$ExtensionPath"
}

$pythonAvailable = $false
foreach ($candidate in @(
    [pscustomobject]@{ Command = "py"; Arguments = @("-3") },
    [pscustomobject]@{ Command = "python"; Arguments = @() },
    [pscustomobject]@{ Command = "python3"; Arguments = @() }
)) {
    if (Test-Python3 -Command $candidate.Command -Arguments $candidate.Arguments) {
        $pythonAvailable = $true
        break
    }
}
if (-not $pythonAvailable) {
    Write-Host "找不到可用的 Python 3。請先安裝 Python 3，並確認已加入 PATH，再重新執行本安裝程式。" -ForegroundColor Red
    exit 1
}

$expectedName = "Video MD Notes & Speed Controller"
$extensionManifestPath = Join-Path $ExtensionPath "manifest.json"
if (Test-Path -LiteralPath $extensionManifestPath -PathType Leaf) {
    try {
        $expectedName = ([System.IO.File]::ReadAllText($extensionManifestPath, [System.Text.Encoding]::UTF8) |
            ConvertFrom-Json -ErrorAction Stop).name
    } catch {
        throw "無法讀取擴充功能 manifest：$($_.Exception.Message)"
    }
}

$scanResult = Get-DetectedExtensionIds -ProjectExtensionPath $ExtensionPath -ExpectedName $expectedName
$extensionIds = New-Object System.Collections.Generic.List[string]
$detectedIds = @($scanResult.Extensions.Keys | Sort-Object)

if ($detectedIds.Count -eq 1) {
    $extensionIds.Add($detectedIds[0])
    Write-Host "已自動偵測擴充功能 ID：$($detectedIds[0])"
} elseif ($detectedIds.Count -gt 1) {
    Write-Host "偵測到多個擴充功能 ID："
    for ($index = 0; $index -lt $detectedIds.Count; $index++) {
        $id = $detectedIds[$index]
        $locations = $scanResult.Extensions[$id] -join "; "
        Write-Host "$($index + 1). $locations / $id"
    }

    $selection = (Read-Host "輸入編號（可用逗號選多個），或輸入 all 全部加入").Trim()
    if ($selection -ieq "all") {
        foreach ($id in $detectedIds) {
            $extensionIds.Add($id)
        }
    } else {
        foreach ($item in $selection -split '[,\s]+') {
            $number = 0
            if (-not [int]::TryParse($item, [ref]$number) -or $number -lt 1 -or $number -gt $detectedIds.Count) {
                throw "選擇無效。請輸入清單中的編號，或輸入 all。"
            }
            $id = $detectedIds[$number - 1]
            if (-not $extensionIds.Contains($id)) {
                $extensionIds.Add($id)
            }
        }
        if ($extensionIds.Count -eq 0) {
            throw "請至少選擇一個擴充功能 ID。"
        }
    }
} else {
    if ($scanResult.Errors.Count -gt 0) {
        Write-Host "自動掃描設定檔時遇到讀取問題：" -ForegroundColor Yellow
        foreach ($scanError in $scanResult.Errors) {
            Write-Host " - $scanError" -ForegroundColor Yellow
        }
    } else {
        Write-Host "未找到符合本專案的擴充功能。" -ForegroundColor Yellow
    }

    $manualId = Read-Host "請從瀏覽器擴充功能頁面貼上 ID（或 chrome-extension://.../ 網址）"
    $origin = ConvertTo-ExtensionOrigin $manualId
    $extensionIds.Add($origin.Substring("chrome-extension://".Length).TrimEnd('/'))
}

$allowedOrigins = New-Object System.Collections.Generic.List[string]
if (Test-Path -LiteralPath $ManifestPath -PathType Leaf) {
    try {
        $existingManifest = [System.IO.File]::ReadAllText($ManifestPath, [System.Text.Encoding]::UTF8) |
            ConvertFrom-Json -ErrorAction Stop
    } catch {
        throw "既有 Native Messaging 設定檔無法解析，為避免覆蓋資料已停止：$($_.Exception.Message)"
    }

    foreach ($existingOrigin in @($existingManifest.allowed_origins)) {
        if ($existingOrigin -is [string] -and $existingOrigin -cmatch '^chrome-extension://([a-p]{32})/?$') {
            $normalizedOrigin = "chrome-extension://$($Matches[1])/"
            if (-not $allowedOrigins.Contains($normalizedOrigin)) {
                $allowedOrigins.Add($normalizedOrigin)
            }
        }
    }
}

foreach ($id in $extensionIds) {
    $origin = ConvertTo-ExtensionOrigin $id
    if (-not $allowedOrigins.Contains($origin)) {
        $allowedOrigins.Add($origin)
    }
}

$manifest = [ordered]@{
    path = [System.IO.Path]::GetFullPath($BatPath)
    description = "Video MD Notes Local Obsidian Sync Host"
    name = $HostName
    allowed_origins = @($allowedOrigins)
    type = "stdio"
}
$manifestJson = $manifest | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText(
    $ManifestPath,
    $manifestJson,
    [System.Text.UTF8Encoding]::new($false)
)

foreach ($registryPath in $registryPaths) {
    New-Item -Path $registryPath -Force | Out-Null
    Set-Item -Path $registryPath -Value $ManifestPath
    Write-Host "已註冊：$registryPath"
}

Write-Host ""
Write-Host "本機資料夾同步安裝成功。" -ForegroundColor Green
Write-Host "Native Messaging 設定檔：$ManifestPath"
Write-Host "下一步：回到 Edge/Chrome 擴充功能頁面重新載入 Video MD Notes，再開啟筆記面板並點選「連結資料夾」。"
