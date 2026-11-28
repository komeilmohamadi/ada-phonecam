const { app, BrowserWindow, Menu, dialog, session, shell } = require('electron');
const { readFileSync, existsSync, mkdirSync, appendFileSync } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

app.setName('Ada PhoneCam');
app.enableSandbox();
const smoke = process.argv.includes('--smoke-test');
const dataArgument = process.argv.find((value) => value.startsWith('--data-directory='));
if (dataArgument && (!app.isPackaged || smoke))
  app.setPath('userData', path.resolve(dataArgument.split('=').slice(1).join('=')));
let mainWindow,
  application,
  closing = false;
const windowSettings = path.join(app.getPath('userData'), 'window.json');
const dataDir = path.join(app.getPath('userData'), 'runtime');
const setupDir = app.isPackaged
  ? path.join(process.resourcesPath, 'camera-setup')
  : path.join(__dirname, '..', 'scripts');
const source = path.join(setupDir, 'AdaCameraBridge.cs');
mkdirSync(dataDir, { recursive: true });
appendFileSync(
  path.join(dataDir, 'startup.log'),
  `${new Date().toISOString()} Desktop entry loaded.\n`,
);
const trace = (message) =>
  appendFileSync(path.join(dataDir, 'startup.log'), `${new Date().toISOString()} ${message}\n`);
let port = 8443;
const log = (message) =>
  fs
    .appendFile(path.join(dataDir, 'desktop.log'), `${new Date().toISOString()} ${message}\n`)
    .catch(() => {});

async function migrate() {
  if (existsSync(path.join(dataDir, 'certs', 'ca.key')) || smoke) return;
  const choice = await dialog.showMessageBox({
    type: 'question',
    title: 'Ada PhoneCam setup',
    message: 'Use an existing Ada PhoneCam installation?',
    detail:
      'Import its local certificate and trusted phone to preserve pairing. Stop the previous server first. Camera profiles stay on the phone. No files are uploaded.',
    buttons: ['Choose existing installation', 'Create a new installation'],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  const folder = await dialog.showOpenDialog({
    title: 'Select the existing Ada PhoneCam folder',
    properties: ['openDirectory'],
  });
  if (folder.canceled) return;
  const previous = path.join(folder.filePaths[0], 'runtime');
  if (
    !existsSync(path.join(previous, 'certs', 'ca.key')) ||
    !existsSync(path.join(previous, 'certs', 'ada-phonecam-ca.crt'))
  )
    throw Error('The selected folder does not contain an Ada certificate authority.');
  if (existsSync(path.join(previous, 'server.json')))
    throw Error('Stop the previous installation before importing it.');
  // Import a fixed allowlist, never executable files or arbitrary configuration.
  const files = [
    'certs/ca.key',
    'certs/ada-phonecam-ca.crt',
    'certs/server.key',
    'certs/server.crt',
    'trusted-phone.json',
  ];
  for (const relative of files) {
    const from = path.join(previous, relative);
    if (!existsSync(from)) continue;
    const stat = await fs.lstat(from);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536)
      throw Error('Invalid migration file.');
    const to = path.join(dataDir, relative);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to, 1);
  }
}

async function setupCamera() {
  const { managedSetup } = require('../src/managed-camera.mjs');
  if (
    managedSetup({
      executable: path.join(dataDir, 'native-camera', 'AdaCameraBridge.exe'),
      marker: path.join(dataDir, 'native-camera', 'installed.json'),
      source,
    })
  )
    return;
  await new Promise((resolve, reject) => {
    const powershell = path.join(
      process.env.WINDIR,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const child = spawn(
      powershell,
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        path.join(setupDir, 'Managed-Camera.ps1'),
        '-Action',
        'Install',
        '-DataDirectory',
        dataDir,
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let output = '';
    child.stdout.on('data', (chunk) => {
      output = (output + chunk).slice(-4096);
    });
    child.stderr.on('data', (chunk) => {
      output = (output + chunk).slice(-4096);
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(Error(`Camera setup failed: ${output}`)),
    );
  });
}

async function updates() {
  try {
    const response = await fetch(
      'https://api.github.com/repos/komeilmohamadi/ada-phonecam/releases?per_page=1',
      { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(10000) },
    );
    if (response.status === 404)
      return dialog.showMessageBox(mainWindow, {
        message: 'No published update is available yet.',
      });
    if (!response.ok) throw Error(`Release service returned ${response.status}`);
    const releases = await response.json();
    const release = releases[0];
    if (!release)
      return dialog.showMessageBox(mainWindow, {
        message: 'No published update is available yet.',
      });
    const version = String(release.tag_name ?? '').replace(/^v/, '');
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Unexpected release version.');
    const decision = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      message: `Installed: ${app.getVersion()} | Latest published: ${version}`,
      detail:
        'Updates are explicit. Download the installer from the project release page; saved settings remain in your Windows account. Preview releases are marked on the release page.',
      buttons: ['Close', 'Open official releases'],
      defaultId: 0,
    });
    if (decision.response === 1)
      await shell.openExternal('https://github.com/komeilmohamadi/ada-phonecam/releases');
  } catch (error) {
    dialog.showErrorBox('Update check failed', error.message);
  }
}

async function start() {
  trace('Loading server modules.');

  const { createApplication } = require('../src/app.mjs');
  trace('Server modules loaded.');
  const { loadConfig, projectRoot } = require('../src/config.mjs');
  const { localNavigation, verifyLocalCertificate } = require('./security.mjs');
  await fs.mkdir(dataDir, { recursive: true });
  await migrate();
  // The installer registers the camera for all users. Compile this user's bridge once.
  if (!smoke) await setupCamera();
  const config = await loadConfig(
    projectRoot,
    { ...process.env, ADA_NO_OPEN: '1' },
    path.join(app.getPath('userData'), 'config.local.json'),
  );
  port = config.port;
  application = await createApplication({
    config,
    dataDir,
    instanceId: randomUUID(),
    shutdownToken: randomBytes(32).toString('hex'),
    managedCamera: true,
    cameraSource: source,
    log,
    onShutdown: () => app.quit(),
  });
  await application.listen();
  const origin = `https://localhost:${port}`;
  const persistent = session.fromPartition('persist:ada-studio');
  persistent.setCertificateVerifyProc((request, callback) => {
    try {
      callback(
        verifyLocalCertificate(
          request.hostname,
          request.certificate.data,
          readFileSync(path.join(dataDir, 'certs', 'server.crt')),
          readFileSync(path.join(dataDir, 'certs', 'ada-phonecam-ca.crt')),
        )
          ? 0
          : -202,
      );
    } catch {
      callback(-202);
    }
  });
  persistent.setPermissionRequestHandler((_web, permission, callback, details) => {
    callback(permission === 'fullscreen' && details.requestingUrl?.startsWith(origin + '/'));
  });
  persistent.setPermissionCheckHandler(() => false);
  persistent.webRequest.onBeforeRequest((details, callback) => {
    const allowed =
      details.url.startsWith(origin + '/') ||
      details.url.startsWith(`wss://localhost:${port}/`) ||
      details.url.startsWith('data:') ||
      details.url.startsWith(`blob:${origin}/`);
    callback({ cancel: !allowed });
  });
  const preferences = {
    session: persistent,
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    backgroundThrottling: false,
  };
  let bounds = {};
  try {
    const saved = JSON.parse(readFileSync(windowSettings));
    bounds = {
      width: Math.max(700, Math.min(2400, Number(saved.width) || 1280)),
      height: Math.max(600, Math.min(1600, Number(saved.height) || 900)),
    };
  } catch {}
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    ...bounds,
    minWidth: 700,
    minHeight: 600,
    show: !smoke,
    title: 'Ada PhoneCam',
    backgroundColor: '#101723',
    webPreferences: preferences,
  });
  // Closing Studio ends the entire session, including any clean-feed windows.
  mainWindow.on('closed', () => app.quit());
  mainWindow.on('close', () => {
    fs.writeFile(windowSettings, JSON.stringify(mainWindow.getNormalBounds())).catch(() => {});
  });
  const protect = (contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!localNavigation(url, port)) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) =>
      url === origin + '/view'
        ? {
            action: 'allow',
            overrideBrowserWindowOptions: { width: 960, height: 540, webPreferences: preferences },
          }
        : { action: 'deny' },
    );
  };
  protect(mainWindow.webContents);
  mainWindow.webContents.on('did-create-window', (child) => protect(child.webContents));
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Ada PhoneCam',
        submenu: [
          { label: 'Camera studio', click: () => mainWindow.loadURL(origin + '/studio') },
          { label: 'Network and phone setup', click: () => mainWindow.loadURL(origin + '/') },
          { type: 'separator' },
          {
            label: 'Open settings and logs folder',
            click: () => shell.openPath(app.getPath('userData')),
          },
          { label: 'Check for updates', click: updates },
          {
            label: 'About Ada PhoneCam',
            click: () =>
              dialog.showMessageBox(mainWindow, {
                message: `Ada PhoneCam ${app.getVersion()} - Stage 8 preview`,
                detail:
                  'Free to use under the MIT license. Phone capture stays on your LAN. The bundled DirectShow camera is not a Windows 10 PnP/AVStream driver.',
              }),
          },
          { role: 'quit' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { role: 'togglefullscreen' },
        ],
      },
    ]),
  );
  await mainWindow.loadURL(origin + '/studio');
  log(`Desktop ${app.getVersion()} ready at ${origin}. Windows camera output starts off.`);
  if (smoke) {
    await fs.writeFile(
      path.join(dataDir, 'desktop-smoke.json'),
      JSON.stringify(
        {
          version: app.getVersion(),
          url: mainWindow.webContents.getURL(),
          node: process.versions.node,
          electron: process.versions.electron,
          loaded: true,
        },
        null,
        2,
      ),
    );
    app.quit();
  }
}

trace('Acquiring application instance lock.');
if (!app.requestSingleInstanceLock()) app.quit();
else {
  trace('Application instance lock acquired. Waiting for desktop runtime.');
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.show();
    mainWindow?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (event) => {
    if (closing) return;
    event.preventDefault();
    closing = true;
    Promise.resolve(application?.close())
      .catch((error) => log(error.message))
      .finally(() => app.quit());
  });
  app
    .whenReady()
    .then(() => {
      trace('Desktop runtime ready.');
      return start();
    })
    .catch((error) => {
      log(error.message);
      dialog.showErrorBox(
        'Ada PhoneCam could not start',
        `${error.message}\nClose any previous Ada server using port ${port} and retry.`,
      );
      app.quit();
    });
}
