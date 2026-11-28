# Ada PhoneCam

## Support AdaBreta

Enjoy Ada PhoneCam? Support the creator by subscribing, following, and watching the streams.

### [YouTube — @AdaBreta](https://www.youtube.com/@AdaBreta) · [Kick — AdaBreta](https://kick.com/adabreta) · [Twitch — AdaBreta](https://www.twitch.tv/adabreta)

---

Turn an Android phone into a high-quality webcam for OBS over a local network.

**Current release: stage 8 integration preview (0.9.0).** Includes the HTTPS foundation, QR pairing with optional remembered phone, a phone capture page, direct WebRTC video with optional microphone audio, capability-driven remote camera controls, and configurable video quality targets. Open `/studio` through localhost on the computer. See [streaming setup and validation limits](docs/STREAMING.md) and [camera controls](docs/CAMERA-CONTROLS.md). Real Android playback and physical camera changes remain required device tests. See [quality and latency](docs/QUALITY.md). Open the clean feed from the studio for OBS Window Capture; see [OBS setup](docs/OBS.md). Direct OBS Browser Source is not supported by this shared-stream path. See [monitoring and recovery](docs/STABILITY.md) and the [experimental named Windows camera bridge](docs/VIRTUAL-CAMERA.md), which requires OBS. Stage 7 adds [themes and saved presets](docs/INTERFACE.md) and an [experimental OBS-independent camera path](docs/NATIVE-CAMERA.md) using an external DirectShow filter. The maintenance updates add [camera tuning and LAN diagnostics](docs/CAMERA-TUNING.md) and [remembered phones and full profiles](docs/REMEMBERED-PHONE.md). The 0.9.0 preview includes [optional Windows camera setup](docs/NATIVE-CAMERA.md), with no separately installed Python or OBS. The DirectShow backend does not provide Windows 10 PnP compatibility.

See [0.9.0 changes and validation](docs/RELEASE-0.9.0.md) before upgrading. This remains a Stage 8 preview.

## Windows desktop application

Download the x64 installer from [GitHub Releases](https://github.com/komeilmohamadi/ada-phonecam/releases).
It bundles the desktop runtime and verified DirectShow filters, registers Ada PhoneCam during setup,
and adds Start Menu / desktop shortcuts and a Windows uninstaller. No separate browser, Node.js,
OBS, Python or Unity installation is required on the PC. The phone still uses Android Chrome.

See [desktop installation, migration and updates](docs/DESKTOP.md). The current installer is an
unsigned Stage 8 preview, not a signed Windows 10 PnP camera driver. Read the limitations before
sharing it as a production release.

## Requirements

- Windows 10 x64 or newer; Node.js 24 or newer and npm.
- Chrome or another current browser on the computer.
- A private LAN connection for accessing the dashboard from other devices.
- Internet access for the initial Node.js and npm dependency installation. The installed application runs without Internet access and uses no CDN, cloud service, analytics, or external fonts.

## Quick start on Windows

1. Download or clone this repository into a directory you own.
2. Run `Install.bat`. It installs the locked npm dependencies and creates a CA unique to this installation. If Node.js is missing, it attempts to install Node.js LTS with `winget`; Windows may request elevation. If `winget` is unavailable, install [Node.js](https://nodejs.org/en/download) manually and run the installer again.
3. In PowerShell, trust the public CA certificate for your Windows account:

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\Trust-Certificate.ps1"
   ```

4. Run `Start.bat`. Optional camera setup is a separate explicit action: `native-camera.cmd install`. Windows output starts disabled. The server starts in the background and opens `https://localhost:8443`. Restart the browser if it does not yet recognize the trusted certificate.
5. Use the dashboard to see the LAN addresses and download the public CA certificate. Follow [HTTPS setup](docs/HTTPS.md) before connecting an Android phone.
6. Run `Stop.bat` to stop only this installation's server.

The setup dashboard contains live server data. It does not request camera or microphone access in stage 1. Certificate trust and firewall rules are explicit setup steps, not changes made silently by the installer.

## Allow LAN access through Windows Firewall

If another device cannot connect, verify that the Windows network profile is **Private**. In an elevated PowerShell window, run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\scripts\Configure-Firewall.ps1"
```

This creates an inbound TCP rule for the configured HTTPS port and Node.js executable, scoped to the local subnet on private profiles. To remove it, run the same command with `-Remove`. No router port forwarding is needed. Future WebRTC media traffic may require additional browser firewall permissions; this rule covers stage 1 HTTPS only.

## Configuration

Defaults live in `config.json`. Create an ignored `config.local.json` to override any value:

```json
{
  "port": 8443,
  "preferredAddress": "192.168.1.105",
  "openBrowser": true
}
```

Use an address actually assigned to this computer. The example address above must be replaced with your own. Restart after changing configuration; update the firewall rule if the port changed.

| Setting              | Default   | Meaning                                                                    |
| -------------------- | --------- | -------------------------------------------------------------------------- |
| `host`               | `0.0.0.0` | Listen on IPv4 interfaces. Use `127.0.0.1` for computer-only access.       |
| `port`               | `8443`    | HTTPS port, from 1024 to 65535.                                            |
| `preferredAddress`   | `null`    | Override automatic selection with an assigned private IPv4 address.        |
| `openBrowser`        | `true`    | Open the dashboard after a successful start.                               |
| `networkPollSeconds` | `15`      | Refresh network discovery and certificate coverage every 5 to 300 seconds. |

`ADA_PORT`, `ADA_HOST`, and `ADA_NO_OPEN=1` override their respective settings for command-line use. Adapter selection favors named Ethernet and Wi-Fi interfaces over common virtual/tunnel names. This is a heuristic, not a route or Internet connectivity probe. All private IPv4 adapters are listed so you can choose an address that your phone can reach. A missing preferred address falls back to an available adapter and raises a notice.

When a new local address appears, the server reissues its certificate with the existing CA and reloads the TLS context. New connections use the updated certificate. Move to the new URL if your network address changed; no new CA installation is required.

## Development

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run setup
npm.cmd run dev
```

`npm.cmd run dev` runs in the foreground without opening a browser. Use Ctrl+C to stop. `npm start` and `npm stop` use the same background lifecycle as the batch files.

```powershell
npm.cmd run check
npm.cmd run format:check
npm.cmd test
npm.cmd audit
```

Tests cover real TLS requests, certificate trust and renewal, configuration validation, IP selection, host checks, and authenticated local shutdown. See [validation notes](docs/VALIDATION.md) for completed checks and remaining device verification.

## Project structure

```text
src/          HTTPS server, network discovery, certificates, and lifecycle
public/       Local setup dashboard; no build step or remote assets
scripts/      Installation, launch, certificate trust, and firewall tools
test/         Node.js test runner integration tests
docs/         HTTPS setup, architecture, roadmap, and validation notes
runtime/      Generated certificates, process state, and server log (ignored)
```

`runtime/server.log` records startup and server errors. `runtime/server.json` holds the current server's PID and a random local control secret. Stopping uses a TLS-verified, authenticated loopback request and never kills arbitrary Node.js processes. A stale state file from a dead process is recovered on the next start. If the file is damaged or its PID has been reused, confirm this installation is stopped before removing only `runtime/server.json`.

## Security boundary

The server accepts loopback and RFC 1918 private IPv4 clients, validates the HTTP Host header, serves only explicitly listed assets, and does not provide general filesystem access. These address checks do not prove that a device is authorized or physically on your LAN. Use a trusted private network and the scoped firewall rule. The setup dashboard and public CA download are readable by allowed local clients. Private keys and the shutdown secret are never served. The shutdown endpoint also requires loopback access and rejects browser-origin requests. The studio requires a localhost connection; phones need a valid one-use pairing token before exchanging signaling messages.

Keep the project in your own Windows user directory or another directory with equivalent access controls. Do not share `runtime/`, `ca.key`, `server.key`, or backups of these private keys. Only `ada-phonecam-ca.crt` is intended for transfer. Generated keys, local configuration, dependencies, and logs are excluded from Git.

## Scope and next stages

See the [eight-stage roadmap](docs/ROADMAP.md) and [architecture](docs/ARCHITECTURE.md). All application text, source comments, documentation, and commit messages are in English. No camera quality, frame rate, end-to-end latency, OBS compatibility, or long-session stability claim has been verified in stage 1.

Ada PhoneCam is free to use, modify and redistribute under the [MIT license](LICENSE). Third-party components retain their own licenses; see [notices](docs/THIRD-PARTY-NOTICES.md).
