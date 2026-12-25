"use strict";

const { execFile } = require("node:child_process");
const path = require("node:path");

// Keep scripts fixed. PowerShell and AppleScript read the message as data.
const windowsNotice = `
$ErrorActionPreference = 'Stop'
if (-not [Environment]::UserInteractive -or [Diagnostics.Process]::GetCurrentProcess().SessionId -eq 0) { exit 1 }
Add-Type -AssemblyName System.Windows.Forms
$icon = New-Object System.Windows.Forms.NotifyIcon
try {
  $icon.Icon = [Drawing.SystemIcons]::Information
  $icon.Visible = $true
  $icon.ShowBalloonTip(3000, $env:MAESTRO_NOTICE_TITLE, $env:MAESTRO_NOTICE_BODY, [Windows.Forms.ToolTipIcon]::Info)
  Start-Sleep -Milliseconds 750
} finally { $icon.Dispose() }
`;
const macNotice = 'display notification (system attribute "MAESTRO_NOTICE_BODY") with title (system attribute "MAESTRO_NOTICE_TITLE")';

// Completion notices are best effort. A missing utility must not change the
// mission's exit status or prompt a headless user to configure a desktop.
async function notify({ title, message, sound } = {}, {
  platform = process.platform, env = process.env, interactive = process.stdout.isTTY, run = execFile
} = {}) {
  if (!interactive || env.CI || env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY || /^services$/i.test(env.SESSIONNAME)) return false;
  if (![title, message].every(value => typeof value === "string" && value && !value.includes("\0"))) return false;
  const allowed = ["PATH", "HOME", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS",
    "LANG", "LC_ALL", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "WSL_INTEROP"];
  const childEnv = Object.fromEntries(allowed.filter(key => env[key]).map(key => [key, env[key]]));
  const dispatch = (file, args) => new Promise(resolve => {
    const options = { shell: false, windowsHide: true, timeout: 3000, maxBuffer: 65536, env: childEnv };
    run(file, args, options, error => resolve(!error));
  }).catch(() => false);

  const wsl = platform === "linux" && Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP);
  if (platform === "darwin" || platform === "win32" || wsl) {
    childEnv.MAESTRO_NOTICE_TITLE = title;
    childEnv.MAESTRO_NOTICE_BODY = message;
    if (platform === "darwin") return dispatch("/usr/bin/osascript", ["-e", macNotice + (sound ? ' sound name "Glass"' : "")]);
    if (wsl) childEnv.WSLENV = "MAESTRO_NOTICE_TITLE:MAESTRO_NOTICE_BODY";
    const command = wsl ? "powershell.exe" : path.win32.join(env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    return dispatch(command, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", windowsNotice]);
  }
  if (!env.DISPLAY && !env.WAYLAND_DISPLAY) return false;
  const hint = sound ? "string:sound-name:message-new-instant" : "boolean:suppress-sound:true";
  return dispatch("notify-send", ["--hint=" + hint, "--", title, message]);
}

module.exports = { notify };
