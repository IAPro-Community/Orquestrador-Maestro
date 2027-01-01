param(
  [switch]$Check,
  [switch]$DryRun,
  [switch]$Apply,
  [switch]$Prune,
  [string]$HomePath = [Environment]::GetFolderPath("UserProfile"),
  [string[]]$Only = @()
)

$ErrorActionPreference = "Stop"

if (-not $Check -and -not $DryRun -and -not $Apply) {
  $Check = $true
}

$OnlyPrograms = @(
  $Only |
    ForEach-Object { $_ -split "," } |
    ForEach-Object { $_.Trim().ToLowerInvariant() } |
    Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
) | Select-Object -Unique

function Test-ShouldSyncTarget {
  param([string]$Program)
  if ($OnlyPrograms.Count -eq 0) { return $true }
  $normalized = $Program.ToLowerInvariant()
  if ($normalized -eq "agents") {
    foreach ($shared in @("freebuff", "mimo", "kimi", "grok")) {
      if ($OnlyPrograms -contains $shared) { return $true }
    }
  }
  return $OnlyPrograms -contains $normalized
}

function Get-DefaultInstallPolicy {
  return [pscustomobject]@{
    libraryRoots = [pscustomobject]@{
      community = ".orquestrador/skill-library/community-skills"
      codex = ".orquestrador/skill-library/codex-skills"
      disabledNative = ".orquestrador/skill-library/disabled-native"
    }
    nativeRoots = [pscustomobject]@{
      codex = [pscustomobject]@{
        path = ".codex/skills"
        maxDirectories = 64
        allowDirectories = @(
          ".system",
          "ask-claude",
          "ask-gemini",
          "autopilot",
          "cancel",
          "code-review",
          "deep-interview",
          "doctor",
          "orquestrador-maestro",
          "plan",
          "ralplan",
          "ralph",
          "security-review",
          "team",
          "ultrawork",
          "web-clone",
          "worker",
            "skill-open-code-review",
            "skill-open-code-delegate"
          )
        }
        opencode = [pscustomobject]@{ path = ".opencode/skills"; maxDirectories = 64; allowDirectories = @("orquestrador-maestro", "code-review", "plan", "ralplan", "ralph", "team", "ultrawork", "deep-interview", "security-review", "web-clone", "worker", "skill-open-code-review", "skill-open-code-delegate") }
      agents = [pscustomobject]@{ path = ".agents/skills"; maxDirectories = 64; allowDirectories = @("orquestrador-maestro", "plan", "ralplan", "ralph", "team", "ultrawork", "deep-interview", "security-review", "web-clone", "worker", "skill-open-code-review", "skill-open-code-delegate") }
      claude = [pscustomobject]@{ path = ".claude/skills"; maxDirectories = 64; allowDirectories = @("orquestrador-maestro", "plan", "ralplan", "ralph", "team", "ultrawork", "deep-interview", "security-review", "web-clone", "worker", "skill-open-code-review", "skill-open-code-delegate") }
      cursor = [pscustomobject]@{ path = ".cursor/skills"; maxDirectories = 64; allowDirectories = @("orquestrador-maestro", "plan", "ralplan", "ralph", "team", "ultrawork", "deep-interview", "security-review", "web-clone", "worker", "skill-open-code-review", "skill-open-code-delegate") }
      gemini = [pscustomobject]@{ path = ".gemini/skills"; maxDirectories = 64; allowDirectories = @("orquestrador-maestro", "plan", "ralplan", "ralph", "team", "ultrawork", "deep-interview", "security-review", "web-clone", "worker", "skill-open-code-review", "skill-open-code-delegate") }
      windsurf = [pscustomobject]@{ path = ".windsurf/skills"; maxDirectories = 64; allowDirectories = @("orquestrador-maestro", "plan", "ralplan", "ralph", "team", "ultrawork", "deep-interview", "security-review", "web-clone", "worker", "skill-open-code-review", "skill-open-code-delegate") }
      antigravity = [pscustomobject]@{ path = ".antigravity-skills/skills"; maxDirectories = 64; allowDirectories = @("orquestrador-maestro", "plan", "ralplan", "ralph", "team", "ultrawork", "deep-interview", "security-review", "web-clone", "worker", "skill-open-code-review", "skill-open-code-delegate") }
    }
  }
}

function Read-InstallPolicy {
  param([string]$HomePath)
  $policyRoot = if ($script:MaestroRoot) { $script:MaestroRoot } elseif (Test-Path -LiteralPath (Join-Path $HomePath ".orquestrador")) { Join-Path $HomePath ".orquestrador" } else { Join-Path $HomePath ".orquestrador-maestro" }
  $policyPath = Join-Path $policyRoot "SKILL_INSTALL_POLICY.json"
  if (Test-Path -LiteralPath $policyPath) {
    try {
      return Get-Content -LiteralPath $policyPath -Raw -Encoding UTF8 | ConvertFrom-Json
    } catch {
      return Get-DefaultInstallPolicy
    }
  }
  return Get-DefaultInstallPolicy
}

function Resolve-HomeRelativePath {
  param([string]$HomePath, [string]$RelativePath, [string]$CoreRoot = $script:MaestroRoot)
  $clean = $RelativePath -replace "/", "\"
  if ($clean.StartsWith(".orquestrador\", [StringComparison]::OrdinalIgnoreCase)) {
    $clean = $clean.Substring(".orquestrador\".Length)
    return Join-Path $CoreRoot $clean
  }
  return Join-Path $HomePath $clean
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
  if ($resolvedPath.Equals($resolvedRoot, [StringComparison]::OrdinalIgnoreCase)) {
    return $true
  }
  $rootWithSeparator = $resolvedRoot + [System.IO.Path]::DirectorySeparatorChar
  return $resolvedPath.StartsWith($rootWithSeparator, [StringComparison]::OrdinalIgnoreCase)
}

function Get-SkillSource {
  param([string]$Name, [string[]]$Roots)
  foreach ($root in $Roots) {
    $candidate = Join-Path $root $Name
    if (Test-Path -LiteralPath (Join-Path $candidate "SKILL.md")) {
      return $candidate
    }
  }
  return $null
}

function Get-DirectorySource {
  param([string]$Name, [string[]]$Roots)
  foreach ($root in $Roots) {
    $candidate = Join-Path $root $Name
    if (Test-Path -LiteralPath $candidate) {
      return $candidate
    }
  }
  return $null
}

# Not Get-FileHash: Windows PowerShell started from PowerShell 7 does not find it.
function Get-FileSha256 {
  param([string]$Path)
  $sha256 = [System.Security.Cryptography.SHA256]::Create()
  try {
    $stream = [System.IO.File]::OpenRead($Path)
    try { return [System.BitConverter]::ToString($sha256.ComputeHash($stream)).Replace("-", "") }
    finally { $stream.Dispose() }
  } finally {
    $sha256.Dispose()
  }
}

function Test-DirectoryDifferent {
  param([string]$SourceDir, [string]$DestDir)
  if (-not (Test-Path -LiteralPath $DestDir)) {
    return $true
  }
  $sourceRoot = Get-FullPath -Path $SourceDir
  $destRoot = Get-FullPath -Path $DestDir
  $sourceFiles = Get-ChildItem -LiteralPath $SourceDir -File -Recurse -Force | ForEach-Object {
    [pscustomobject]@{
      Relative = (Get-FullPath -Path $_.FullName).Substring($sourceRoot.Length).TrimStart("\")
      Hash = Get-FileSha256 -Path $_.FullName
    }
  }
  $destFiles = Get-ChildItem -LiteralPath $DestDir -File -Recurse -Force | ForEach-Object {
    [pscustomobject]@{
      Relative = (Get-FullPath -Path $_.FullName).Substring($destRoot.Length).TrimStart("\")
      Hash = Get-FileSha256 -Path $_.FullName
    }
  }
  $sourceMap = @{}
  foreach ($file in $sourceFiles) { $sourceMap[$file.Relative] = $file.Hash }
  $destMap = @{}
  foreach ($file in $destFiles) { $destMap[$file.Relative] = $file.Hash }
  if ($sourceMap.Count -ne $destMap.Count) { return $true }
  foreach ($key in $sourceMap.Keys) {
    if (-not $destMap.ContainsKey($key)) { return $true }
    if ($destMap[$key] -ne $sourceMap[$key]) { return $true }
  }
  return $false
}

function Copy-ManagedDirectory {
  param([string]$SourceDir, [string]$DestDir, [string]$TargetRoot, [string]$Program)
  if (-not (Test-PathUnderRoot -Path $DestDir -Root $TargetRoot)) {
    throw "Refusing to synchronize destination outside target root: $DestDir"
  }
  $helper = Join-Path $script:MaestroRoot "bin\sync-managed-skill.js"
  $result = & node $helper apply $Program $SourceDir $DestDir $TargetRoot $env:ORQUESTRADOR_UPDATE_ARTIFACTS $env:ORQUESTRADOR_PREVIOUS_ROOT
  if ($LASTEXITCODE -ne 0) { throw "Managed native skill synchronization failed for $Program/$([IO.Path]::GetFileName($DestDir))." }
  return ([string]$result).Trim()
}

function Move-NativeExtraDirectory {
  param(
    [string]$SourceDir,
    [string]$TargetRoot,
    [string]$DisabledRoot,
    [string]$Program,
    [string]$Stamp
  )
  if (-not (Test-Path -LiteralPath $SourceDir)) { return $null }
  if (-not (Test-PathUnderRoot -Path $SourceDir -Root $TargetRoot)) {
    throw "Refusing to move native skill outside target root: $SourceDir"
  }
  $programRoot = Join-Path (Join-Path $DisabledRoot $Program) $Stamp
  New-Item -ItemType Directory -Force -Path $programRoot | Out-Null
  $leaf = Split-Path -Leaf $SourceDir
  $destination = Join-Path $programRoot $leaf
  $suffix = 1
  while (Test-Path -LiteralPath $destination) {
    $destination = Join-Path $programRoot ($leaf + "-" + $suffix)
    $suffix += 1
  }
  if (-not (Test-PathUnderRoot -Path $destination -Root $DisabledRoot)) {
    throw "Refusing to move native skill outside disabled root: $destination"
  }
  $item = Get-Item -LiteralPath $SourceDir -Force
  if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
    # Never move a link into quarantine: record its target and remove only the link.
    $destination = "$destination.link.txt"
    Set-Content -LiteralPath $destination -Value "$SourceDir -> $($item.Target)" -Encoding UTF8
    $item.Delete()
    return $destination
  }
  Move-Item -LiteralPath $SourceDir -Destination $destination
  return $destination
}

$canonicalMaestroRoot = Join-Path $HomePath ".orquestrador"
$legacyMaestroRoot = Join-Path $HomePath ".orquestrador-maestro"
$hasCanonicalSyncCore = (Test-Path -LiteralPath (Join-Path $canonicalMaestroRoot "SKILL_INSTALL_POLICY.json")) -and
  (Test-Path -LiteralPath (Join-Path $canonicalMaestroRoot "bin\sync-managed-skill.js"))
$hasLegacySyncCore = (Test-Path -LiteralPath (Join-Path $legacyMaestroRoot "SKILL_INSTALL_POLICY.json")) -and
  (Test-Path -LiteralPath (Join-Path $legacyMaestroRoot "bin\sync-managed-skill.js"))
$script:MaestroRoot = if ($hasCanonicalSyncCore) {
  $canonicalMaestroRoot
} elseif ($hasLegacySyncCore) {
  $legacyMaestroRoot
} else {
  # targets add may create .orquestrador state before the core has been installed.
  $PSScriptRoot
}
# The bundle is a source only. Keep quarantined skills under the selected home.
$userCore = if ($hasLegacySyncCore -and -not $hasCanonicalSyncCore) { $legacyMaestroRoot } else { $canonicalMaestroRoot }
$policy = Read-InstallPolicy -HomePath $HomePath
$libraryRoots = [pscustomobject]@{
  Community = Resolve-HomeRelativePath -HomePath $HomePath -RelativePath $policy.libraryRoots.community
  Codex = Resolve-HomeRelativePath -HomePath $HomePath -RelativePath $policy.libraryRoots.codex
  DisabledNative = Resolve-HomeRelativePath -HomePath $HomePath -RelativePath $policy.libraryRoots.disabledNative -CoreRoot $userCore
}

# npm ships codex/skills once, without the installed library mirror.
$packageRoot = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path -LiteralPath $libraryRoots.Codex -PathType Container) -and
    (Test-Path -LiteralPath (Join-Path $packageRoot "skill-library/PUBLIC_SKILLS_MANIFEST.json") -PathType Leaf) -and
    (Test-Path -LiteralPath (Join-Path $packageRoot "codex/skills/orquestrador-maestro/SKILL.md") -PathType Leaf)) {
  $libraryRoots.Codex = Join-Path $packageRoot "codex/skills"
}

$canonicalSourceRoots = @(
  (Join-Path $script:MaestroRoot "skills"),
  $libraryRoots.Community,
  $libraryRoots.Codex,
  (Join-Path $HomePath ".global-skills"),
  (Join-Path $HomePath ".codex\skills")
) | Where-Object { Test-Path -LiteralPath $_ }

$codexManagedSourceRoots = @(
  $libraryRoots.Codex,
  (Join-Path $HomePath ".codex\skills")
) | Where-Object { Test-Path -LiteralPath $_ }

$targets = @()
foreach ($prop in $policy.nativeRoots.PSObject.Properties) {
  $targets += [pscustomobject]@{
    Program = $prop.Name
    Root = Resolve-HomeRelativePath -HomePath $HomePath -RelativePath $prop.Value.path
    MaxDirectories = [int]$prop.Value.maxDirectories
    AllowDirectories = @($prop.Value.allowDirectories)
  }
}

$manifestPath = Join-Path $script:MaestroRoot "SKILLS_MANIFEST.json"
if (Test-Path -LiteralPath $manifestPath) {
  $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $mustHave = @(
    $manifest.skills.PSObject.Properties |
      Where-Object { $_.Value.mirrorEverywhere -eq $true } |
      ForEach-Object { $_.Name } |
      Sort-Object
  )
} else {
  $mustHave = @(
    "skill-saas-factory",
    "skill-saas-security-scan",
    "skill-ai-orchestration",
    "skill-multiagent-orchestration",
    "skill-quality-gate",
    "skill-repo-health",
    "skill-preflight",
    "skill-systematic-debugging",
    "skill-verification-before-completion",
    "skill-webapp-testing",
    "skill-release-engineering",
    "skill-adr",
    "skill-research-and-synthesis",
    "skill-frontend-excellence"
  )
}

# OpenCode, Claude and the other routed clients also load the shared default
# skill from their global instruction files. Keep it in every mirror even
# though it is maintained with the Codex-native skill sources.
$mustHave = @("orquestrador-maestro") + @($mustHave | Where-Object { $_ -ne "orquestrador-maestro" })

$appliedSyncActions = @{}
if ($Apply) {
  $syncOperations = New-Object System.Collections.Generic.List[object]
  foreach ($target in $targets) {
    if (-not (Test-ShouldSyncTarget -Program $target.Program)) { continue }
    foreach ($skill in $mustHave) {
      $src = Get-SkillSource -Name $skill -Roots $canonicalSourceRoots
      if ($src) {
        $syncOperations.Add([pscustomobject]@{
          program = $target.Program
          skill = $skill
          source = $src
          destination = Join-Path $target.Root $skill
          targetRoot = $target.Root
        })
      }
    }
    $managedRoots = $canonicalSourceRoots
    if ($target.Program -eq "codex") {
      $managedRoots = @($codexManagedSourceRoots)
      foreach ($root in $canonicalSourceRoots) {
        if ($root -notin $managedRoots) { $managedRoots += $root }
      }
    }
    foreach ($name in ($target.AllowDirectories | Where-Object { $_ -notin $mustHave } | Sort-Object)) {
      $src = Get-DirectorySource -Name $name -Roots $managedRoots
      if ($src) {
        $syncOperations.Add([pscustomobject]@{
          program = $target.Program
          skill = $name
          source = $src
          destination = Join-Path $target.Root $name
          targetRoot = $target.Root
        })
      }
    }
  }
  if ($syncOperations.Count -gt 0) {
    $syncHelper = Join-Path $script:MaestroRoot "bin\sync-managed-skill.js"
    $batchInputPath = [IO.Path]::GetTempFileName()
    try {
      $batchJson = ConvertTo-Json -InputObject @($syncOperations.ToArray()) -Depth 5 -Compress
      [IO.File]::WriteAllText($batchInputPath, $batchJson, [Text.UTF8Encoding]::new($false))
      $batchRaw = & node $syncHelper apply-batch --json-file $batchInputPath
      if ($LASTEXITCODE -ne 0) { throw "Managed native skill synchronization failed; previous snapshots remain in the update backup." }
      # Windows PowerShell 5.1 emits a parsed JSON array as one object instead of
      # enumerating it, so `$result.program` would join every program into one
      # key. Re-enumerate through the pipeline: PowerShell 7 already enumerates,
      # and this keeps one result per element on both.
      $batchResults = ConvertFrom-Json -InputObject (@($batchRaw) -join "`n")
      foreach ($result in @($batchResults | ForEach-Object { $_ })) {
        $appliedSyncActions["$($result.program)|$($result.skill)"] = [string]$result.action
      }
    } finally {
      Remove-Item -LiteralPath $batchInputPath -Force -ErrorAction SilentlyContinue
    }
  }
}

$report = New-Object System.Collections.Generic.List[object]
$offloadStamp = Get-Date -Format "yyyyMMdd-HHmmss"

foreach ($target in ($targets | Sort-Object Program)) {
  if (-not (Test-ShouldSyncTarget -Program $target.Program)) { continue }
  $targetExists = Test-Path -LiteralPath $target.Root

  foreach ($skill in $mustHave) {
    $src = Get-SkillSource -Name $skill -Roots $canonicalSourceRoots
    $dest = Join-Path $target.Root $skill
    $exists = Test-Path -LiteralPath (Join-Path $dest "SKILL.md")
    $different = if ($src -and $targetExists -and $exists) { Test-DirectoryDifferent -SourceDir $src -DestDir $dest } else { $false }
    $action = if (-not $src) { "missing-source" } elseif (-not $targetExists) { "missing-target" } elseif (-not $exists) { "copy" } elseif ($different) { "update" } else { "ok" }

    if ($Apply -and $src -and ($action -in @("missing-target", "copy", "update"))) {
      $actionKey = "$($target.Program)|$skill"
      if (-not $appliedSyncActions.ContainsKey($actionKey)) { throw "Sync plan did not include $actionKey." }
      $action = $appliedSyncActions[$actionKey]
      $targetExists = $true
    }

    $report.Add([pscustomobject]@{
      Program = $target.Program
      Target = $target.Root
      Type = "canonical"
      Item = $skill
      Source = $src
      Action = $action
      Detail = $null
    })
  }

  if ($target.AllowDirectories.Count -gt 0) {
    $managedRoots = $canonicalSourceRoots
    if ($target.Program -eq "codex") {
      $managedRoots = @($codexManagedSourceRoots)
      foreach ($root in $canonicalSourceRoots) {
        if ($root -notin $managedRoots) { $managedRoots += $root }
      }
    }
    foreach ($name in ($target.AllowDirectories | Where-Object { $_ -notin $mustHave } | Sort-Object)) {
      $src = Get-DirectorySource -Name $name -Roots $managedRoots
      $dest = Join-Path $target.Root $name
      $exists = Test-Path -LiteralPath $dest
      $different = if ($src -and $targetExists -and $exists) { Test-DirectoryDifferent -SourceDir $src -DestDir $dest } else { $false }
      $action = if (-not $src) { "missing-source" } elseif (-not $targetExists) { "missing-target" } elseif (-not $exists) { "copy" } elseif ($different) { "update" } else { "ok" }

      if ($Apply -and $src -and ($action -in @("missing-target", "copy", "update"))) {
        $actionKey = "$($target.Program)|$name"
        if (-not $appliedSyncActions.ContainsKey($actionKey)) { throw "Sync plan did not include $actionKey." }
        $action = $appliedSyncActions[$actionKey]
        $targetExists = $true
      }

      $report.Add([pscustomobject]@{
        Program = $target.Program
        Target = $target.Root
        Type = "native-compatibility"
        Item = $name
        Source = $src
        Action = $action
        Detail = $null
      })
    }
  }

  if (Test-Path -LiteralPath $target.Root) {
    $allowed = @{}
    foreach ($skill in $mustHave) { $allowed[$skill] = $true }
    foreach ($name in $target.AllowDirectories) { $allowed[$name] = $true }

    foreach ($dir in Get-ChildItem -LiteralPath $target.Root -Directory -Force | Sort-Object Name) {
      if ($allowed.ContainsKey($dir.Name)) { continue }

      $action = "extra-native"
      $detail = "preserved (use -Prune to offload)"
      if ($Apply -and $Prune) {
        $detail = Move-NativeExtraDirectory `
          -SourceDir $dir.FullName `
          -TargetRoot $target.Root `
          -DisabledRoot $libraryRoots.DisabledNative `
          -Program $target.Program `
          -Stamp $offloadStamp
        $action = "offloaded"
      }

      $report.Add([pscustomobject]@{
        Program = $target.Program
        Target = $target.Root
        Type = "native-prune"
        Item = $dir.Name
        Source = $dir.FullName
        Action = $action
        Detail = $detail
      })
    }
  }
}

$report |
  Sort-Object Program, Type, Item |
  Format-Table Program, Type, Item, Action, Target, Detail -AutoSize
