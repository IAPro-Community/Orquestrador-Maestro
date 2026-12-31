[CmdletBinding()]
param(
  [string]$HomePath = [Environment]::GetFolderPath("UserProfile"),
  [switch]$Force,
  [switch]$SkipSkillSync,
  [switch]$SkipExtraSkills,
  [switch]$SkipCommunitySkills,
  [switch]$InstallToolProfiles,
  [string[]]$Only = @(),
  [switch]$DryRun,
  [switch]$ListTargets,
  [switch]$Uninstall,
  [switch]$NonInteractive,
  [switch]$AllTargets,
  [switch]$VerbosePaths
)

$ErrorActionPreference = "Stop"

# Parity with install.sh: refuse elevated installs that would land in the
# wrong profile. Override explicitly with ORQUESTRADOR_ALLOW_ROOT_INSTALL=1.
try {
  $windowsIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $windowsPrincipal = New-Object Security.Principal.WindowsPrincipal($windowsIdentity)
  if (
    $windowsPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -and
    -not $env:ORQUESTRADOR_ALLOW_ROOT_INSTALL -and
    -not $DryRun -and
    -not $ListTargets
  ) {
    throw "Recuse instalar como Administrador: execute em um PowerShell normal de usuário (ou defina ORQUESTRADOR_ALLOW_ROOT_INSTALL=1 para forçar)."
  }
} catch [System.PlatformNotSupportedException] {
  # Non-Windows PowerShell hosts cannot evaluate Windows principal checks.
}

function Get-HostPowerShell {
  # pwsh-only hosts have no WinPS 5.1 `powershell` binary.
  # Mirrored in scripts/test-install.ps1; keep both in sync.
  $pwsh = Get-Command pwsh -ErrorAction SilentlyContinue
  if ($pwsh) { return "pwsh" }
  return "powershell"
}

$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$SourceOrquestrador = Join-Path $RepoRoot "orquestrador"
$SourceAgents = Join-Path $RepoRoot "home\AGENTS.md"
$SourceCodex = Join-Path $RepoRoot "codex"
$SourceCommunitySkills = Join-Path $RepoRoot "skill-library\community-skills"
$SourceToolProfiles = Join-Path $RepoRoot "tool-profiles"
$CanonicalOrquestradorName = ".orquestrador"
$LegacyOrquestradorName = ".orquestrador-maestro"
$CanonicalOrquestrador = Join-Path $HomePath $CanonicalOrquestradorName
$LegacyOrquestrador = Join-Path $HomePath $LegacyOrquestradorName
$TargetOrquestrador = $CanonicalOrquestrador
$TargetOrquestradorName = Split-Path -Leaf $TargetOrquestrador
$TargetSkillLibrary = Join-Path $TargetOrquestrador "skill-library"
$TargetAgents = Join-Path $HomePath "AGENTS.md"
$BackupRoot = Join-Path $HomePath ".orquestrador-public-backups"
$Stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$BackupDir = Join-Path $BackupRoot "$Stamp-$PID-$([guid]::NewGuid().ToString('N'))"
$script:BackupDirCreated = $false

$SelectedComponents = @(
  $Only |
    ForEach-Object { $_ -split "," } |
    ForEach-Object { $_.Trim().ToLowerInvariant() } |
    Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
) | Select-Object -Unique

$AllowedComponents = @(
  "all",
  "core",
  "orquestrador",
  "global-agents",
  "skills",
  "community-skills",
  "codex",
  "agents",
  "freebuff",
  "claude",
  "opencode",
  "cursor",
  "gemini",
  "windsurf",
  "antigravity",
  "mimo",
  "kimi",
  "grok",
  "tool-profiles",
  "codex-skills",
  "codex-agents",
  "codex-prompts",
  "prompts"
)

foreach ($component in $SelectedComponents) {
  if ($AllowedComponents -notcontains $component) {
    throw "Unknown component for -Only: $component. Supported values: $($AllowedComponents -join ', ')"
  }
}

function Test-SelectedComponent {
  param([string[]]$Names)
  if ($SelectedComponents.Count -eq 0) { return $true }
  if ($SelectedComponents -contains "all") { return $true }
  foreach ($name in $Names) {
    if ($SelectedComponents -contains $name.ToLowerInvariant()) { return $true }
  }
  return $false
}

function Get-FullPath {
  param([string]$Path)
  return [System.IO.Path]::GetFullPath($Path)
}

function Test-PathUnderRoot {
  param([string]$Path, [string]$Root)
  $resolvedPath = (Get-FullPath -Path $Path).TrimEnd(
    [System.IO.Path]::DirectorySeparatorChar,
    [System.IO.Path]::AltDirectorySeparatorChar
  )
  $resolvedRoot = (Get-FullPath -Path $Root).TrimEnd(
    [System.IO.Path]::DirectorySeparatorChar,
    [System.IO.Path]::AltDirectorySeparatorChar
  )
  $rootWithSeparator = $resolvedRoot + [System.IO.Path]::DirectorySeparatorChar
  if (-not ($resolvedPath.Equals($resolvedRoot, [StringComparison]::OrdinalIgnoreCase) -or $resolvedPath.StartsWith($rootWithSeparator, [StringComparison]::OrdinalIgnoreCase))) { return $false }
  # GetFullPath is lexical; inspect every existing ancestor below the home.
  $current = $resolvedPath
  while (-not $current.Equals($resolvedRoot, [StringComparison]::OrdinalIgnoreCase)) {
    $entry = Get-Item -LiteralPath $current -Force -ErrorAction SilentlyContinue
    if ($entry -and (($entry.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)) { return $false }
    $parent = Split-Path -Parent $current
    if (-not $parent -or $parent -eq $current) { return $false }
    $current = $parent
  }
  return $true
}

function Get-RelativePath {
  param([string]$BasePath, [string]$Path)
  $baseFull = Get-FullPath -Path $BasePath
  $pathFull = Get-FullPath -Path $Path

  # Path.GetRelativePath exists on modern .NET (pwsh / .NET Core). Windows
  # PowerShell 5.1 ships an older runtime, so keep the URI fallback for that
  # host. Without the guard, the URI fallback throws on Linux/macOS where a
  # path is not a legal absolute file URI.
  $relativePathMethod = [System.IO.Path].GetMethods() |
    Where-Object { $_.Name -eq "GetRelativePath" } |
    Select-Object -First 1
  if ($null -ne $relativePathMethod) {
    return [System.IO.Path]::GetRelativePath($baseFull, $pathFull)
  }

  if (-not $baseFull.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
    $baseFull += [System.IO.Path]::DirectorySeparatorChar
  }
  $baseUri = [Uri]$baseFull
  $pathUri = [Uri]$pathFull
  return [Uri]::UnescapeDataString($baseUri.MakeRelativeUri($pathUri).ToString()).Replace("/", [System.IO.Path]::DirectorySeparatorChar)
}

function Test-TextFile {
  param([string]$Path)
  $leaf = Split-Path -Leaf $Path
  $extension = [System.IO.Path]::GetExtension($Path).ToLowerInvariant()
  if ([string]::IsNullOrWhiteSpace($extension)) { return $true }
  if ($leaf -eq ".gitignore") { return $true }
  return $extension -in @(
    ".md", ".mdc", ".txt", ".json", ".jsonl", ".toml", ".yaml", ".yml", ".ps1", ".cmd",
    ".sh", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".py", ".rb", ".go",
    ".rs", ".java", ".kt", ".swift", ".c", ".h", ".cpp", ".hpp", ".cs", ".html",
    ".css", ".scss", ".svg", ".xsd", ".xml", ".csv", ".patch", ".template",
    ".rules",
    ".ini", ".cfg", ".conf", ".sql"
  )
}

function Copy-WithPlaceholders {
  param([string]$SourceFile, [string]$DestinationFile)
  $destinationDir = Split-Path -Parent $DestinationFile
  New-Item -ItemType Directory -Force -Path $destinationDir | Out-Null

  $homeForText = $HomePath.Replace("\", "/")
  $userName = Split-Path -Leaf $HomePath

  if (-not (Test-TextFile -Path $SourceFile)) {
    Copy-Item -LiteralPath $SourceFile -Destination $DestinationFile -Force
    return
  }

  try {
    $content = Get-Content -LiteralPath $SourceFile -Raw -Encoding UTF8
    $content = $content.Replace("{{USER_HOME}}/.orquestrador", ($TargetOrquestrador -replace "\\", "/"))
    $content = $content.Replace("{{USER_HOME}}", $homeForText)
    $content = $content.Replace("~/.orquestrador", "~/$TargetOrquestradorName")
    $content = $content.Replace("{{USER_NAME}}", $userName)
    $content = $content.Replace("{{USER_FULL_NAME}}", $userName)
    [System.IO.File]::WriteAllText($DestinationFile, $content, [System.Text.UTF8Encoding]::new($false))
  } catch {
    Copy-Item -LiteralPath $SourceFile -Destination $DestinationFile -Force
  }
}

function Get-TreeFiles {
  param([string]$SourceDir)
  $pending = New-Object System.Collections.Generic.Stack[string]
  $pending.Push((Get-FullPath -Path $SourceDir))

  while ($pending.Count -gt 0) {
    $currentDir = $pending.Pop()

    foreach ($file in Get-ChildItem -LiteralPath $currentDir -File -Force) {
      Write-Output $file
    }

    foreach ($directory in Get-ChildItem -LiteralPath $currentDir -Directory -Force) {
      $relativeDirectory = Get-RelativePath -BasePath $SourceDir -Path $directory.FullName
      $isLocalRuntime = $relativeDirectory.Equals("runtime", [StringComparison]::OrdinalIgnoreCase) -or
        $relativeDirectory.StartsWith("runtime\", [StringComparison]::OrdinalIgnoreCase)
      $isReparsePoint = ($directory.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0
      if ($isLocalRuntime -or $isReparsePoint) {
        continue
      }
      $pending.Push($directory.FullName)
    }
  }
}

function Copy-TreeWithPlaceholders {
  param([string]$SourceDir, [string]$DestinationDir)
  foreach ($file in Get-TreeFiles -SourceDir $SourceDir) {
    $relative = Get-RelativePath -BasePath $SourceDir -Path $file.FullName
    $dest = Join-Path $DestinationDir $relative
    Copy-WithPlaceholders -SourceFile $file.FullName -DestinationFile $dest
  }
}

function Copy-TreePreservingJson {
  # Maestro-managed profile: mirror the tree, but merge a settings file that
  # already exists so user-owned root keys survive a reinstall.
  param([string]$SourceDir, [string]$DestinationDir, [string]$BackupDirLabel = "")
  $backupRootDir = if ($BackupDirLabel) { Join-Path $BackupDir $BackupDirLabel } else { "" }
  foreach ($file in Get-TreeFiles -SourceDir $SourceDir) {
    $relative = Get-RelativePath -BasePath $SourceDir -Path $file.FullName
    $dest = Join-Path $DestinationDir $relative
    if ($file.Extension -in @(".json", ".toml") -and (Test-Path -LiteralPath $dest -PathType Leaf)) {
      $relDir = Split-Path -Parent $relative
      $fileBackupDir = if ($backupRootDir -and $relDir -and $relDir -ne ".") { Join-Path $backupRootDir $relDir } else { $backupRootDir }
      $staged = Join-Path ([System.IO.Path]::GetTempPath()) ("maestro-profile-" + [guid]::NewGuid().ToString("N") + ".json")
      Copy-WithPlaceholders -SourceFile $file.FullName -DestinationFile $staged
      & node (Join-Path $RepoRoot "scripts/install-profile-file.js") install $staged $dest $fileBackupDir
      $code = $LASTEXITCODE
      Remove-Item -LiteralPath $staged -Force -ErrorAction SilentlyContinue
      if ($code -ne 0) { throw "Failed to merge managed profile file: $dest" }
      continue
    }
    Copy-WithPlaceholders -SourceFile $file.FullName -DestinationFile $dest
  }
}

function Remove-QuarantineLinks {
  # A quarantined skill that was itself a link would otherwise abort every later
  # run. Only the link is removed (never followed); its target is recorded.
  param([string]$CoreRoot)
  $quarantine = Join-Path (Join-Path $CoreRoot "skill-library") "disabled-native"
  if (-not (Test-Path -LiteralPath $quarantine -PathType Container)) { return }
  foreach ($path in @($CoreRoot, (Join-Path $CoreRoot "skill-library"), $quarantine)) {
    if (((Get-Item -LiteralPath $path -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { return }
  }
  $pending = New-Object System.Collections.Generic.Stack[string]
  $pending.Push($quarantine)
  while ($pending.Count -gt 0) {
    foreach ($child in @(Get-ChildItem -LiteralPath $pending.Pop() -Force)) {
      # Other reparse points (a OneDrive placeholder, for example) are the user's files, not links.
      if ($child.LinkType -in @("Junction", "SymbolicLink")) {
        Add-Content -LiteralPath (Join-Path $quarantine "removed-links.txt") -Value "$($child.FullName) -> $($child.Target)" -Encoding UTF8
        $child.Delete()
      } elseif ($child.PSIsContainer -and ($child.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -eq 0) {
        $pending.Push($child.FullName)
      }
    }
  }
}

function Backup-Path {
  param([string]$Path, [string]$Label)
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $item = Get-Item -LiteralPath $Path -Force
  $pending = New-Object System.Collections.Generic.Stack[string]
  if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw "Refusing to replace a reparse point without a verified backup: $Path"
  }
  if ($item.PSIsContainer) { $pending.Push($item.FullName) }
  while ($pending.Count -gt 0) {
    $current = $pending.Pop()
    foreach ($child in Get-ChildItem -LiteralPath $current -Force) {
      if (($child.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "Refusing to replace a directory containing a reparse point: $($child.FullName)"
      }
      if ($child.PSIsContainer) { $pending.Push($child.FullName) }
    }
  }
  Ensure-BackupDirectory
  $dest = Join-Path $BackupDir $Label
  Copy-Item -LiteralPath $Path -Destination $dest -Recurse -Force
}

function Ensure-BackupDirectory {
  if ($script:BackupDirCreated) { return }
  New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null
  New-Item -ItemType Directory -Path $BackupDir -ErrorAction Stop | Out-Null
  $script:BackupDirCreated = $true
}

function Restore-MissingFilesFromTree {
  param([string]$SourceDir, [string]$DestinationDir)
  if (-not (Test-Path -LiteralPath $SourceDir -PathType Container)) { return }
  foreach ($sourceFile in Get-ChildItem -LiteralPath $SourceDir -File -Recurse -Force) {
    if (($sourceFile.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) { continue }
    $relative = Get-RelativePath -BasePath $SourceDir -Path $sourceFile.FullName
    $destinationFile = Join-Path $DestinationDir $relative
    if (-not (Test-Path -LiteralPath $destinationFile)) {
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destinationFile) | Out-Null
      Copy-Item -LiteralPath $sourceFile.FullName -Destination $destinationFile -Force
    }
  }
}

function Restore-MergedConfigFromBackup {
  param([string[]]$SourceFiles, [string]$DestinationFile)
  & node (Join-Path $RepoRoot "scripts/update-migrations.js") merge $DestinationFile @SourceFiles
  if ($LASTEXITCODE -ne 0) { throw "Versioned config migration failed; the existing installation was left intact." }
}

function Backup-MappedDirectory {
  param([string]$SourceDir, [string]$DestinationDir, [string]$Label)
  if (-not (Test-Path -LiteralPath $DestinationDir)) { return }
  Ensure-BackupDirectory
  $backupTarget = Join-Path $BackupDir $Label
  foreach ($sourceFile in Get-TreeFiles -SourceDir $SourceDir) {
    $relative = Get-RelativePath -BasePath $SourceDir -Path $sourceFile.FullName
    $existingFile = Join-Path $DestinationDir $relative
    if (Test-Path -LiteralPath $existingFile) {
      $backupFile = Join-Path $backupTarget $relative
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupFile) | Out-Null
      Copy-Item -LiteralPath $existingFile -Destination $backupFile -Force
    }
  }
}

function Backup-MappedFile {
  param([string]$DestinationFile, [string]$Label)
  if (-not (Test-Path -LiteralPath $DestinationFile)) { return }
  Ensure-BackupDirectory
  Copy-Item -LiteralPath $DestinationFile -Destination (Join-Path $BackupDir $Label) -Force
}

function Add-InstallTarget {
  param(
    [System.Collections.Generic.List[object]]$Targets,
    [string]$Source,
    [string]$Destination,
    [string]$Label,
    [string]$Component = "",
    [string]$ManagedTool = ""
  )
  if (Test-Path -LiteralPath $Source) {
    $Targets.Add([pscustomobject]@{
      Source = $Source
      Destination = $Destination
      Label = $Label
      Component = $Component
      ManagedTool = $ManagedTool
      Kind = "directory"
    })
  }
}

function Add-InstallFileTarget {
  param(
    [System.Collections.Generic.List[object]]$Targets,
    [string]$Source,
    [string]$Destination,
    [string]$Label,
    [string]$Component = ""
  )
  if (Test-Path -LiteralPath $Source) {
    $Targets.Add([pscustomobject]@{
      Source = $Source
      Destination = $Destination
      Label = $Label
      Component = $Component
      Kind = "file"
    })
  }
}

function Write-InstallPlan {
  param(
    [object[]]$CoreTargets,
    [object[]]$DirectoryTargets,
    [object[]]$FileTargets,
    [string]$Mode
  )
  $rows = New-Object System.Collections.Generic.List[object]
  foreach ($target in @($CoreTargets + $DirectoryTargets + $FileTargets)) {
    $exists = Test-Path -LiteralPath $target.Destination
    if ($VerbosePaths) {
      $rows.Add([pscustomobject]@{
        Mode = $Mode
        Target = $target.Label
        Component = $target.Component
        Kind = $target.Kind
        Exists = $exists
        Source = $target.Source
        Destination = $target.Destination
      })
    } else {
      $rows.Add([pscustomobject]@{
        Mode = $Mode
        Target = $target.Label
        Component = $target.Component
        Kind = $target.Kind
        Exists = $exists
      })
    }
  }
  $rows | Format-Table -AutoSize
}

function Remove-EmptyParentsUnderRoot {
  param([string]$Path, [string]$Root)
  $rootFull = (Get-FullPath -Path $Root).TrimEnd(
    [System.IO.Path]::DirectorySeparatorChar,
    [System.IO.Path]::AltDirectorySeparatorChar
  )
  $current = Get-FullPath -Path $Path
  while ((Test-Path -LiteralPath $current) -and
    (Test-PathUnderRoot -Path $current -Root $rootFull) -and
    (-not $current.TrimEnd(
      [System.IO.Path]::DirectorySeparatorChar,
      [System.IO.Path]::AltDirectorySeparatorChar
    ).Equals($rootFull, [StringComparison]::OrdinalIgnoreCase))) {
    if (@(Get-ChildItem -LiteralPath $current -Force -ErrorAction SilentlyContinue).Count -gt 0) {
      break
    }
    Remove-Item -LiteralPath $current -Force
    $current = Split-Path -Parent $current
  }
}

function Test-InstalledTemplate {
  param([string]$SourceFile, [string]$InstalledFile)
  $item = Get-Item -LiteralPath $InstalledFile -Force
  if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { return $false }
  $rendered = [System.IO.Path]::GetTempFileName()
  try {
    Copy-WithPlaceholders -SourceFile $SourceFile -DestinationFile $rendered
    # Not Get-FileHash: Windows PowerShell started from PowerShell 7 does not find it.
    return [Convert]::ToBase64String([IO.File]::ReadAllBytes($rendered)) -ceq [Convert]::ToBase64String([IO.File]::ReadAllBytes($item.FullName))
  } finally {
    Remove-Item -LiteralPath $rendered -Force
  }
}

function Uninstall-MappedDirectory {
  param([string]$SourceDir, [string]$DestinationDir, [string]$ManagedTool)
  if (-not (Test-Path -LiteralPath $DestinationDir)) { return }
  if (-not (Test-PathUnderRoot -Path $DestinationDir -Root $HomePath)) {
    throw "Refusing to uninstall target outside home: $DestinationDir"
  }
  # The library inside the core belongs to Maestro; everywhere else the user may have edited or written the file.
  $checkContent = -not (Test-PathUnderRoot -Path $DestinationDir -Root $TargetSkillLibrary)
  foreach ($sourceFile in Get-TreeFiles -SourceDir $SourceDir) {
    $relative = Get-RelativePath -BasePath $SourceDir -Path $sourceFile.FullName
    $dest = Join-Path $DestinationDir $relative
    if (Test-Path -LiteralPath $dest) {
      if ($checkContent -and -not (Test-InstalledTemplate -SourceFile $sourceFile.FullName -InstalledFile $dest)) {
        Write-Host "Preserved customized file: ~/$((Get-RelativePath -BasePath $HomePath -Path $dest) -replace '\\', '/')"
        continue
      }
      Remove-Item -LiteralPath $dest -Force
      Remove-EmptyParentsUnderRoot -Path (Split-Path -Parent $dest) -Root $DestinationDir
    }
  }
  $marker = Join-Path $DestinationDir ".maestro-managed"
  if ($ManagedTool -and (Test-Path -LiteralPath $marker -PathType Leaf) -and
      -not ((Get-Item -LiteralPath $marker -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -and
      [IO.File]::ReadAllText($marker) -ceq "managed by orquestrador-maestro`ntool: $ManagedTool`n") {
    Remove-Item -LiteralPath $marker -Force
  }
  Remove-EmptyParentsUnderRoot -Path $DestinationDir -Root $HomePath
}

function Get-ManagedMirrorNames {
  param([string]$SourceRoot)
  try {
    $names = @{}
    $manifestPath = Join-Path $SourceRoot "SKILLS_MANIFEST.json"
    if (Test-Path -LiteralPath $manifestPath) {
      $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($prop in $manifest.skills.PSObject.Properties) {
        if ($prop.Value.mirrorEverywhere -eq $true) { $names[$prop.Name] = $true }
      }
    }
    $policyPath = Join-Path $SourceRoot "SKILL_INSTALL_POLICY.json"
    if (Test-Path -LiteralPath $policyPath) {
      $policy = Get-Content -LiteralPath $policyPath -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($prop in $policy.nativeRoots.PSObject.Properties) {
        foreach ($dir in @($prop.Value.allowDirectories)) { $names[$dir] = $true }
      }
    }
    $names["orquestrador-maestro"] = $true
    if ($names.Count -gt 0) { return @($names.Keys | Sort-Object) }
  } catch { }
  return @(
    ".system", "ask-claude", "ask-gemini", "autopilot", "cancel", "code-review",
    "deep-interview", "doctor", "orquestrador-maestro", "plan", "ralplan", "ralph",
    "security-review", "skill-adr", "skill-ai-orchestration", "skill-frontend-excellence",
    "skill-multiagent-orchestration", "skill-preflight", "skill-quality-gate",
    "skill-release-engineering", "skill-repo-health", "skill-research-and-synthesis",
    "skill-saas-factory", "skill-saas-security-scan", "skill-systematic-debugging",
    "skill-verification-before-completion", "skill-webapp-testing", "team",
    "ultrawork", "web-clone", "worker"
  )
}

function Get-SyncMirrorSpecs {
  return @(
    @{ Program = "codex"; Relative = ".codex\skills"; LabelPrefix = ".codex__skills" },
    @{ Program = "opencode"; Relative = ".opencode\skills"; LabelPrefix = ".opencode__skills" },
    @{ Program = "agents"; Relative = ".agents\skills"; LabelPrefix = ".agents__skills" },
    @{ Program = "claude"; Relative = ".claude\skills"; LabelPrefix = ".claude__skills" },
    @{ Program = "cursor"; Relative = ".cursor\skills"; LabelPrefix = ".cursor__skills" },
    @{ Program = "gemini"; Relative = ".gemini\skills"; LabelPrefix = ".gemini__skills" },
    @{ Program = "windsurf"; Relative = ".windsurf\skills"; LabelPrefix = ".windsurf__skills" },
    @{ Program = "antigravity"; Relative = ".antigravity-skills\skills"; LabelPrefix = ".antigravity-skills__skills" }
  )
}

function Test-SyncMirrorSelected {
  param([string]$Program)
  if ($SelectedComponents.Count -eq 0) { return $true }
  if ($SelectedComponents -contains "all") { return $true }
  $normalized = $Program.ToLowerInvariant()
  if ($SelectedComponents -contains $normalized) { return $true }
  if ($normalized -eq "agents" -and $SelectedComponents -contains "freebuff") { return $true }
  return $false
}

# Of the managed skills found in a mirror, the ones uninstall must leave alone: customized by the user or not installed by
# Maestro. Without an answer, all of them.
# Identical content alone does not prove that Maestro installed a file: without the core, only indexed skills are removed.
# An empty folder with this name is not an installation.
$env:MAESTRO_CORE_PRESENT = "0"
foreach ($core in @($TargetOrquestrador, $LegacyOrquestrador)) {
  foreach ($coreFile in @("rules.md", "SKILLS_INDEX.md", "SKILLS_MANIFEST.json")) {
    if (Test-Path -LiteralPath (Join-Path $core $coreFile) -PathType Leaf) { $env:MAESTRO_CORE_PRESENT = "1" }
  }
}

function Get-KeptMirrorNames {
  param([string]$MirrorRoot, [string[]]$Present, [string]$Relative)
  if ($Present.Count -eq 0) { return @() }
  $kept = @(& node (Join-Path $RepoRoot "scripts/install-profile-state.js") keep-mirrors $MirrorRoot $RepoRoot @Present)
  if ($LASTEXITCODE -ne 0) {
    Write-Warning "Could not check the skills in ~/$Relative; they were preserved."
    return $Present
  }
  return $kept
}

function Uninstall-SyncedMirrorDirectory {
  param([string]$DestinationDir, [string]$Label)
  if (-not (Test-Path -LiteralPath $DestinationDir)) { return }
  if (-not (Test-PathUnderRoot -Path $DestinationDir -Root $HomePath)) {
    throw "Refusing to uninstall synced mirror outside home: $DestinationDir"
  }
  Backup-Path -Path $DestinationDir -Label $Label
  Remove-Item -LiteralPath $DestinationDir -Recurse -Force
}

if (-not (Test-Path -LiteralPath $SourceOrquestrador)) {
  throw "Missing generated snapshot: $SourceOrquestrador. Run scripts\sync-from-local.ps1 first."
}
if (-not (Test-Path -LiteralPath $SourceAgents)) {
  throw "Missing home AGENTS template: $SourceAgents. Run scripts\sync-from-local.ps1 first."
}

if (((Test-Path -LiteralPath $TargetOrquestrador) -or (Test-Path -LiteralPath $LegacyOrquestrador)) -and -not $Force -and -not $DryRun -and -not $ListTargets -and -not $Uninstall) {
  throw "An Orquestrador core directory already exists. Re-run with -Force to back it up and consolidate the installation at $TargetOrquestrador."
}
if ((Test-Path -LiteralPath $TargetAgents) -and -not $Force -and -not $DryRun -and -not $ListTargets -and -not $Uninstall) {
  throw "Target already exists: $TargetAgents. Re-run with -Force to overwrite after backup."
}

$includeCore = if ($Uninstall) { Test-SelectedComponent -Names @("core", "orquestrador", "global-agents") } else { $true }
$coreTargets = @()
if ($includeCore) {
  $coreTargets = @(
    [pscustomobject]@{
      Source = $SourceOrquestrador
      Destination = $TargetOrquestrador
      Label = $TargetOrquestradorName
      Component = "core"
      Kind = "directory"
    },
    [pscustomobject]@{
      Source = $SourceAgents
      Destination = $TargetAgents
      Label = "AGENTS.md"
      Component = "core"
      Kind = "file"
    },
    [pscustomobject]@{
      Source = $LegacyOrquestrador
      Destination = $LegacyOrquestrador
      Label = "$LegacyOrquestradorName (legacy migration)"
      Component = "core"
      Kind = "directory"
    }
  )
}

$extraTargets = New-Object System.Collections.Generic.List[object]
$extraFileTargets = New-Object System.Collections.Generic.List[object]
if (-not $SkipExtraSkills) {
  if (-not $SkipCommunitySkills) {
    if (Test-SelectedComponent -Names @("skills", "community-skills", "codex", "agents", "freebuff", "claude", "opencode", "cursor", "gemini", "windsurf", "antigravity", "mimo", "kimi", "grok")) {
      Add-InstallTarget `
        -Targets $extraTargets `
        -Source $SourceCommunitySkills `
        -Destination (Join-Path $TargetSkillLibrary "community-skills") `
        -Label ".orquestrador__skill-library__community-skills" `
        -Component "community-skills"
    }
  }
  if (Test-SelectedComponent -Names @("codex", "codex-skills", "skills")) {
    Add-InstallTarget `
      -Targets $extraTargets `
      -Source (Join-Path $SourceCodex "skills") `
      -Destination (Join-Path $TargetSkillLibrary "codex-skills") `
      -Label ".orquestrador__skill-library__codex-skills" `
      -Component "codex"
  }
  if (Test-SelectedComponent -Names @("codex", "codex-agents", "agents")) {
    Add-InstallTarget -Targets $extraTargets -Source (Join-Path $SourceCodex "agents") -Destination (Join-Path $HomePath ".codex\agents") -Label ".codex__agents" -Component "codex"
  }
  if (Test-SelectedComponent -Names @("codex", "codex-prompts", "prompts")) {
    Add-InstallTarget -Targets $extraTargets -Source (Join-Path $SourceCodex "prompts") -Destination (Join-Path $HomePath ".codex\prompts") -Label ".codex__prompts" -Component "codex"
  }
}

$installedProfiles = New-Object System.Collections.Generic.List[string]
$skippedProfiles = New-Object System.Collections.Generic.List[string]
if ($InstallToolProfiles) {
  $previousInstallProfiles = @{}
  $previousProfilesPath = Join-Path $TargetOrquestrador "INSTALL_PROFILES.json"
  if (Test-Path -LiteralPath $previousProfilesPath -PathType Leaf) {
    try {
      $previousProfilesState = Get-Content -LiteralPath $previousProfilesPath -Raw -Encoding UTF8 | ConvertFrom-Json
      foreach ($profileId in @($previousProfilesState.profiles)) {
        if ($profileId) { $previousInstallProfiles[[string]$profileId] = $true }
      }
    } catch { }
  }
  function Test-ToolPresent {
    param([Alias("Command")][string]$ToolCommand, [string]$ConfigDir)
    if ($ToolCommand -and (Get-Command $ToolCommand -ErrorAction SilentlyContinue)) { return $true }
    if ($ConfigDir) {
      $full = Join-Path $HomePath $ConfigDir
      if ((Test-Path -LiteralPath $full) -and -not (Test-Path -LiteralPath (Join-Path $full ".maestro-managed"))) { return $true }
    }
    return $false
  }
  function Test-ToolShouldInstall {
    param([string]$ProfileId, [string]$ToolCommand, [string]$ConfigDir)
    if ($AllTargets) { return $true }
    if ($ProfileId -and $previousInstallProfiles.ContainsKey($ProfileId)) { return $true }
    if ($NonInteractive) { return (Test-ToolPresent -ToolCommand $ToolCommand -ConfigDir $ConfigDir) }
    return $true
  }
  $toolProfileTargets = @(
    @{ Source = "codex"; Destination = ".codex"; Label = ".codex__profile"; Component = "codex"; ToolCommand = "codex"; ToolConfigDir = ".codex" },
    @{ Source = "opencode"; Destination = ".opencode"; Label = ".opencode"; Component = "opencode"; ToolCommand = "opencode"; ToolConfigDir = ".opencode" },
    @{ Source = "opencode-global"; Destination = ".config\opencode"; Label = ".config__opencode"; Component = "opencode"; ToolCommand = "opencode"; ToolConfigDir = ".config/opencode" },
    @{ Source = "claude"; Destination = ".claude"; Label = ".claude"; Component = "claude"; ToolCommand = "claude"; ToolConfigDir = ".claude" },
    @{ Source = "cursor"; Destination = ".cursor"; Label = ".cursor"; Component = "cursor"; ToolCommand = "cursor"; ToolConfigDir = ".cursor" },
    @{ Source = "gemini"; Destination = ".gemini"; Label = ".gemini"; Component = "gemini"; ToolCommand = "gemini"; ToolConfigDir = ".gemini" },
    @{ Source = "windsurf"; Destination = ".windsurf"; Label = ".windsurf"; Component = "windsurf"; ToolCommand = "windsurf"; ToolConfigDir = ".windsurf" },
    @{ Source = "windsurf-global"; Destination = ".codeium\windsurf\memories"; Label = ".codeium__windsurf__memories"; Component = "windsurf"; ToolCommand = "windsurf"; ToolConfigDir = ".codeium/windsurf/memories" },
    @{ Source = "antigravity"; Destination = ".antigravity"; Label = ".antigravity"; Component = "antigravity"; ToolCommand = "antigravity"; ToolConfigDir = ".antigravity" },
    @{ Source = "ai-standards"; Destination = ".ai-standards"; Label = ".ai-standards"; Component = "antigravity"; ToolCommand = "antigravity"; ToolConfigDir = ".ai-standards" },
    @{ Source = "mimo"; Destination = ".mimo"; Label = ".mimo"; Component = "mimo"; ToolCommand = "mimo"; ToolConfigDir = ".mimo" },
    @{ Source = "kimi"; Destination = ".kimi-code"; Label = ".kimi-code"; Component = "kimi"; ToolCommand = "kimi"; ToolConfigDir = ".kimi-code" },
    @{ Source = "grok"; Destination = ".grok"; Label = ".grok"; Component = "grok"; ToolCommand = "grok"; ToolConfigDir = ".grok" }
  )
  foreach ($target in $toolProfileTargets) {
    if (-not (Test-SelectedComponent -Names @("tool-profiles", $target.Component))) { continue }
    # -AllTargets installs everything; previously installed profiles stay
    # active so reinstalls merge; -NonInteractive installs only detected tools.
    if (-not (Test-ToolShouldInstall -ProfileId $target.Source -ToolCommand $target.ToolCommand -ConfigDir $target.ToolConfigDir)) {
      $skippedProfiles.Add($target.Source)
      continue
    }
    if (-not (Test-Path -LiteralPath (Join-Path $SourceToolProfiles $target.Source) -PathType Container)) {
      throw "Missing tool profile source: $($target.Source)"
    }
    Add-InstallTarget `
      -Targets $extraTargets `
      -Source (Join-Path $SourceToolProfiles $target.Source) `
      -Destination (Join-Path $HomePath $target.Destination) `
      -Label $target.Label `
      -Component $target.Component `
      -ManagedTool $target.Component
    $installedProfiles.Add($target.Source)
  }

  if (Test-SelectedComponent -Names @("tool-profiles", "antigravity")) {
    $antigravityDetected = Test-ToolShouldInstall -ProfileId "antigravity-home" -ToolCommand "antigravity" -ConfigDir ".antigravity"
    if ($antigravityDetected) {
      if (-not (Test-Path -LiteralPath (Join-Path $SourceToolProfiles "antigravity-home\antigravity-rules.json") -PathType Leaf)) {
        throw "Missing tool profile source: antigravity-home"
      }
      Add-InstallFileTarget `
        -Targets $extraFileTargets `
        -Source (Join-Path $SourceToolProfiles "antigravity-home\antigravity-rules.json") `
        -Destination (Join-Path $HomePath "antigravity-rules.json") `
        -Label "antigravity-rules.json" `
        -Component "antigravity"
      $installedProfiles.Add("antigravity-home")
    } else {
      $skippedProfiles.Add("antigravity-home")
    }
  }
}

if ($ListTargets -or $DryRun) {
  $mode = if ($Uninstall) { "uninstall-plan" } elseif ($DryRun) { "dry-run" } else { "list" }
  Write-InstallPlan -CoreTargets $coreTargets -DirectoryTargets $extraTargets.ToArray() -FileTargets $extraFileTargets.ToArray() -Mode $mode
  if ($DryRun -and -not $Uninstall) {
    Write-Output "Planned post-copy steps (not executed in dry-run):"
    Write-Output "- Would record installed tool profiles: $TargetOrquestradorName\INSTALL_PROFILES.json"
    $logsDisplay = if ($VerbosePaths) { Join-Path $TargetOrquestrador "logs" } else { "$TargetOrquestradorName\logs" }
    Write-Output "- Would create logs directory: $logsDisplay"
    if ($SkipSkillSync) {
      Write-Output "- Would skip skill sync (-SkipSkillSync specified)."
    } else {
      $syncDetail = "sync-skills.ps1 -Apply -HomePath <home>"
      if ($SelectedComponents.Count -gt 0) { $syncDetail += " -Only $($SelectedComponents -join ',')" }
      Write-Output "- Would run skill sync: $syncDetail"
    }
    $dryRunDiscoveryScript = Join-Path $RepoRoot "scripts\discover-skills.js"
    if (Test-Path -LiteralPath $dryRunDiscoveryScript) {
      Write-Output "- Would run skill discovery: node scripts\discover-skills.js -> $TargetOrquestradorName\SKILLS_DISCOVERY.json"
    }
  }
  if ($DryRun -and $Uninstall) {
    $dryRunManagedNames = Get-ManagedMirrorNames -SourceRoot $SourceOrquestrador
    foreach ($spec in Get-SyncMirrorSpecs) {
      if (-not (Test-SyncMirrorSelected -Program $spec.Program)) { continue }
      $dryRunMirrorRoot = Join-Path $HomePath $spec.Relative
      $dryRunPresent = @($dryRunManagedNames | Where-Object { Test-Path -LiteralPath (Join-Path $dryRunMirrorRoot $_) })
      $dryRunKept = @(Get-KeptMirrorNames -MirrorRoot $dryRunMirrorRoot -Present $dryRunPresent -Relative $spec.Relative)
      foreach ($managedName in $dryRunPresent) {
        $dryRunCandidate = Join-Path $dryRunMirrorRoot $managedName
        $dryRunDisplay = if ($VerbosePaths) { $dryRunCandidate } else { "$($spec.LabelPrefix)__$managedName" }
        if ($dryRunKept -ccontains $managedName) { Write-Output "- Would keep skill not managed by Maestro or customized: $dryRunDisplay" }
        else { Write-Output "- Would remove synced mirror: $dryRunDisplay" }
      }
    }
  }
  if ($DryRun -or $ListTargets) {
    return
  }
}

if ($Uninstall) {
  if ($includeCore) {
    Remove-QuarantineLinks -CoreRoot $TargetOrquestrador
    Remove-QuarantineLinks -CoreRoot $LegacyOrquestrador
    Backup-Path -Path $TargetOrquestrador -Label $TargetOrquestradorName
    Backup-Path -Path $LegacyOrquestrador -Label $LegacyOrquestradorName
    Backup-Path -Path $TargetAgents -Label "AGENTS.md"
  }
  foreach ($target in $extraTargets) {
    Backup-MappedDirectory -SourceDir $target.Source -DestinationDir $target.Destination -Label $target.Label
  }
  foreach ($target in $extraFileTargets) {
    Backup-MappedFile -DestinationFile $target.Destination -Label $target.Label
  }

  if ($includeCore -and (Test-Path -LiteralPath $TargetOrquestrador)) {
    if (-not (Test-PathUnderRoot -Path $TargetOrquestrador -Root $HomePath)) {
      throw "Refusing to remove target outside home: $TargetOrquestrador"
    }
    Remove-Item -LiteralPath $TargetOrquestrador -Recurse -Force
  }
  if ($includeCore -and (Test-Path -LiteralPath $LegacyOrquestrador)) {
    if (-not (Test-PathUnderRoot -Path $LegacyOrquestrador -Root $HomePath)) {
      throw "Refusing to remove legacy target outside home: $LegacyOrquestrador"
    }
    Remove-Item -LiteralPath $LegacyOrquestrador -Recurse -Force
  }
  if ($includeCore -and (Test-Path -LiteralPath $TargetAgents)) {
    if (-not (Test-PathUnderRoot -Path $TargetAgents -Root $HomePath)) {
      throw "Refusing to remove target outside home: $TargetAgents"
    }
    if ($env:MAESTRO_CORE_PRESENT -eq "1" -and (Test-InstalledTemplate -SourceFile $SourceAgents -InstalledFile $TargetAgents)) {
      Remove-Item -LiteralPath $TargetAgents -Force
    } else {
      Write-Host "Preserved AGENTS.md: it differs from the installed file or Maestro is not installed here."
    }
  }
  foreach ($target in $extraTargets) {
    Uninstall-MappedDirectory -SourceDir $target.Source -DestinationDir $target.Destination -ManagedTool $target.ManagedTool
  }
  foreach ($target in $extraFileTargets) {
    if (Test-Path -LiteralPath $target.Destination) {
      if (-not (Test-PathUnderRoot -Path $target.Destination -Root $HomePath)) {
        throw "Refusing to remove target outside home: $($target.Destination)"
      }
      if (Test-InstalledTemplate -SourceFile $target.Source -InstalledFile $target.Destination) {
        Remove-Item -LiteralPath $target.Destination -Force
      } else {
        Write-Host "Preserved customized tool configuration."
      }
    }
  }
  $managedMirrorNames = Get-ManagedMirrorNames -SourceRoot $SourceOrquestrador
  foreach ($spec in Get-SyncMirrorSpecs) {
    if (-not (Test-SyncMirrorSelected -Program $spec.Program)) { continue }
    $mirrorRoot = Join-Path $HomePath $spec.Relative
    if (-not (Test-Path -LiteralPath $mirrorRoot)) { continue }
    $present = @($managedMirrorNames | Where-Object { Test-Path -LiteralPath (Join-Path $mirrorRoot $_) })
    $kept = @(Get-KeptMirrorNames -MirrorRoot $mirrorRoot -Present $present -Relative $spec.Relative)
    foreach ($managedName in $present) {
      $candidate = Join-Path $mirrorRoot $managedName
      if ($kept -ccontains $managedName) {
        Write-Host "Preserved skill not managed by Maestro or customized: ~/$($spec.Relative)/$managedName"
      } else {
        Uninstall-SyncedMirrorDirectory -DestinationDir $candidate -Label "$($spec.LabelPrefix)__$managedName"
      }
    }
    if ($script:BackupDirCreated -and (Test-Path -LiteralPath (Join-Path $mirrorRoot ".orquestrador-managed-skills.json") -PathType Leaf)) {
      & node (Join-Path $RepoRoot "scripts/install-profile-state.js") retire-mirror $mirrorRoot $BackupDir $spec.LabelPrefix
      if ($LASTEXITCODE -ne 0) { throw "Failed to archive managed skills metadata." }
    }
    Remove-EmptyParentsUnderRoot -Path $mirrorRoot -Root $HomePath
  }

  [pscustomobject]@{
    HomePath = if ($VerbosePaths) { $HomePath } else { "[redacted]" }
    UninstalledCore = $includeCore
    Backup = if ($script:BackupDirCreated -and (Test-Path -LiteralPath $BackupDir)) { if ($VerbosePaths) { $BackupDir } else { "[created]" } } else { $null }
    ExtraTargets = $extraTargets.Count
    FileTargets = $extraFileTargets.Count
  } | Format-List
  return
}

Remove-QuarantineLinks -CoreRoot $TargetOrquestrador
Remove-QuarantineLinks -CoreRoot $LegacyOrquestrador
Backup-Path -Path $TargetOrquestrador -Label $TargetOrquestradorName
Backup-Path -Path $LegacyOrquestrador -Label $LegacyOrquestradorName
Backup-Path -Path $TargetAgents -Label "AGENTS.md"
$backedUpExtraTargets = @{}
foreach ($target in $extraTargets) {
  $key = [System.IO.Path]::GetFullPath($target.Destination).ToLowerInvariant()
  if (-not $backedUpExtraTargets.ContainsKey($key)) {
    Backup-MappedDirectory -SourceDir $target.Source -DestinationDir $target.Destination -Label $target.Label
    $backedUpExtraTargets[$key] = $true
  }
}
foreach ($target in $extraFileTargets) {
  $key = [System.IO.Path]::GetFullPath($target.Destination).ToLowerInvariant()
  if (-not $backedUpExtraTargets.ContainsKey($key)) {
    Backup-MappedFile -DestinationFile $target.Destination -Label $target.Label
    $backedUpExtraTargets[$key] = $true
  }
}

$StagedOrquestrador = "$TargetOrquestrador.install-$Stamp-$PID"
$PreviousOrquestrador = "$TargetOrquestrador.previous-$Stamp-$PID"

foreach ($swapPath in @($StagedOrquestrador, $PreviousOrquestrador)) {
  if (-not (Test-PathUnderRoot -Path $swapPath -Root $HomePath)) {
    throw "Refusing install staging outside home: $swapPath"
  }
  if (Test-Path -LiteralPath $swapPath) {
    Remove-Item -LiteralPath $swapPath -Recurse -Force
  }
}

try {
  Copy-TreeWithPlaceholders -SourceDir $SourceOrquestrador -DestinationDir $StagedOrquestrador
  New-Item -ItemType Directory -Force -Path (Join-Path $StagedOrquestrador "logs") | Out-Null

  $stagedManifestPath = Join-Path $StagedOrquestrador "SKILLS_MANIFEST.json"
  if (-not (Test-Path -LiteralPath $stagedManifestPath)) {
    throw "Staged Maestro bundle is missing SKILLS_MANIFEST.json"
  }
  $stagedManifest = Get-Content -Raw -LiteralPath $stagedManifestPath | ConvertFrom-Json
  if ($stagedManifest.version -ne 3) {
    throw "Staged Maestro manifest must be V3; received $($stagedManifest.version)"
  }
  $stagedSkills = @($stagedManifest.skills.PSObject.Properties)
  if ($stagedSkills.Count -eq 0) {
    throw "Staged Maestro manifest has no canonical skills"
  }
  foreach ($skill in $stagedSkills) {
    if ($skill.Value.schemaVersion -ne 2 -or -not $skill.Value.contractVersion) {
      throw "Staged Maestro skill $($skill.Name) is not native Skill Contract V2"
    }
  }

  Restore-MissingFilesFromTree -SourceDir (Join-Path $BackupDir "$TargetOrquestradorName\memory") -DestinationDir (Join-Path $StagedOrquestrador "memory")
  Restore-MissingFilesFromTree -SourceDir (Join-Path $BackupDir "$LegacyOrquestradorName\memory") -DestinationDir (Join-Path $StagedOrquestrador "memory")
  Restore-MergedConfigFromBackup -SourceFiles @(
    (Join-Path $BackupDir "$LegacyOrquestradorName\maestro-config.json"),
    (Join-Path $BackupDir "$LegacyOrquestradorName\config.json"),
    (Join-Path $BackupDir "$TargetOrquestradorName\maestro-config.json"),
    (Join-Path $BackupDir "$TargetOrquestradorName\config.json")
  ) -DestinationFile (Join-Path $StagedOrquestrador "config.json")

  # Preserve unmanaged user files across the swap; their content is carried over and stays active.
  # The first upgrade never deletes those files; source tombstones are recorded for future runs.
  # snapshot records the MANAGED_FILES.json ownership baseline for the next upgrade.
  # Preserve user files and managed overrides in staging only. The report and
  # new upstream copies stay beside the full rollback snapshot, not in the core.
  if (Test-Path -LiteralPath $TargetOrquestrador) {
    if (-not (Test-PathUnderRoot -Path $TargetOrquestrador -Root $HomePath)) {
      throw "Refusing to read target outside home: $TargetOrquestrador"
    }
    & node (Join-Path $RepoRoot "scripts/managed-files.js") preserve $TargetOrquestrador $StagedOrquestrador (Join-Path $BackupDir "update-artifacts")
    if ($LASTEXITCODE -ne 0) { throw "Staged user-file preservation failed." }
  }
  $legacyBackup = Join-Path $BackupDir $LegacyOrquestradorName
  if (Test-Path -LiteralPath $legacyBackup -PathType Container) {
    & node (Join-Path $RepoRoot "scripts/update-migrations.js") restore-interaction $StagedOrquestrador $legacyBackup
    if ($LASTEXITCODE -ne 0) { throw "Legacy interaction settings migration failed." }
  }

  $previousMoved = $false
  if (Test-Path -LiteralPath $TargetOrquestrador) {
    if (-not (Test-PathUnderRoot -Path $TargetOrquestrador -Root $HomePath)) {
      throw "Refusing to replace target outside home: $TargetOrquestrador"
    }
    Move-Item -LiteralPath $TargetOrquestrador -Destination $PreviousOrquestrador
    $previousMoved = $true
  }

  try {
    Move-Item -LiteralPath $StagedOrquestrador -Destination $TargetOrquestrador
  } catch {
    if ($previousMoved -and -not (Test-Path -LiteralPath $TargetOrquestrador) -and (Test-Path -LiteralPath $PreviousOrquestrador)) {
      Move-Item -LiteralPath $PreviousOrquestrador -Destination $TargetOrquestrador
    }
    throw
  }

  if (Test-Path -LiteralPath $PreviousOrquestrador) {
    Remove-Item -LiteralPath $PreviousOrquestrador -Recurse -Force
  }
  if (Test-Path -LiteralPath $LegacyOrquestrador) {
    if (-not (Test-PathUnderRoot -Path $LegacyOrquestrador -Root $HomePath)) {
      throw "Refusing to remove legacy target outside home: $LegacyOrquestrador"
    }
    & node (Join-Path $RepoRoot "scripts/update-migrations.js") remove-legacy $LegacyOrquestrador
    if ($LASTEXITCODE -ne 0) { throw "Legacy folder cleanup failed." }
  }
} finally {
  if (Test-Path -LiteralPath $StagedOrquestrador) {
    Remove-Item -LiteralPath $StagedOrquestrador -Recurse -Force
  }
}

Copy-WithPlaceholders -SourceFile $SourceAgents -DestinationFile $TargetAgents

foreach ($target in $extraTargets) {
  $markerPath = Join-Path $target.Destination ".maestro-managed"
  if ($target.ManagedTool) {
    Copy-TreePreservingJson -SourceDir $target.Source -DestinationDir $target.Destination -BackupDirLabel $target.Label
  } else {
    Copy-TreeWithPlaceholders -SourceDir $target.Source -DestinationDir $target.Destination
  }
  if ($target.ManagedTool -and $null -eq (Get-Item -LiteralPath $markerPath -Force -ErrorAction SilentlyContinue)) {
      # Mark the tool profile with the canonical LF marker so both reinstalls
      # (Copy-TreePreservingJson) and `targets` CLI recognize it.
      New-Item -ItemType Directory -Path $target.Destination -Force | Out-Null
      $markerBody = "managed by orquestrador-maestro`ntool: $($target.ManagedTool)`n"
      [System.IO.File]::WriteAllText($markerPath, $markerBody, [System.Text.UTF8Encoding]::new($false))
  }
}
foreach ($target in $extraFileTargets) {
  if (Test-Path -LiteralPath $target.Destination -PathType Leaf) {
    $staged = [System.IO.Path]::GetTempFileName()
    try {
      Copy-WithPlaceholders -SourceFile $target.Source -DestinationFile $staged
      & node (Join-Path $RepoRoot "scripts/install-profile-file.js") install $staged $target.Destination
      if ($LASTEXITCODE -ne 0) { throw "Failed to merge managed tool settings." }
    } finally {
      Remove-Item -LiteralPath $staged -Force
    }
  } else {
    Copy-WithPlaceholders -SourceFile $target.Source -DestinationFile $target.Destination
  }
}

if (-not $SkipSkillSync) {
  $syncScript = Join-Path $TargetOrquestrador "sync-skills.ps1"
  if (Test-Path -LiteralPath $syncScript) {
    $syncArgs = @("-Apply", "-HomePath", $HomePath)
    if ($SelectedComponents.Count -gt 0) {
      $syncArgs += "-Only"
      $syncArgs += ($SelectedComponents -join ",")
    }
    $previousArtifactsEnv = $env:ORQUESTRADOR_UPDATE_ARTIFACTS
    $previousCoreEnv = $env:ORQUESTRADOR_PREVIOUS_ROOT
    try {
      if ($script:BackupDirCreated) {
        $previousCore = Join-Path $BackupDir $TargetOrquestradorName
        if (-not (Test-Path -LiteralPath $previousCore)) { $previousCore = Join-Path $BackupDir $LegacyOrquestradorName }
        $env:ORQUESTRADOR_UPDATE_ARTIFACTS = Join-Path $BackupDir "update-artifacts\native-skills"
        $env:ORQUESTRADOR_PREVIOUS_ROOT = $previousCore
      }
      & (Get-HostPowerShell) -NoProfile -ExecutionPolicy Bypass -File $syncScript @syncArgs
    } finally {
      $env:ORQUESTRADOR_UPDATE_ARTIFACTS = $previousArtifactsEnv
      $env:ORQUESTRADOR_PREVIOUS_ROOT = $previousCoreEnv
    }
  }
}

# 1.1.0 (#39): garante mínimo nativo mesmo com -SkipSkillSync ou -Only parcial.
$nativeMinimum = @(
  @("codex", ".codex/skills"),
  @("agents", ".agents/skills"),
  @("opencode", ".opencode/skills"),
  @("claude", ".claude/skills"),
  @("cursor", ".cursor/skills"),
  @("gemini", ".gemini/skills"),
  @("windsurf", ".windsurf/skills"),
  @("antigravity", ".antigravity-skills/skills")
)
$maestroSources = @(
  (Join-Path $TargetSkillLibrary "codex-skills\orquestrador-maestro"),
  (Join-Path $TargetOrquestrador "skill-library\codex-skills\orquestrador-maestro"),
  (Join-Path $SourceCodex "skills\orquestrador-maestro")
)
foreach ($pair in $nativeMinimum) {
  $rel = $pair[1]
  $root = Join-Path $HomePath $rel
  New-Item -ItemType Directory -Force -Path $root | Out-Null
  $destMaestro = Join-Path $root "orquestrador-maestro\SKILL.md"
  if (-not (Test-Path -LiteralPath $destMaestro)) {
    foreach ($srcMaestro in $maestroSources) {
      $srcSkill = Join-Path $srcMaestro "SKILL.md"
      if (Test-Path -LiteralPath $srcSkill) {
        $destDir = Split-Path -Parent $destMaestro
        New-Item -ItemType Directory -Force -Path $destDir | Out-Null
        # -Path (not -LiteralPath): -LiteralPath treats "*" literally and fails.
        Copy-Item -Path (Join-Path $srcMaestro "*") -Destination $destDir -Recurse -Force
        break
      }
    }
  }
}

$discoveryScript = Join-Path $RepoRoot "scripts\discover-skills.js"
if (Test-Path -LiteralPath $discoveryScript) {
  & node $discoveryScript --home-path $HomePath --maestro-root $TargetOrquestrador --output (Join-Path $TargetOrquestrador "SKILLS_DISCOVERY.json")
}

# Snapshot after every installer-generated core update (skill libraries and
# discovery included) so strict verification recognizes shipped overrides.
if (Get-Command node -ErrorAction SilentlyContinue) {
  & node (Join-Path $RepoRoot "scripts/managed-files.js") snapshot $SourceOrquestrador $TargetOrquestrador (Join-Path $BackupDir "update-artifacts")
  if ($LASTEXITCODE -ne 0) { throw "Managed-file snapshot failed." }
}

& node (Join-Path $PSScriptRoot "install-profile-state.js") write $TargetOrquestrador @($installedProfiles.ToArray())
if ($LASTEXITCODE -ne 0) { throw "Failed to record installed tool profiles" }
if ($skippedProfiles.Count -gt 0) {
  Write-Output "Use -AllTargets to install every supported tool profile."
}

[pscustomobject]@{
  HomePath = if ($VerbosePaths) { $HomePath } else { "[redacted]" }
  InstalledOrquestrador = if ($VerbosePaths) { $TargetOrquestrador } else { $TargetOrquestradorName }
  InstalledAgents = if ($VerbosePaths) { $TargetAgents } else { "AGENTS.md" }
  Backup = if ($script:BackupDirCreated -and (Test-Path -LiteralPath $BackupDir)) { if ($VerbosePaths) { $BackupDir } else { "[created]" } } else { $null }
  SkillSync = -not $SkipSkillSync
  ToolProfilesRequested = [bool]$InstallToolProfiles
  ToolProfiles = $installedProfiles.Count -gt 0
  ToolProfilesInstalled = $installedProfiles.Count
  InstalledProfiles = if ($installedProfiles.Count) { $installedProfiles -join ", " } else { "none" }
  SkippedProfiles = if ($skippedProfiles.Count) { $skippedProfiles -join ", " } else { "none" }
  ExtraSkillTargets = $extraTargets.Count
} | Format-List
