# Catch-up updater for Windows.
#
# Keeps an unpacked copy of Catch-up up to date with the releases on GitHub. It downloads the build that passed every
# check there, checks it, and only then changes the files inside the folder Edge already loads. The folder itself is
# never renamed or removed, so the extension keeps its identity, and progress, PDFs and settings (which Edge keeps, not
# this folder) are not touched. If anything fails it stops, puts the old files back and says so.
#
#   catch-up-update.ps1 -Setup    once: remembers the folder, adds the shortcuts and the hourly check, then updates
#   catch-up-update.ps1           check and update now (the "Update Catch-up" shortcut). With the browser open it says how
#                                 to turn Catch-up off and on around it. No other window or tab is touched
#   catch-up-update.ps1 -Auto     the hourly check: downloads and checks, so that a new version is ready when you want
#                                 it. If no browser window happens to be open it also puts it in, unless that is unticked
#   catch-up-update.ps1 -Remove   takes the shortcuts, the hourly check and the updater away. Catch-up stays.
#
# It never closes the browser and never needs it closed.
# Exit codes: 0 up to date or updated, 1 failed (nothing changed, or put back), 2 ready and waiting for you.
# Plain ASCII and Windows PowerShell 5.1, which every Windows 10 and 11 has.
param(
  [switch]$Setup,
  [switch]$Auto,
  [switch]$Remove,
  [string]$InstallDir = '',
  [string]$DataDir = '',
  [string]$Feed = 'https://github.com/Mohib314159/lecture-catchup/releases/latest/download',
  [string]$Browsers = 'msedge,chrome,brave,vivaldi,opera',
  [int]$WatchMinutes = 58,
  [switch]$Console,
  [switch]$Yes
)
Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$ExtensionName = 'Catch-up for Echo360'
$TaskName = 'Catch-up updates'
$StatusFile = 'update.json'
if (-not $DataDir) { $DataDir = Join-Path $env:LOCALAPPDATA 'Catch-up updater' }
$ConfigPath = Join-Path $DataDir 'config.json'
$ScriptPath = Join-Path $DataDir 'catch-up-update.ps1'
$Staged = Join-Path $DataDir 'staged'
$Previous = Join-Path $DataDir 'previous'
$Journal = Join-Path $DataDir 'installing.json'
$LogPath = Join-Path $DataDir 'updates.log'

# ---------------------------------------------------------------- small helpers

function Write-Log([string]$text) {
  if (-not (Test-Path -LiteralPath $DataDir)) { return }
  if ((Test-Path -LiteralPath $LogPath) -and (Get-Item -LiteralPath $LogPath).Length -gt 200KB) {
    Move-Item -LiteralPath $LogPath -Destination "$LogPath.old" -Force
  }
  Add-Content -LiteralPath $LogPath -Value ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $text) -Encoding UTF8
}

function Get-Field($object, [string]$name) {
  if ($null -eq $object) { return $null }
  $p = $object.PSObject.Properties[$name]
  if ($null -eq $p) { return $null }
  return $p.Value
}

function Read-Json([string]$path) {
  return ([IO.File]::ReadAllText($path) | ConvertFrom-Json)
}

function Write-Json([string]$path, $value) {
  $temp = "$path.new"
  [IO.File]::WriteAllText($temp, ($value | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding($false)))
  Move-Item -LiteralPath $temp -Destination $path -Force
}

function Get-Sha256([string]$path) {
  # Not Get-FileHash: Windows PowerShell cannot find it when it was started from PowerShell 7.
  $sha = [Security.Cryptography.SHA256]::Create()
  $file = [IO.File]::OpenRead((Get-Item -LiteralPath $path -Force).FullName)
  try { return ([BitConverter]::ToString($sha.ComputeHash($file)) -replace '-', '').ToLowerInvariant() }
  finally { $file.Dispose(); $sha.Dispose() }
}

function Get-Now { return (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }

function Clear-Folder([string]$path) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
  New-Item -ItemType Directory -Path $path -Force | Out-Null
}

# ---------------------------------------------------------------- what the student sees

$script:Form = $null
$script:Label = $null
$script:Go = $null
$script:Tick = $null
$script:Copy = $null
$script:Closed = $false
$script:Pressed = $false

# In the student's words: may it install by itself while the browser is closed? Kept next to the folder's name.
function Test-WhenClosed {
  try { return ((Get-Field (Read-Json $ConfigPath) 'whenClosed') -ne $false) } catch { return $true }
}

function Set-Config([string]$dir, [bool]$whenClosed) {
  Write-Json $ConfigPath @{ installDir = $dir; whenClosed = $whenClosed }
}

function Get-ExtensionsPage {
  if (@(Get-Process -Name 'msedge' -ErrorAction SilentlyContinue).Count) { return 'edge://extensions' }
  return 'chrome://extensions'
}

function Show-Window {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $f = New-Object System.Windows.Forms.Form
  $f.Text = 'Update Catch-up'
  $f.AutoScaleDimensions = New-Object System.Drawing.SizeF(96, 96)
  $f.AutoScaleMode = 'Dpi'
  $f.ClientSize = New-Object System.Drawing.Size(500, 296)
  $f.FormBorderStyle = 'FixedDialog'
  $f.MaximizeBox = $false
  $f.StartPosition = 'CenterScreen'
  $f.BackColor = [System.Drawing.Color]::White
  $f.Font = New-Object System.Drawing.Font('Segoe UI', 10)
  $l = New-Object System.Windows.Forms.Label
  $l.Location = New-Object System.Drawing.Point(24, 20)
  $l.Size = New-Object System.Drawing.Size(452, 184)
  $tick = New-Object System.Windows.Forms.CheckBox
  $tick.Text = 'Also install by itself if the browser happens to be closed'
  $tick.Location = New-Object System.Drawing.Point(24, 210)
  $tick.Size = New-Object System.Drawing.Size(452, 26)
  $tick.ForeColor = [System.Drawing.Color]::FromArgb(90, 90, 90)
  $tick.Checked = (Test-WhenClosed)
  $tick.Visible = (Test-Path -LiteralPath $ConfigPath)
  $tick.Add_CheckedChanged({ try { Set-Config $InstallDir $this.Checked } catch { Write-Log "The tick could not be saved: $($_.Exception.Message)" } })
  $copy = New-Object System.Windows.Forms.Button
  $copy.Location = New-Object System.Drawing.Point(24, 250)
  $copy.Size = New-Object System.Drawing.Size(170, 30)
  $copy.Visible = $false
  $copy.Add_Click({ try { [System.Windows.Forms.Clipboard]::SetText((Get-ExtensionsPage)); $this.Text = 'Copied. Paste it in Edge' } catch { Write-Log 'The address could not be copied.' } })
  $go = New-Object System.Windows.Forms.Button
  $go.Text = "It's off, install"
  $go.Location = New-Object System.Drawing.Point(244, 250)
  $go.Size = New-Object System.Drawing.Size(130, 30)
  $go.Visible = $false
  $go.Add_Click({ $script:Pressed = $true })
  $b = New-Object System.Windows.Forms.Button
  $b.Text = 'Close'
  $b.Location = New-Object System.Drawing.Point(384, 250)
  $b.Size = New-Object System.Drawing.Size(92, 30)
  $b.Add_Click({ $script:Closed = $true })
  $f.Add_FormClosing({ $script:Closed = $true })
  foreach ($c in @($l, $tick, $copy, $go, $b)) { $f.Controls.Add($c) }
  $f.CancelButton = $b
  $script:Form = $f
  $script:Label = $l
  $script:Go = $go
  $script:Tick = $tick
  $script:Copy = $copy
  # Over the browser at first, then an ordinary window like any other.
  $f.TopMost = $true
  $f.Show()
  $f.Activate()
  $f.TopMost = $false
}

# The browser is open, and it stays open. True once the student has turned Catch-up off, or it has been closed anyway.
function Confirm-Off([string]$version) {
  $page = Get-ExtensionsPage
  $steps = "Version $version is ready. Your windows and tabs stay as they are.`n`n1.  Open $page and turn Catch-up off with its switch.`n2.  Press `"It's off, install`".`n3.  Turn Catch-up on again. It opens by itself on the new version.`n`nNothing is lost: your progress, PDFs and settings stay in the browser."
  if ($Yes) { return $true }
  Say $steps
  if ($Console) { return $false }
  $script:Copy.Text = "Copy $page"
  $script:Copy.Visible = $true
  $script:Go.Visible = $true
  $script:Closed = $false
  $script:Pressed = $false
  while (-not $script:Closed -and -not $script:Pressed) {
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 60
  }
  $script:Copy.Visible = $false
  $script:Go.Visible = $false
  return $script:Pressed
}

function Say([string]$text) {
  Write-Log ($text -replace '\s+', ' ')
  if ($Console) { Write-Host $text; return }
  if ($null -eq $script:Form) { return }
  $script:Label.Text = $text
  $script:Form.Refresh()
  [System.Windows.Forms.Application]::DoEvents()
}

# The last thing said stays up until it is closed.
function Say-Last([string]$text) {
  if (-not $Console -and $null -eq $script:Form) { Show-Window }
  Say $text
  if ($Console) { return }
  $script:Closed = $false
  while (-not $script:Closed) {
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 60
  }
}

function Ask([string]$text) {
  Write-Log ($text -replace '\s+', ' ')
  if ($Yes) { return $true }
  if ($Console) { Write-Host $text; return $false }
  Add-Type -AssemblyName System.Windows.Forms
  return ([System.Windows.Forms.MessageBox]::Show($text, 'Update Catch-up', 'YesNo', 'Question') -eq 'Yes')
}

# A window, not just a process: Edge keeps running in the background with no window, and then Catch-up is closed.
function Test-BrowserOpen {
  $names = @($Browsers -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
  $open = @(Get-Process -Name $names -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
  return ($open.Count -gt 0)
}

# ---------------------------------------------------------------- the installed copy

function Get-Installed {
  $path = Join-Path $InstallDir 'manifest.json'
  if (-not (Test-Path -LiteralPath $path)) { throw "There is no copy of Catch-up in $InstallDir." }
  $m = Read-Json $path
  if ((Get-Field $m 'name') -ne $ExtensionName) { throw "The folder $InstallDir holds something other than Catch-up, so it was left alone." }
  return $m
}

# Read by Catch-up itself, which shows it in Settings.
function Set-Status([hashtable]$change) {
  $path = Join-Path $InstallDir $StatusFile
  $now = @{ checkedAt = $null; ready = $null; asks = $null; failed = $null }
  if (Test-Path -LiteralPath $path) {
    try {
      $old = Read-Json $path
      foreach ($k in @($now.Keys)) { $now[$k] = Get-Field $old $k }
    } catch { Write-Log 'The status file could not be read and was started again.' }
  }
  foreach ($k in $change.Keys) { $now[$k] = $change[$k] }
  Write-Json $path $now
}

function Get-Failed {
  $path = Join-Path $InstallDir $StatusFile
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  try { return (Get-Field (Get-Field (Read-Json $path) 'failed') 'version') } catch { return $null }
}

# Every file in a folder with its fingerprint, leaving out the status file.
function Get-Tree([string]$dir) {
  $root = (Get-Item -LiteralPath $dir -Force).FullName.TrimEnd('\', '/')
  $tree = @{}
  foreach ($f in @(Get-ChildItem -LiteralPath $root -Recurse -File -Force)) {
    $rel = $f.FullName.Substring($root.Length + 1).Replace('\', '/')
    if ($rel -ne $StatusFile -and $rel -ne "$StatusFile.new") { $tree[$rel] = Get-Sha256 $f.FullName }
  }
  return $tree
}

# Make $to hold exactly what $from holds, file by file, then check it. The manifest goes last, so until everything
# else is in place the folder still describes the old version.
function Copy-Tree([string]$from, [string]$to) {
  $want = Get-Tree $from
  $have = Get-Tree $to
  if (-not $want.ContainsKey('manifest.json')) { throw 'The copy to install has no manifest.' }
  $order = @($want.Keys | Where-Object { $_ -ne 'manifest.json' } | Sort-Object) + 'manifest.json'
  foreach ($rel in $order) {
    if ($have.ContainsKey($rel) -and $have[$rel] -eq $want[$rel]) { continue }
    $target = Join-Path $to $rel
    $parent = Split-Path -Parent $target
    if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    # A virus scanner can hold a file for a moment.
    for ($try = 1; ; $try++) {
      try { Copy-Item -LiteralPath (Join-Path $from $rel) -Destination $target -Force; break }
      catch { if ($try -ge 5) { throw "The file $rel could not be replaced: $($_.Exception.Message)" }; Start-Sleep -Milliseconds 300 }
    }
  }
  foreach ($rel in @($have.Keys)) {
    if (-not $want.ContainsKey($rel)) { Remove-Item -LiteralPath (Join-Path $to $rel) -Force }
  }
  $now = Get-Tree $to
  foreach ($rel in $want.Keys) {
    if (-not $now.ContainsKey($rel) -or $now[$rel] -ne $want[$rel]) { throw "The file $rel was not copied correctly." }
  }
  if ($now.Count -ne $want.Count) { throw 'Some old files could not be removed.' }
}

function Restore-Previous {
  Copy-Tree $Previous $InstallDir
  Remove-Item -LiteralPath $Journal -Force
}

# ---------------------------------------------------------------- the new version

function Get-Download([string]$file, [string]$to) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri "$Feed/$file" -OutFile $to -UseBasicParsing -TimeoutSec 60
}

function Get-Latest {
  $path = Join-Path $DataDir 'latest.json'
  Get-Download 'latest.json' $path
  $l = Read-Json $path
  $version = [string](Get-Field $l 'version')
  $sha = [string](Get-Field $l 'sha256')
  if ($version -notmatch '^\d{1,4}\.\d{1,4}\.\d{1,4}$' -or $sha -notmatch '^[0-9a-f]{64}$' -or (Get-Field $l 'file') -ne "catch-up-$version.zip") {
    throw 'The release on GitHub is not described the way it should be.'
  }
  return $l
}

function Test-Package([string]$dir, [string]$version, $installed) {
  $m = Read-Json (Join-Path $dir 'manifest.json')
  if ((Get-Field $m 'name') -ne $ExtensionName -or (Get-Field $m 'manifest_version') -ne 3) { throw 'The download is not Catch-up.' }
  if ((Get-Field $m 'version') -ne $version) { throw "The download says it is version $(Get-Field $m 'version'), not $version." }
  # A different key would make it a different extension to Edge, which would start with no data.
  if ((Get-Field $m 'key') -ne (Get-Field $installed 'key')) { throw 'The download would count as a different extension and lose your data.' }
  $files = New-Object System.Collections.ArrayList
  [void]$files.Add('app/index.html')
  [void]$files.Add([string](Get-Field (Get-Field $m 'background') 'service_worker'))
  [void]$files.Add([string](Get-Field (Get-Field $m 'action') 'default_popup'))
  foreach ($c in @(Get-Field $m 'content_scripts')) { foreach ($j in @(Get-Field $c 'js')) { [void]$files.Add([string]$j) } }
  $page = [IO.File]::ReadAllText((Join-Path $dir 'app/index.html'))
  foreach ($x in [regex]::Matches($page, '(?:src|href)="\./([^"?#]+)"')) { [void]$files.Add('app/' + $x.Groups[1].Value) }
  foreach ($f in $files) {
    if (-not $f -or -not (Test-Path -LiteralPath (Join-Path $dir $f) -PathType Leaf)) { throw "The download is missing a file it needs ($f)." }
  }
}

# Sites and permissions the installed version does not have. Edge gives an unpacked extension whatever it asks for
# without a word, so this asks instead.
function Get-NewAccess($installed, $new) {
  $list = {
    param($m)
    @(Get-Field $m 'permissions') + @(Get-Field $m 'host_permissions') + @(Get-Field $m 'optional_permissions') +
      @(Get-Field $m 'content_scripts' | ForEach-Object { Get-Field $_ 'matches' }) | Where-Object { $_ } | Select-Object -Unique
  }
  $had = @(& $list $installed)
  return @(& $list $new | Where-Object { $had -notcontains $_ })
}

function Get-Package($latest, $installed) {
  $version = $latest.version
  $files = Join-Path $Staged 'files'
  $mark = Join-Path $Staged 'checked.json'
  if ((Test-Path -LiteralPath $mark) -and (Get-Field (Read-Json $mark) 'sha256') -eq $latest.sha256) {
    try { Test-Package $files $version $installed; return $files } catch { Write-Log 'The waiting download was damaged. Downloading it again.' }
  }
  Say "Downloading version $version..."
  Clear-Folder $Staged
  $zip = Join-Path $Staged $latest.file
  Get-Download $latest.file $zip
  if ((Get-Sha256 $zip) -ne $latest.sha256) { throw 'The download does not match the one GitHub checked, so it was not used.' }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [IO.Compression.ZipFile]::OpenRead($zip)
  try {
    $total = 0
    foreach ($e in $archive.Entries) {
      $total += $e.Length
      if ($e.FullName -match '(^|[\\/])\.\.([\\/]|$)|^[\\/]|:' -or $total -gt 300MB) { throw 'The download holds something it should not.' }
    }
  } finally { $archive.Dispose() }
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $files)
  Remove-Item -LiteralPath $zip -Force
  Test-Package $files $version $installed
  Write-Json $mark @{ version = $version; sha256 = $latest.sha256 }
  return $files
}

function Install-Package([string]$files, [string]$from, [string]$version) {
  Say "Installing version $version..."
  Clear-Folder $Previous
  [IO.File]::Copy((Join-Path $InstallDir 'manifest.json'), (Join-Path $Previous 'manifest.json'), $true)
  Copy-Tree $InstallDir $Previous
  Write-Json $Journal @{ from = $from; to = $version; at = (Get-Now) }
  try {
    Copy-Tree $files $InstallDir
    $now = [string](Get-Field (Get-Installed) 'version')
    if ($now -ne $version) { throw "The folder says version $now after installing $version." }
  } catch {
    $why = $_.Exception.Message
    Write-Log "Installing $version failed: $why"
    try { Restore-Previous } catch {
      throw "$why Putting version $from back failed too: $($_.Exception.Message) Press Update Catch-up again. It starts by putting it back."
    }
    throw $why
  }
  Remove-Item -LiteralPath $Journal -Force
  Remove-Item -LiteralPath $Staged -Recurse -Force
}

# The updater comes with each release too, so it never has to be set up again.
function Update-Updater($latest) {
  $sha = [string](Get-Field $latest 'updaterSha256')
  if ($sha -notmatch '^[0-9a-f]{64}$' -or -not (Test-Path -LiteralPath $ScriptPath) -or (Get-Sha256 $ScriptPath) -eq $sha) { return }
  $new = "$ScriptPath.new"
  Get-Download 'catch-up-update.ps1' $new
  $problems = $null
  $tokens = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($new, [ref]$tokens, [ref]$problems)
  if ((Get-Sha256 $new) -ne $sha -or $problems.Count) {
    Remove-Item -LiteralPath $new -Force
    throw 'The new updater did not arrive in one piece, so the old one stays.'
  }
  Move-Item -LiteralPath $new -Destination $ScriptPath -Force
  Write-Log 'The updater itself was updated.'
}

# ---------------------------------------------------------------- set up and take away

function Get-Places {
  $shell = [Environment]::GetFolderPath('Startup')
  return @{
    startup = Join-Path $shell "$TaskName.lnk"
    desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Update Catch-up.lnk'
    menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Update Catch-up.lnk'
  }
}

function New-Shortcut([string]$path, [string]$arguments, [string]$about) {
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
  $s.TargetPath = Join-Path $env:SystemRoot 'System32\conhost.exe'
  $s.Arguments = $arguments
  $s.WorkingDirectory = $DataDir
  $s.Description = $about
  $icon = Join-Path $DataDir 'catch-up.ico'
  if (Test-Path -LiteralPath $icon) { $s.IconLocation = "$icon,0" }
  $s.Save()
}

# An .ico file may simply hold a PNG after a short header.
function New-Icon {
  $png = [IO.File]::ReadAllBytes((Join-Path $InstallDir 'icons\icon128.png'))
  $head = [byte[]](0, 0, 1, 0, 1, 0, 128, 128, 0, 0, 1, 0, 32, 0) + [BitConverter]::GetBytes([int]$png.Length) + [BitConverter]::GetBytes([int]22)
  [IO.File]::WriteAllBytes((Join-Path $DataDir 'catch-up.ico'), [byte[]]($head + $png))
}

function Install-Updater {
  if ($PSCommandPath -ne $ScriptPath) { Copy-Item -LiteralPath $PSCommandPath -Destination $ScriptPath -Force }
  New-Icon
  # conhost --headless runs PowerShell without a black window flashing up.
  $run = '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $ScriptPath
  $places = Get-Places
  New-Shortcut $places.startup "$run -Auto" 'Checks for a new version of Catch-up when Windows starts'
  New-Shortcut $places.desktop $run 'Check for a new version of Catch-up and install it'
  New-Shortcut $places.menu $run 'Check for a new version of Catch-up and install it'
  $action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\conhost.exe') -Argument "$run -Auto" -WorkingDirectory $DataDir
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(30) -RepetitionInterval (New-TimeSpan -Hours 1)
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 90) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description 'Checks GitHub for a new version of Catch-up once an hour, and installs it when no browser window is open.' -Force | Out-Null
}

function Remove-Updater {
  Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
  foreach ($p in (Get-Places).Values) { if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force } }
  $status = Join-Path $InstallDir $StatusFile
  if (Test-Path -LiteralPath $status) { Remove-Item -LiteralPath $status -Force }
  Remove-Item -LiteralPath $DataDir -Recurse -Force
}

# ---------------------------------------------------------------- one run

function Update-CatchUp {
  $installed = Get-Installed
  $from = [string](Get-Field $installed 'version')
  Say 'Checking for a new version...'
  try { $latest = Get-Latest } catch {
    # Being offline is not a failed update. Catch-up shows when the last check that worked was.
    Write-Log "The check did not work: $($_.Exception.Message)"
    if ($Auto) { return 0 }
    throw "GitHub could not be asked for the newest version: $($_.Exception.Message)"
  }
  Set-Status @{ checkedAt = (Get-Now) }
  $version = [string]$latest.version
  if ([version]$version -ge [version]$from) { Update-Updater $latest } # an older release has an older updater
  if ([version]$version -le [version]$from) {
    Set-Status @{ ready = $null; asks = $null; failed = $null }
    if (-not $Auto) { Say-Last "You have the newest version, $from." } else { Write-Log "$from is the newest version." }
    return 0
  }
  # After a failure, only a newer version or the Update Catch-up shortcut tries again.
  if ($Auto -and (Get-Failed) -eq $version) { Write-Log "$version failed before, so it waits for Update Catch-up."; return 1 }

  $script:Trying = $version
  $files = Get-Package $latest $installed
  $asks = @(Get-NewAccess $installed (Read-Json (Join-Path $files 'manifest.json')))
  if ($asks.Count) {
    Set-Status @{ ready = $version; asks = $asks; failed = $null }
    if ($Auto) { Write-Log "$version asks for new access, so it waits for a yes: $($asks -join ', ')"; return 2 }
    if (-not (Ask "Version $version of Catch-up asks for access that yours does not have:`n`n$($asks -join "`n")`n`nInstall it?")) {
      Say-Last "Nothing was changed. You still have version $from."
      return 2
    }
  }
  $open = Test-BrowserOpen
  if ($open -or ($Auto -and -not (Test-WhenClosed))) {
    Set-Status @{ ready = $version; failed = $null }
    if ($Auto) {
      Say "Version $version is ready."
      $script:Waiting = (Test-WhenClosed)
      return 2
    }
    if (-not (Confirm-Off $version)) { Write-Log "$version stays ready."; return 2 }
  }
  Install-Package $files $from $version
  Set-Status @{ ready = $null; asks = $null; failed = $null }
  Write-Log "Updated from $from to $version."
  if (-not $Auto) { 
    if ($open) { Say-Last "Version $version is in.`n`nNow turn Catch-up on again. It opens by itself, and the top of Settings says $version.`n`nRefresh any lecture you have open." }
    else { Say-Last "Catch-up is now version $version.`n`nOpen it as usual. Your progress, PDFs and settings are as you left them." }
  }
  return 0
}

$script:Trying = $null
$script:Waiting = $false
$code = 1
$lock = New-Object System.Threading.Mutex($false, 'Local\CatchUpUpdater')
$mine = $false

# Ready, but a browser window is open. Look every ten seconds until there is none, without holding the lock, so that
# Update Catch-up works meanwhile. Returns once it is worth trying again, or gives up when the next check is due.
function Wait-ForClose {
  $end = (Get-Date).AddMinutes($WatchMinutes)
  while ((Get-Date) -lt $end) {
    if (-not (Test-BrowserOpen)) { return $true }
    Start-Sleep -Seconds 10
  }
  return $false
}

try {
  try { $mine = $lock.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $mine = $true }
  if (-not $mine) {
    if (-not $Auto) { Say-Last 'An update is already running. Give it a minute.' }
    exit 0
  }
  if (-not $Auto -and -not $Console) { Show-Window }
  if ($Setup) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    if (-not $InstallDir) { $InstallDir = Join-Path $PSScriptRoot '..\..\extension\dist' }
    if (-not (Test-Path -LiteralPath $InstallDir)) { throw "There is no copy of Catch-up in $InstallDir. Run npm run build once, load that folder in Edge, then set up updates again." }
    $InstallDir = (Resolve-Path -LiteralPath $InstallDir).ProviderPath
    [void](Get-Installed)
    Set-Config $InstallDir (Test-WhenClosed)
    if ($null -ne $script:Tick) { $script:Tick.Visible = $true }
  } else {
    if (-not (Test-Path -LiteralPath $ConfigPath)) { throw 'Updates are not set up yet. Open the windows folder of Catch-up and double-click "Set up updates".' }
    $InstallDir = [string](Get-Field (Read-Json $ConfigPath) 'installDir')
  }
  if ($Remove) {
    if ($null -ne $script:Tick) { $script:Tick.Visible = $false }
    Remove-Updater
    Say-Last 'Automatic updates are off. Catch-up itself is still there, with everything in it.'
    $code = 0
  } else {
    if (Test-Path -LiteralPath $Journal) {
      Say 'The last update was cut off. Putting the version before it back...'
      Restore-Previous
    }
    if ($Setup) { Install-Updater; Write-Log "Set up for $InstallDir" }
    $code = Update-CatchUp
    while ($Auto -and $script:Waiting) {
      $script:Waiting = $false
      $lock.ReleaseMutex()
      $mine = $false
      if (-not (Wait-ForClose)) { break }
      try { $mine = $lock.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $mine = $true }
      if (-not $mine) { break } # Update Catch-up is doing it
      $code = Update-CatchUp
    }
  }
} catch {
  $why = $_.Exception.Message
  Write-Log "FAILED: $why  ($($_.InvocationInfo.PositionMessage -replace '\s+', ' '))"
  $still = ''
  try { $still = "`n`nYou still have version $(Get-Field (Get-Installed) 'version')." } catch { $still = '' }
  try { if ($script:Trying) { Set-Status @{ failed = @{ version = $script:Trying; message = $why; at = (Get-Now) } } } } catch { Write-Log 'The failure could not be noted for Catch-up.' }
  if ($Console) { Write-Host "Catch-up was not updated. $why$still" } else { Say-Last "Catch-up was not updated.`n`n$why$still" }
  $code = 1
} finally {
  if ($null -ne $script:Form) { $script:Form.Dispose() }
  if ($mine) { $lock.ReleaseMutex() }
  $lock.Dispose()
}
exit $code
