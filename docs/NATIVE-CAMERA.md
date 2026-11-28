# Integrated Windows camera (preview)

Ada PhoneCam now installs and starts its optional DirectShow camera automatically. This is still a
user-mode compatibility backend, not an Ada-owned signed kernel driver. Windows 10 Camera and some
Media Foundation clients may not enumerate it. No OBS, Unity Editor, Python, NumPy or pyvirtualcam
installation is needed for the managed path. The registered filter is named `Ada PhoneCam`.

## Install and use

- The first `Start.bat` after this upgrade offers automatic camera setup if it is not already
  installed or deferred. `Install.bat` also includes setup. Approve the Windows administrator prompt
  for filter registration. If setup fails or is declined, WebRTC remains usable. To retry later,
  stop the server and run `Native-Camera.cmd Install`.
- Windows x64 and the built-in .NET Framework 4.x compiler are required. Internet is required only
  for the first download of the pinned upstream filter binaries. Setup verifies the Git blob IDs
  before registration and keeps the DLLs under Program Files. It refuses existing conflicting
  UnityCapture registrations or an old Ada alias rather than replacing them.
- If the old OBS alias was actually registered, remove it using `Virtual-Camera.cmd Remove` as
  Administrator first. If an independent UnityCapture installation is in use, do not remove it
  without reviewing its other uses. Stop any legacy Python camera helper before starting Ada.
- `Start.bat` starts the local server and its managed helper. Pair the phone and explicitly start
  its camera. The Windows camera output checkbox in Studio is enabled by default; turn it off to
  keep the video in Studio only. No separate helper terminal is required.
- In a DirectShow-compatible application, select `Ada PhoneCam`. Close/reopen the target application
  after installing. `Native-Camera.cmd Status` inspects registrations; actual video and Windows
  Camera enumeration must be tested on the target Windows PC.
- `Stop.bat` stops the managed helper with the server. To uninstall the camera, first stop the server
  and close applications using the camera, then run `Native-Camera.cmd Remove` and approve the UAC
  prompt. This does not remove the phone pairing, saved profiles, server or OBS.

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
