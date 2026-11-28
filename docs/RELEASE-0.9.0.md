# 0.9.0 Stage 8 desktop preview

This release integrates the previously local UPG-008 sources and the playback recovery work,
then adds a Windows desktop application and installer. It is not a stable 1.0 release.

## Corrections

- Attach each incoming stream once; keep audio/video track events from reloading playback.
  Support streamless tracks, ignore stale play promises, distinguish AbortError, autoplay
  permission failure and decoder failure. Retry interrupted playback automatically.
- Guard negotiation/ICE work by current peer epoch. Preserve temporary pairing during Studio
  refresh without weakening explicit revoke. Bound signaling retries and expose Retry connection.
- Keep the working camera alive if a lens acquisition fails. Discard late permission results
  after Stop. Fall back visibly for an unavailable saved codec or known missing lens.
- Keep quality drafts across capability refreshes, match command responses to request IDs,
  preserve edited numeric fields and avoid changing capture orientation on bitrate changes.
- Show a live brightness histogram, explicit QR expiry, keyboard focus and mobile layout.
- Make output opt-in, report setup/helper/upload states separately, verify helper source and
  binary markers, acknowledge real helper readiness, expire a closed Studio lease and black
  stale frames. Require updated helper setup after 0.8.0.
- Add the MIT license and retain third-party filter notices. The desktop installer includes
  verified filters and installs the DirectShow camera; PnP driver support is still absent.

## Verified on 2026-11-28

Host: Windows 10 Enterprise x64; Node.js 24.21.0. The old 0.8.0 source suite passed 55 tests.
The first commit's independent source snapshot passed syntax checks and 60 tests.
Final suite results and installer build evidence are recorded in the delivery report.

Real Chromium 158 browser synthetic media test passed with native uploads off, with 30
720p RGBA uploads on, and with streamless tracks after a new peer connection. Frames decoded
were 33, 47 and 33 respectively in the captured run. This was real WebRTC, not mocked RTP.

The user confirmed Android preview and Studio playback. Studio measurements then showed
1920 x 1080, 30 FPS, VP8, approximately 9.36-12.19 Mbps, zero dropped frames in the observed
intervals. RTT samples were 5-15 ms; this is network RTT, not camera-to-display latency.
With Windows output enabled, helper state was running and local frame uploads were accepted;
Studio continued playing. The /view clean feed played the same 1080p stream. No console
errors were observed during those checks. A quality draft of 13 Mbps survived Refresh camera
list and was restored to 12 without applying a camera change.

Desktop/mobile Studio layout was inspected in dark/light themes; 390px viewport had no
horizontal overflow. Actual Android control layout and every hardware capability were not
exhaustively tested. The observed phone exposes four camera IDs and a maximum 30 FPS for
its active lens, so the 60 FPS default remains a target, not a confirmed device capability.

The real Windows C# bridge compiled and passed a shared-memory receiver test of readiness,
RGBA transfer, row inversion, opaque black on EOF and clean process exit. Both installed
filter DLLs matched pinned upstream Git blob IDs and SHA-256. This protocol test is not a
DirectShow client playback or Windows Camera/PnP test.

## Remaining release gates

- Signed Windows 10 AVStream/PnP driver and Windows Camera/Device Manager parity.
- Installer/uninstaller on a clean second Windows PC, publisher signing, all target camera apps.
- Long sessions, all Android lenses/controls/codecs, microphone routing, Wi-Fi interruption,
  thermal behavior, OBS recording and measured camera-to-display latency.
- The original gray-screen bug was not captured with a before/after browser trace. The
  playback races are reproduced by regression tests; the corrected real phone path works,
  but no unsupported claim is made that the exact original trigger was proved.

## Desktop packaging regression

The initial installed build stalled while loading the certificate library: electron-builder
omitted its deduplicated ASN.1 peer dependencies. Running beside the source checkout hid the
missing packages through parent-directory resolution. The required schema and ASN.1 runtime
are now explicit pinned production dependencies. The after-pack hook rejects an archive if
any non-optional production package from the lockfile is absent.

The corrected application was launched from `C:\Program Files\Ada PhoneCam`, using isolated
user settings and port 9443. It created its local CA, started HTTPS, loaded the built-in Studio
and exited cleanly (`desktop-smoke.json`: loaded true, Electron 45.5.0, Node 24.22.3).
The installed smoke does not exercise an Android camera or a DirectShow consumer.

Final source checks: JavaScript syntax/English checks passed; 64/64 Node tests passed;
formatting passed. The production dependency audit reported zero known vulnerabilities.
Development/build dependencies reported six moderate advisories; they are not shipped as
application production modules. Real phone and native protocol evidence is described above.

First-run camera setup was also tested through a Node parent with an inherited PowerShell 7
module path. Windows PowerShell could not find Get-FileHash in that environment. Managed setup
now loads only the built-in modules from its own PSHOME; the same child-process setup then
compiled the bridge and wrote a valid marker successfully.

## Upgrade repair under validation

A camera client retained the 64-bit filter DLL after unregistration, causing the previous
uninstaller to abort on file deletion. Updates now retain the existing camera registration.
Explicit removal verifies ownership and unregisters both filters, while a locked verified DLL
is retained with a clear close-clients/restart message. The repaired removal script completed
on the affected host. The revised NSIS installation still requires a final installed upgrade test.
The Windows CI formatting failure is addressed by pinning CJS checkout line endings to LF.
The corrected checkout files passed Prettier locally. Final tests in the source test directory
passed 64/64. These follow-up changes are included in the authorized third maintenance commit;
the two previously published commits are preserved.

Closing the main Studio window now quits the entire desktop app, including clean-feed
windows. Signaling closes with code 1001; the phone releases media tracks and waits for
explicit reconnection. Regression tests verify shutdown closes WebSocket clients and stops
phone capture. The final packaged application loaded Studio and exited in an isolated
Windows smoke test; its listening port was closed afterward. README includes creator support
links for YouTube, Kick and Twitch.
