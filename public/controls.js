import {
  isPhone,
  getMedia,
  capture,
  stopMedia,
  send,
  getQuality,
  changeQuality,
  startWithProfile,
} from './stream.js';
import { profiles, resolutions } from './quality.js';
import { listedCameras, lowNoiseTarget, orientedTargets } from './camera-tuning.js';
import { loadPreset, presetSlots, savePreset } from './preferences.js';
import { readFullProfile, saveFullProfile } from './full-profile.js';
import {
  numericControls,
  modeControls,
  controlSupported,
  applyCameraControl,
  formatControlNumber,
  incrementControlNumber,
  parseControlNumber,
} from './camera-controls.js';
const container = document.getElementById('controls');
let responseTimer;
let pendingRequest = null;
let pendingName = null;
let qualityDraft = null;
let draftCamera = null;
let latest = null,
  commands = Promise.resolve(),
  busy = false;
const names = {
  width: 'Width',
  height: 'Height',
  frameRate: 'Frame rate',
  zoom: 'Zoom',
  focusDistance: 'Focus distance',
  focusMode: 'Focus mode',
  exposureMode: 'Exposure mode',
  exposureCompensation: 'Exposure compensation',
  exposureTime: 'Exposure time',
  iso: 'ISO',
  whiteBalanceMode: 'White balance',
  colorTemperature: 'Color temperature',
  brightness: 'Brightness',
  contrast: 'Contrast',
  saturation: 'Saturation',
  sharpness: 'Sharpness',
  torch: 'Torch',
};
let phoneSelector;
function updatePhoneSelector(devices, active) {
  if (!phoneSelector) return;
  phoneSelector.replaceChildren(...devices.map((d) => new Option(d.label, d.id)));
  phoneSelector.value = active ?? '';
  phoneSelector.disabled = devices.length < 2;
}
async function report() {
  const media = getMedia(),
    track = media?.getVideoTracks()[0];
  if (!track) {
    updatePhoneSelector([], '');
    send({ type: 'capabilities', camera: null });
    return;
  }
  const devices = listedCameras(
    await navigator.mediaDevices.enumerateDevices(),
    track.getSettings(),
    track.label,
  );
  if (track !== getMedia()?.getVideoTracks()[0]) return;
  updatePhoneSelector(devices, track.getSettings().deviceId);
  send({
    type: 'capabilities',
    camera: {
      id: track.id,
      capabilities: track.getCapabilities?.() ?? {},
      settings: track.getSettings(),
      quality: getQuality(),
      devices,
      audio: media.getAudioTracks().length > 0,
      microphone: media.getAudioTracks().some((t) => t.enabled),
      profileSaved: Boolean(readFullProfile()),
    },
  });
}
async function execute(m) {
  const media = getMedia(),
    track = media?.getVideoTracks()[0];
  try {
    if (!track || track.id !== m.cameraId)
      throw new Error('Camera session changed. Wait for updated controls.');
    let message = 'Updated.';
    if (m.name === 'quality') {
      message = await changeQuality(m.value);
    } else if (m.name === 'saveFullProfile') {
      saveFullProfile(
        localStorage,
        track,
        getQuality().target,
        media.getAudioTracks().some((t) => t.enabled),
      );
      message = 'Full camera profile saved on the phone.';
      document.getElementById('use-profile').checked = true;
      localStorage.setItem('ada-phonecam.restore-profile.v1', '1');
    } else if (m.name === 'loadFullProfile') {
      message = await startWithProfile();
    } else if (m.name === 'refreshDevices') {
      message = 'Camera list refreshed from the browser.';
    } else if (m.name === 'deviceId') {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!devices.some((d) => d.kind === 'videoinput' && d.deviceId === m.value))
        throw new Error('Camera is unavailable.');
      const s = track.getSettings();
      await capture(
        {
          deviceId: { exact: m.value },
          ...orientedTargets(getQuality().target, s),
        },
        media.getAudioTracks().some((t) => t.enabled),
      );
      message = 'Camera switched. Check the actual capture settings.';
    } else if (m.name === 'microphone') {
      if (typeof m.value !== 'boolean' || !media.getAudioTracks().length)
        throw new Error('Enable microphone capture on the phone first.');
      media.getAudioTracks().forEach((t) => {
        t.enabled = m.value;
      });
    } else if (m.name === 'stop') {
      stopMedia();
      message = 'Camera stopped.';
    } else {
      const result = await applyCameraControl(track, m.name, m.value);
      const actual =
        typeof result.actual === 'number'
          ? formatControlNumber(result.actual, m.name) || 'not reported'
          : (result.actual ?? 'not reported');
      message = result.verified
        ? 'Camera confirmed the requested value.'
        : `Requested value was not confirmed. Actual: ${actual}.`;
    }
    send({ type: 'control-result', requestId: m.requestId, ok: true, message });
  } catch (error) {
    send({
      type: 'control-result',
      requestId: m.requestId,
      ok: false,
      message: `${error.name}: ${error.message}`,
    });
  }
  await report();
}
function command(name, value) {
  if (!latest || busy) return;
  busy = true;
  container.querySelectorAll('input,select,button').forEach((el) => {
    el.disabled = true;
  });
  pendingRequest = crypto.randomUUID();
  pendingName = name;
  send({ type: 'control', cameraId: latest.id, requestId: pendingRequest, name, value });
  clearTimeout(responseTimer);
  responseTimer = setTimeout(() => {
    pendingRequest = null;
    pendingName = null;
    render(latest);
    document.getElementById('status').textContent =
      'Camera did not acknowledge the change. Check the phone before retrying.';
  }, 12000);
}
function numericField(name, cap, actual, supported) {
  const group = document.createElement('div');
  group.className = 'numeric-control';
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.id = `camera-number-${name}`;
  label.htmlFor = input.id;
  label.textContent = name === 'zoom' ? 'Zoom (x)' : names[name];
  input.type = 'number';
  input.className = 'camera-number';
  input.step = 'any';
  input.disabled = !supported;
  const shown = formatControlNumber(actual, name);
  input.value = shown;
  input.placeholder = supported ? 'Not reported' : 'Unavailable';
  const note = document.createElement('output');
  note.textContent = supported
    ? `Range: ${formatControlNumber(cap.min, name)} to ${formatControlNumber(cap.max, name)}`
    : 'Not exposed by this camera/browser';
  input.title = shown ? `Actual: ${shown}` : 'Actual value not reported';
  function request(value) {
    input.value = formatControlNumber(value, name);
    command(name, value);
  }
  function fail(error) {
    input.value = shown;
    document.getElementById('status').textContent = error.message;
  }
  input.onchange = () => {
    if (busy || !supported || input.value === shown) return;
    try {
      request(parseControlNumber(name, cap, input.value));
    } catch (error) {
      fail(error);
    }
  };
  function step(direction) {
    if (busy || !supported) return;
    try {
      const current = input.value === shown ? actual : parseControlNumber(name, cap, input.value);
      request(incrementControlNumber(name, cap, current, direction));
    } catch (error) {
      fail(error);
    }
  }
  input.onkeydown = (event) => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    step(event.key === 'ArrowUp' ? 1 : -1);
  };
  const row = document.createElement('div');
  row.className = 'numeric-step-row';
  const minus = document.createElement('button');
  const plus = document.createElement('button');
  for (const [button, direction, title] of [
    [minus, -1, 'Decrease'],
    [plus, 1, 'Increase'],
  ]) {
    button.type = 'button';
    button.textContent = direction === 1 ? '+' : '-';
    button.setAttribute('aria-label', `${title} ${names[name]}`);
    button.disabled = !supported;
    button.onclick = () => step(direction);
  }
  row.append(minus, input, plus);
  group.append(label, row, note);
  container.append(group);
}
function render(camera) {
  if (camera && pendingRequest) {
    latest = camera;
    return;
  }
  const focused = document.activeElement;
  const editing =
    camera?.id === latest?.id && focused?.classList.contains('camera-number')
      ? { id: focused.id, value: focused.value }
      : null;
  if (camera?.id !== draftCamera) {
    qualityDraft = null;
    draftCamera = camera?.id;
  }
  clearTimeout(responseTimer);
  latest = camera;
  busy = false;
  container.replaceChildren();
  const summary = document.createElement('p');
  if (!camera) {
    pendingRequest = null;
    pendingName = null;
    summary.textContent = 'Start the phone camera to see supported controls.';
    container.append(summary);
    return;
  }
  const s = camera.settings;
  summary.textContent = `Actual capture: ${s.width ?? '?'} × ${s.height ?? '?'} at ${formatControlNumber(s.frameRate, 'frameRate') || '?'} FPS. Receive quality may differ.`;
  container.append(summary);
  function field(title, input) {
    const label = document.createElement('label');
    label.append(document.createTextNode(title), input);
    container.append(label);
  }
  if (camera.quality?.target) {
    const q = qualityDraft ?? camera.quality.target;
    const select = (entries, selected) => {
      const el = document.createElement('select');
      for (const [value, title] of entries) el.add(new Option(title, value));
      el.value = String(selected);
      return el;
    };
    const profile = select(
      Object.entries(profiles).map(([key, p]) => [key, p.label]),
      q.profile,
    );
    const resolution = select(
      Object.keys(resolutions).map((v) => [v, v === '2160' ? '4K UHD' : `${v}p`]),
      q.resolution,
    );
    const fps = select(
      [
        [30, '30 FPS'],
        [60, '60 FPS'],
      ],
      q.fps,
    );
    const bitrate = document.createElement('input');
    bitrate.type = 'number';
    bitrate.min = '1';
    bitrate.max = '150';
    bitrate.step = 'any';
    let bitrateTarget;
    const setBitrate = (value) => {
      bitrateTarget = value;
      bitrate.value = formatControlNumber(value);
    };
    setBitrate(q.bitrate);
    const codec = select(
      [['auto', 'Automatic'], ...camera.quality.codecs.map((c) => [c, c])],
      q.codec,
    );
    codec.disabled = camera.quality.codecs.length === 0;
    profile.onchange = () => {
      setBitrate(profiles[profile.value].bitrate);
    };
    field('Performance profile', profile);
    field('Resolution target', resolution);
    const orientation = select(
      [
        ['keep', 'Keep current orientation'],
        ['landscape', 'Landscape'],
        ['portrait', 'Portrait'],
      ],
      qualityDraft?.orientation ?? 'keep',
    );
    field('Capture orientation (requested)', orientation);
    field('Frame rate target', fps);
    field('Video bitrate limit (Mbps)', bitrate);
    field('Preferred codec (negotiated)', codec);
    const qualityValue = () => ({
      profile: profile.value,
      resolution: Number(resolution.value),
      fps: Number(fps.value),
      bitrate:
        bitrate.value === formatControlNumber(bitrateTarget)
          ? bitrateTarget
          : Number(bitrate.value),
      codec: codec.value,
    });
    const rememberDraft = () => {
      qualityDraft = { ...qualityValue(), orientation: orientation.value };
    };
    for (const input of [profile, resolution, fps, bitrate, codec, orientation]) {
      input.addEventListener('change', rememberDraft);
      input.addEventListener('input', rememberDraft);
    }
    const apply = document.createElement('button');
    apply.textContent = 'Apply quality targets';
    apply.onclick = () => {
      if (!bitrate.checkValidity() || !bitrate.value) {
        bitrate.reportValidity();
        return;
      }
      command('quality', { ...qualityValue(), orientation: orientation.value });
    };
    container.append(apply);
    const lowNoise = document.createElement('button');
    lowNoise.textContent = 'Load Low Noise preset';
    lowNoise.onclick = () => {
      const suggested = lowNoiseTarget(Number(resolution.value));
      profile.value = suggested.profile;
      fps.value = String(suggested.fps);
      setBitrate(suggested.bitrate);
      rememberDraft();
      document.getElementById('status').textContent =
        'Low Noise targets loaded. Add light and press Apply.';
    };
    container.append(lowNoise);
    const preset = document.createElement('div');
    preset.className = 'preset-actions';
    const slot = select(
      presetSlots.map((v) => [v, `Preset ${v}`]),
      '1',
    );
    slot.setAttribute('aria-label', 'Quality preset slot');
    const save = document.createElement('button');
    save.textContent = 'Save quality preset';
    const load = document.createElement('button');
    load.textContent = 'Load quality preset';
    const note = document.createElement('p');
    note.setAttribute('role', 'status');
    note.textContent = 'Saved locally. Loading does not change the camera until Apply is pressed.';
    save.onclick = () => {
      try {
        savePreset(localStorage, slot.value, qualityValue(), camera.quality.codecs);
        note.textContent = `Preset ${slot.value} saved.`;
      } catch (error) {
        note.textContent = error.message;
      }
    };
    load.onclick = () => {
      try {
        const saved = loadPreset(localStorage, slot.value, camera.quality.codecs);
        profile.value = saved.profile;
        resolution.value = String(saved.resolution);
        fps.value = String(saved.fps);
        setBitrate(saved.bitrate);
        codec.value = saved.codec;
        rememberDraft();
        note.textContent = 'Preset loaded. Press Apply quality targets to request it.';
      } catch (error) {
        note.textContent = error.message;
      }
    };
    preset.append(slot, save, load, note);
    container.append(preset);
    const qualityNote = document.createElement('p');
    qualityNote.textContent = `Targets are not guaranteed. ${camera.quality.senderStatus} ${camera.quality.codecStatus}`;
    container.append(qualityNote);
  }
  const full = document.createElement('div');
  full.className = 'preset-actions';
  const saveFull = document.createElement('button');
  saveFull.textContent = 'Save Profile';
  saveFull.onclick = () => command('saveFullProfile', true);
  const loadFull = document.createElement('button');
  loadFull.textContent = 'Load Profile';
  loadFull.disabled = !camera.profileSaved;
  loadFull.onclick = () => command('loadFullProfile', true);
  const fullNote = document.createElement('p');
  fullNote.textContent = camera.profileSaved
    ? 'Full profile saved on the phone. Start Camera restores it when enabled.'
    : 'Save the applied camera, quality and image settings on this phone.';
  full.append(saveFull, loadFull, fullNote);
  container.append(full);
  const devices = document.createElement('select');
  for (const device of camera.devices) {
    const option = new Option(device.label, device.id);
    option.selected = device.id === s.deviceId;
    devices.add(option);
  }
  devices.disabled = camera.devices.length < 2;
  devices.onchange = () => command('deviceId', devices.value);
  field(`Camera / lens (${camera.devices.length} exposed by browser)`, devices);
  const refresh = document.createElement('button');
  refresh.textContent = 'Refresh camera list';
  refresh.onclick = () => command('refreshDevices', true);
  container.append(refresh);
  for (const name of [...numericControls, ...modeControls, 'torch']) {
    const cap = camera.capabilities[name],
      supported = controlSupported(camera.capabilities, name);
    if (numericControls.includes(name)) {
      numericField(name, cap, s[name], supported);
      continue;
    }
    let input;
    if (modeControls.includes(name)) {
      input = document.createElement('select');
      for (const v of supported ? cap : ['Unavailable']) input.add(new Option(v, v));
      input.value = s[name] ?? input.value;
    } else {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = Boolean(s[name]);
    }
    input.disabled = !supported;
    input.title = supported
      ? `Actual: ${s[name] ?? 'not reported'}`
      : 'Not exposed by this camera/browser';
    input.onchange = () => command(name, name === 'torch' ? input.checked : input.value);
    field(names[name], input);
  }
  const mic = document.createElement('input');
  mic.type = 'checkbox';
  mic.checked = camera.microphone;
  mic.disabled = !camera.audio;
  mic.onchange = () => command('microphone', mic.checked);
  field('Microphone (requires phone consent)', mic);
  const stop = document.createElement('button');
  stop.textContent = 'Stop phone camera';
  stop.onclick = () => command('stop', true);
  container.append(stop);
  if (editing) {
    const input = document.getElementById(editing.id);
    if (input && !input.disabled) {
      input.value = editing.value;
      input.focus({ preventScroll: true });
    }
  }
}
if (isPhone) {
  phoneSelector = document.createElement('select');
  phoneSelector.disabled = true;
  const lensLabel = document.createElement('label');
  lensLabel.append('Camera / lens (after Start camera)', phoneSelector);
  document.getElementById('capture').append(lensLabel);
  phoneSelector.onchange = () => {
    const track = getMedia()?.getVideoTracks()[0];
    if (!track) return;
    const selected = phoneSelector.value;
    phoneSelector.disabled = true;
    commands = commands
      .then(() =>
        execute({
          cameraId: track.id,
          name: 'deviceId',
          value: selected,
          requestId: crypto.randomUUID(),
        }),
      )
      .catch(() => report().catch(() => {}));
  };
  navigator.mediaDevices?.addEventListener('devicechange', () => report().catch(() => {}));
  window.addEventListener('capturechange', () => {
    report().catch(() => {});
  });
  window.addEventListener('signalmessage', (event) => {
    if (event.detail.type === 'control')
      commands = commands
        .then(() => execute(event.detail))
        .catch((error) => send({ type: 'error', message: error.message }));
  });
} else {
  render(null);
  window.addEventListener('signalmessage', (event) => {
    const m = event.detail;
    if (m.type === 'capabilities') render(m.camera);
    if (m.type === 'control-result' && m.requestId === pendingRequest) {
      if (m.ok && ['quality', 'loadFullProfile'].includes(pendingName)) qualityDraft = null;
      pendingRequest = null;
      pendingName = null;
      clearTimeout(responseTimer);
      render(latest);
      busy = false;
      document.getElementById('status').textContent = m.message;
    }
    if (['left', 'stopped', 'pairing'].includes(m.type)) render(null);
  });
}

window.addEventListener('pagehide', () => {
  clearTimeout(responseTimer);
  pendingRequest = null;
});
