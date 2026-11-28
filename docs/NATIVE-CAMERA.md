# Integrated Windows camera (preview)

Ada PhoneCam includes an explicitly installed, opt-in DirectShow camera. This is still a
user-mode compatibility backend, not an Ada-owned signed kernel driver. Windows 10 Camera and some
Media Foundation clients may not enumerate it. No OBS, Unity Editor, Python, NumPy or pyvirtualcam
installation is needed for the managed path. The registered filter is named `Ada PhoneCam`.

## Install and use

1. Stop the server with `stop.bat`. Run `native-camera.cmd install` to compile the
   helper locally and request UAC for the pinned filter. No Unity, OBS or Python
   installation is needed. The first filter download needs Internet access.
2. Re-run this command after upgrading from 0.8.0. Version 2 setup markers verify
   both the helper executable and source SHA-256; an old marker will not start an
   outdated helper. `native-camera.cmd status` distinguishes files and integrity.
3. Run `start.bat`, pair the phone and explicitly press Start camera on the phone.
   Confirm Studio playback with Windows output OFF first. Then enable Windows
   camera output in Studio. Setup, helper readiness, frame acceptance and actual
   camera-client delivery are separate states. The helper acknowledges readiness
   after checking its registered backend and obtaining its single-instance mutex.
4. Select Ada PhoneCam in a DirectShow-compatible client. The native target is
   720p at up to 30 FPS, video only. Windows Camera/Device Manager compatibility
   is not provided by this backend.
5. Disabling output stops the helper. Closing or losing Studio expires its lease
   within six seconds; stale input becomes black within 500 ms while running.
   Server stop also closes the helper. No native frames are uploaded by default.
6. To remove: stop Ada, close camera clients, run `native-camera.cmd remove` and
   approve UAC. Only recognized Ada-owned registrations/files are removed.
   Phone trust, profiles, HTTPS and OBS remain available.

Setup refuses conflicting UnityCapture registrations and the old OBS-backed Ada
alias. With the user's consent, `virtual-camera.cmd remove` removes only that
owned alias; then retry native setup. Do not remove another UnityCapture installation
without reviewing its users. Setup never silently migrates a conflicting backend.

Both upstream Git blob IDs and SHA-256 are checked before registration/removal:

| File                     | SHA-256                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| UnityCaptureFilter64.dll | `72812f5363d8ecb45632253f8c8c888844b1b62e27616f3c8cc21064ccde25e5` |
| UnityCaptureFilter32.dll | `aa3ebdf03dea7f3aab3dd7b724751f49ed71672256b57c6a19aa6809cabf30ba` |

The DLLs stay under Program Files; the normal server/helper run without elevation.
The installer checks for reparse points and foreign registrations. License text
is retained in [third-party notices](THIRD-PARTY-NOTICES.md).

## Architecture and limits

Studio provides live RGBA frames to the existing loopback-only native endpoint. The server owns a
short-lived reader session and sends at most one pending fixed-size frame through a pipe to the Ada
C# bridge, compiled locally using the Windows .NET Framework compiler. The bridge communicates with
UnityCapture using its shared-memory protocol, including the required bottom-up row order. Missing
or stale frames are replaced with opaque black; the filter has a finite stale timeout and may show
its own fallback pattern if the helper stops. The current camera target remains 1280 x 720 at up to
30 FPS, video only, regardless of the WebRTC input target. Real frame rate and latency need Windows
measurement. The browser must stay open to receive the phone stream. The separate legacy Python
sender source remains for reference, but is not used by normal setup or start.

The automatic installation does not provide a signed AVStream/PnP driver. Microsoft documents
MFCreateVirtualCamera as available from Windows build 22000. A full Windows 10 system camera requires
native driver development, WDK compilation, compatible signed binaries, and Windows hardware tests.
Do not disable Secure Boot or signature enforcement to install this preview.

## Third-party filter

The DirectShow filter is UnityCapture by Bernhard Schelling, based on UnityCam by Yamen Saraiji.
Upstream source: <https://github.com/schellingb/UnityCapture/tree/3ed54c325e0ad71afcf4f246c07e5e17b3d7f2d2>.
The filter is MIT licensed according to upstream documentation; the Unity plugin uses the zlib
license. Ada does not redistribute the binaries in this update; the installer downloads the original
pinned DLLs. The C# sender implements the published shared-memory protocol, not the Unity plugin.

Microsoft references:

- <https://learn.microsoft.com/en-us/windows/win32/api/mfvirtualcamera/nf-mfvirtualcamera-mfcreatevirtualcamera>
- <https://learn.microsoft.com/en-us/windows-hardware/drivers/stream/windows-10-technical-preview-camera-drivers-design-guide>
- <https://learn.microsoft.com/en-us/windows-hardware/drivers/install/kernel-mode-code-signing-requirements--windows-vista-and-later->
