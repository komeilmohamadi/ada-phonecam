import { getPeer, isPhone } from './stream.js';
import { selectLiveStream } from './feed.js';

if (!isPhone && location.hostname === 'localhost' && location.pathname === '/studio') {
  const $ = (id) => document.getElementById(id);
  const video = $('video');
  const toggle = $('native-enabled');
  const status = $('native-status');
  $('native-camera').hidden = false;
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  let busy = false;
  let lastTime = -1;
  let nextProbe = 0;
  let ready = false;
  let closed = false;
  let leaseAt = 0;
  let generation = 0;
  const request = (url, options = {}) =>
    fetch(url, { ...options, signal: AbortSignal.timeout(3000) });
  async function setupStatus() {
    try {
      const response = await request('/api/native-camera/status', { method: 'POST', headers });
      if (!response.ok) throw new Error('Status unavailable');
      const state = await response.json();
      $('native-setup-status').textContent =
        `${state.installed ? 'Setup files present' : 'Setup required: run native-camera.cmd install'} | Helper: ${state.phase}. DirectShow; camera-client delivery unverified.${state.error ? ` ${state.error}` : ''}`;
    } catch {
      $('native-setup-status').textContent = 'Camera setup status unavailable.';
    }
  }
  const headers = { 'X-Ada-Frame': '1' };
  function clear() {
    lastTime = -1;
    ready = false;
    nextProbe = 0;
    fetch('/api/native-camera/frame', { method: 'DELETE', headers, keepalive: true }).catch(
      () => {},
    );
  }
  toggle.addEventListener('change', () => {
    generation++;
    leaseAt = 0;
    clear();
    if (!toggle.checked)
      request('/api/native-camera/output', { method: 'DELETE', headers })
        .then(setupStatus)
        .catch(() => {});
    status.textContent = toggle.checked
      ? 'Waiting for the native camera helper.'
      : 'Output disabled.';
  });
  async function tick() {
    if (closed || busy || !toggle.checked) return;
    const epoch = generation;
    if (performance.now() >= leaseAt) {
      busy = true;
      leaseAt = performance.now() + 1500;
      try {
        await request('/api/native-camera/output', { method: 'POST', headers });
        await setupStatus();
      } catch {
        status.textContent = 'Cannot start Windows camera helper. Retrying.';
      } finally {
        busy = false;
      }
      if (epoch !== generation || closed || !toggle.checked) return;
    }
    if (!selectLiveStream(video.srcObject, getPeer()?.connectionState) || video.readyState < 2) {
      if (lastTime !== -1) clear();
      status.textContent = 'Waiting for live phone video.';
      return;
    }
    if (!ctx) {
      status.textContent = 'Frame access is unavailable in this browser.';
      return;
    }
    busy = true;
    try {
      if (!ready) {
        if (performance.now() < nextProbe) return;
        nextProbe = performance.now() + 1000;
        ready =
          (await request('/api/native-camera/ready', { method: 'POST', headers })).status === 204;
        if (!ready) {
          status.textContent =
            'Managed camera helper unavailable. Stop Ada and run Native-Camera.cmd Install if setup was deferred.';
          return;
        }
      }
      if (epoch !== generation || closed || !toggle.checked || video.currentTime === lastTime)
        return;
      const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
      const w = video.videoWidth * scale;
      const h = video.videoHeight * scale;
      if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(video, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
      lastTime = video.currentTime;
      const frame = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const response = await request('/api/native-camera/frame', {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/octet-stream' },
        body: frame,
      });
      if (epoch !== generation || closed || !toggle.checked) {
        clear();
        return;
      }
      ready = response.status === 204;
      if (!ready) lastTime = -1;
      status.textContent = ready
        ? 'Ada PhoneCam: sending local 720p frames. Confirm video in the target camera application.'
        : 'Native helper is not ready. Retrying.';
    } catch {
      ready = false;
      status.textContent = 'Local camera bridge unavailable. Retrying.';
    } finally {
      busy = false;
    }
  }
  setupStatus();
  const timer = setInterval(tick, 1000 / 30);
  window.addEventListener('pagehide', () => {
    closed = true;
    clearInterval(timer);
    if (toggle.checked) {
      clear();
      fetch('/api/native-camera/output', { method: 'DELETE', headers, keepalive: true }).catch(
        () => {},
      );
    }
  });
}
