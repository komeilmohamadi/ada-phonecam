# Windows desktop preview 0.9.0

## Install

Run `Ada-PhoneCam-0.9.0-Setup-x64.exe`. Setup requests Windows administrator permission,
installs the application for all users and registers the bundled Ada PhoneCam DirectShow
camera in both registry views. Camera registration is part of installation, not an optional
checkbox. Existing foreign camera registrations are never silently overwritten.

The installer contains Electron, the locked production dependencies and the original pinned
UnityCapture DLLs. Node, Python, OBS, Unity Editor and a desktop browser are not prerequisites.
The Windows .NET Framework 4.x compiler builds the small bridge on first launch.

Open Ada PhoneCam from Start. Stop the old browser server first if it uses port 8443.
On first launch choose the old project folder to import its CA and trusted-phone hash, or
create a fresh installation. Migration copies only the fixed certificate/trust allowlist;
it does not delete or change the old installation. A fresh CA needs Android trust setup.
The phone still opens its LAN HTTPS address in Chrome and grants Start camera consent.

The built-in Studio uses a persistent app session. Themes, quality presets and feed rotation/
mirror preferences survive restart. Full device profiles remain in the phone browser at the
same origin, because only that device can confirm its lens and constraints. Save Profile and
Load Profile control the actual camera profile. Window dimensions and logs are under
`%APPDATA%\Ada PhoneCam`; the app menu can open that folder.

Installation registers the camera, but live output remains OFF until explicitly enabled in
Studio. This separates installed device availability from camera/microphone consent. Closing
the main Studio window quits the entire desktop app, including clean-feed windows. It closes
HTTPS/WebSocket connections and the managed sender. The phone releases camera/microphone
tracks and waits for an explicit Retry connection after the app is reopened. Saved pairing
and profiles are retained. Do not run the legacy server concurrently.

## Updates and removal

Use Ada PhoneCam > Check for updates to query only the official GitHub release API. It does
not poll in the background or silently execute downloaded code. The explicit release-page
button opens the official releases page; install the newer x64 setup after closing Ada.
Stable and preview releases are labelled on GitHub. User data is retained across upgrades.

Remove the application through Windows Apps & features. The uninstaller removes only the
recognized Ada-owned DirectShow filters. It preserves user settings and certificates, and
never removes OBS or an independent UnityCapture installation. Close camera clients first.
The original source checkout and its backups remain separate from the desktop installation.

## Security and current limits

- Renderer Node integration is disabled; context isolation and Chromium sandbox are enabled.
- The renderer can contact only the exact local HTTPS/WebSocket origin. The private local
  certificate is verified against the current leaf and the installation CA; global certificate
  validation is not disabled and no system trust store is changed by the app.
- External navigation, extra popups, desktop capture and microphone permission are denied.
  Only the local clean-feed window is allowed. Phone media permissions remain explicit.
- Setup runs registration under UAC; normal camera delivery runs as the current user.
- This release has no Authenticode publisher signature. Do not present it as a signed release.
- DirectShow is not a Windows 10 PnP/AVStream camera. Device Manager and Windows Camera parity
  with DroidCam remains unimplemented. Windows 10 requires a separately developed and properly
  signed driver, WDK builds and real camera-client validation. The Windows 11 virtual camera
  API starts at build 22000. No test-signing or disabled security is a release solution.
- No sustained 4K60, sub-100 ms end-to-end latency or universal camera-client compatibility claim.

## Reproduce the build

On Windows x64 with Node 24 or newer:

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd test
npm.cmd run format:check
npm.cmd run dist:win
```

`prepare-desktop.mjs` downloads the pinned original filters and checks SHA-256 before packaging.
`electron-builder` creates the x64 NSIS installer under `work/dist`. Dependency versions and
integrities are locked. Build artifacts, downloaded DLLs, runtime files, keys and bundles are
ignored by Git. The protected Ada Upgrader remains unchanged.

For a native bridge protocol test (close real camera clients first):

```powershell
powershell.exe -noprofile -executionpolicy bypass -file .\scripts\Verify-CameraBridge.ps1
```

For a synthetic WebRTC browser test: `node scripts/browser-smoke.mjs`, then open
`http://localhost:8787`. This test uses a generated canvas/audio stream, not a physical camera.
