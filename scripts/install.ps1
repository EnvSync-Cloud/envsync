#!/usr/bin/env pwsh
#Requires -Version 5.1
# EnvSync CLI installer for Windows. Downloads a GoReleaser zip from GitHub
# Releases, verifies SHA-256, and installs envsync.exe.
#
# Optional environment:
#   ENVSYNC_VERSION     Tag or version (v0.27.0-rc.94 or 0.27.0-rc.94)
#   INSTALL_DIR         Default $env:LOCALAPPDATA\envsync\bin
#   GITHUB_TOKEN        Optional; raises GitHub API rate limits
#
# With no ENVSYNC_VERSION, installs the newest published GitHub release,
# including prerelease/rc tags. Drafts are skipped.
$ErrorActionPreference = "Stop"

$Repo = "EnvSync-Cloud/envsync"
$GithubApi = "https://api.github.com/repos/$Repo"
$GithubDownload = "https://github.com/$Repo/releases/download"
$BinaryName = "envsync.exe"
$DefaultInstallDir = Join-Path $env:LOCALAPPDATA "envsync\bin"

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
    # Best-effort on hosts that already default to TLS 1.2+.
}

function Get-InstallDir {
    if ($env:INSTALL_DIR -and $env:INSTALL_DIR.Trim().Length -gt 0) {
        return $env:INSTALL_DIR.Trim()
    }
    return $DefaultInstallDir
}

function Get-ArchSuffix {
    $runtime = $null
    try {
        $runtime = [System.Runtime.InteropServices.RuntimeInformation]::ProcessArchitecture.ToString()
    } catch {
        $runtime = $null
    }

    switch -Regex ($runtime) {
        '^(X64|Amd64)$' { return "x86_64" }
        '^Arm64$' { return "arm64" }
    }

    switch ($env:PROCESSOR_ARCHITECTURE) {
        "AMD64" { return "x86_64" }
        "ARM64" { return "arm64" }
        default {
            throw "Unable to detect architecture (PROCESSOR_ARCHITECTURE=$($env:PROCESSOR_ARCHITECTURE))"
        }
    }
}

function Get-GithubHeaders {
    $headers = @{
        "User-Agent" = "envsync-install"
        "Accept"     = "application/vnd.github+json"
    }
    if ($env:GITHUB_TOKEN -and $env:GITHUB_TOKEN.Trim().Length -gt 0) {
        $headers["Authorization"] = "Bearer $($env:GITHUB_TOKEN.Trim())"
    }
    return $headers
}

function Normalize-Tag {
    param([string]$Value)
    if ($Value.StartsWith("v")) {
        return $Value
    }
    return "v$Value"
}

function Get-VersionFromTag {
    param([string]$Tag)
    if ($Tag.StartsWith("v")) {
        return $Tag.Substring(1)
    }
    return $Tag
}

function Resolve-ReleaseTag {
    if ($env:ENVSYNC_VERSION -and $env:ENVSYNC_VERSION.Trim().Length -gt 0) {
        return (Normalize-Tag $env:ENVSYNC_VERSION.Trim())
    }

    $headers = Get-GithubHeaders
    $bestTag = $null
    $bestPublished = $null
    $page = 1
    while ($page -le 10) {
        # Do not wrap a JSON array in extra @(); that nests Object[] so foreach
        # sees one item and $release.draft becomes a truthy array. A 1-item JSON
        # array is unwrapped to a single object and does need @().
        $raw = Invoke-RestMethod -Headers $headers -Uri "$GithubApi/releases?per_page=100&page=$page"
        if ($null -eq $raw) {
            break
        }
        if ($raw -is [System.Array]) {
            $releases = $raw
        } else {
            $releases = @($raw)
        }

        $foundOnPage = $false
        $count = 0
        foreach ($release in $releases) {
            $count++
            if (-not $release -or -not $release.tag_name -or $release.draft) {
                continue
            }
            $foundOnPage = $true
            $published = $release.published_at
            if (-not $published) {
                $published = $release.created_at
            }
            if ($null -eq $bestPublished -or [datetime]$published -gt [datetime]$bestPublished) {
                $bestTag = [string]$release.tag_name
                $bestPublished = $published
            }
        }

        if ($foundOnPage) {
            break
        }
        if ($count -eq 0) {
            break
        }
        $page++
    }

    if (-not $bestTag) {
        throw "Could not resolve a published release tag from GitHub"
    }
    return $bestTag
}

function Get-ExpectedSha256 {
    param(
        [string]$ChecksumsPath,
        [string]$ArchiveName
    )
    foreach ($line in Get-Content -Path $ChecksumsPath) {
        $parts = $line.Trim() -split '\s+', 2
        if ($parts.Count -eq 2 -and $parts[1] -eq $ArchiveName) {
            return $parts[0].ToLowerInvariant()
        }
    }
    throw "$ArchiveName is not listed in checksums.txt"
}

function Find-ExtractedBinary {
    param([string]$Dir)
    $direct = Join-Path $Dir $BinaryName
    if (Test-Path -LiteralPath $direct) {
        return $direct
    }
    $matches = @(Get-ChildItem -Path $Dir -Recurse -File | Where-Object { $_.Name -eq $BinaryName })
    if ($matches.Count -ge 1) {
        return ($matches | Sort-Object { $_.FullName.Length }, FullName | Select-Object -First 1).FullName
    }
    throw "Archive did not contain $BinaryName"
}

function Main {
    $osArch = Get-ArchSuffix
    $installDir = Get-InstallDir
    $tag = Resolve-ReleaseTag
    $version = Get-VersionFromTag $tag
    $archive = "envsync-cli_${version}_Windows_${osArch}.zip"
    $downloadUrl = "$GithubDownload/$tag/$archive"
    $checksumsUrl = "$GithubDownload/$tag/checksums.txt"

    Write-Host "Installing envsync $tag"
    Write-Host "  Arch:    $osArch"
    Write-Host "  Archive: $archive"
    Write-Host "  URL:     $downloadUrl"

    $workdir = Join-Path ([System.IO.Path]::GetTempPath()) ("envsync-install-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Force -Path $workdir | Out-Null
    try {
        $headers = Get-GithubHeaders
        $checksumsPath = Join-Path $workdir "checksums.txt"
        $archivePath = Join-Path $workdir $archive
        $extractDir = Join-Path $workdir "extract"
        New-Item -ItemType Directory -Force -Path $extractDir | Out-Null

        Invoke-WebRequest -Headers $headers -Uri $checksumsUrl -OutFile $checksumsPath
        Invoke-WebRequest -Headers $headers -Uri $downloadUrl -OutFile $archivePath

        $expected = Get-ExpectedSha256 -ChecksumsPath $checksumsPath -ArchiveName $archive
        $actual = (Get-FileHash -Algorithm SHA256 -Path $archivePath).Hash.ToLowerInvariant()
        if ($expected -ne $actual) {
            throw "SHA-256 mismatch for $archive"
        }

        Expand-Archive -LiteralPath $archivePath -DestinationPath $extractDir -Force
        $src = Find-ExtractedBinary -Dir $extractDir

        New-Item -ItemType Directory -Force -Path $installDir | Out-Null
        $dest = Join-Path $installDir $BinaryName
        Copy-Item -LiteralPath $src -Destination $dest -Force

        $currentPath = [Environment]::GetEnvironmentVariable("PATH", "User")
        if (-not $currentPath) { $currentPath = "" }
        if ($currentPath -notlike "*$installDir*") {
            Write-Host "Adding $installDir to user PATH..."
            if ($currentPath.Length -gt 0) {
                [Environment]::SetEnvironmentVariable("PATH", "$currentPath;$installDir", "User")
            } else {
                [Environment]::SetEnvironmentVariable("PATH", $installDir, "User")
            }
            if ($env:PATH -notlike "*$installDir*") {
                $env:PATH = "$env:PATH;$installDir"
            }
        }

        Write-Host ""
        Write-Host "Installed envsync to $dest"
        try {
            $printed = & $dest --version 2>$null
            if ($printed) {
                Write-Host "Version: $printed"
            }
        } catch {
            # Binary is installed; version probe is best-effort.
        }
        Write-Host "Run 'envsync --help' to get started."
    } finally {
        if (Test-Path -LiteralPath $workdir) {
            Remove-Item -LiteralPath $workdir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Main
