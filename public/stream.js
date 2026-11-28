import { createPlayback } from './playback.js';
import {
  availableCodecs,
  configureReceiver,
  configureSender,
  defaultQuality,
  preferCodec,
  setHint,
  validateQuality,
  videoStats,
} from './quality.js';
import { signalRetryDelay } from './monitor.js';
import { orientedTargets, qualityConstraints } from './camera-tuning.js';
import { addLanProbe, receiveLanProbe, resetLanProbe } from './lan-probe.js';
import { installDiagnostics } from './diagnostics.js';
import { readFullProfile, restoreProfileControls, profileConstraints } from './full-profile.js';

const phone = location.pathname === '/phone';
const $ = (id) => document.getElementById(id);
let token = location.hash.slice(1);
const trustKey = 'ada-phonecam.trusted.v1';
const restoreKey = 'ada-phonecam.restore-profile.v1';
let pairingExpires = 0;
let remembered = '';
try {
  if (phone && !token) remembered = localStorage.getItem(trustKey) ?? '';
} catch {
  // Private or blocked storage requires a new pairing code.
}
let hasSavedPhone = false;
let captureGeneration = 0;
history.replaceState(null, '', location.pathname);
let ws,
  pc,
  media,
  epoch = '',
  queue = [],
  chain = Promise.resolve(),
  retry,
  closed = false,
  authenticated = false,
  retryAttempt = 0;
const status = (text) => {
  $('status').textContent = text;
};
const playbackStatus = $('playback-status');
const playback = createPlayback($('video'), (state, text) => {
  playbackStatus.textContent = text;
  playbackStatus.dataset.state = state;
  $('retry-playback').hidden = !['blocked', 'error'].includes(state);
});
$('retry-playback').onclick = () => playback.play();
export const send = (data) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
};
export const getMedia = () => media;
export const getPeer = () => pc;
export const isPhone = phone;
let quality = { ...defaultQuality },
  senderStatus = 'Waiting for negotiation',
  codecStatus = '';
let previousStats = null,
  statsBusy = false;
let senderQueue = Promise.resolve();
const metrics = document.createElement('p');
metrics.textContent = 'Waiting for WebRTC video statistics.';
metrics.setAttribute(
  'aria-label',
  phone ? 'Outgoing video statistics' : 'Incoming video statistics',
);
$('video').after(metrics);
export const getQuality = () => ({
  target: { ...quality },
  codecs:
    typeof globalThis.RTCRtpTransceiver?.prototype?.setCodecPreferences === 'function'
      ? availableCodecs()
      : [],
  senderStatus,
  codecStatus,
});
function tuneSender(current) {
  senderQueue = senderQueue.catch(() => {}).then(() => applySender(current));
  return senderQueue;
}
async function applySender(current) {
  if (!phone || current !== pc || !current?.remoteDescription) return;
  const target = quality;
  try {
    const result = await configureSender(
      current.getSenders().find((s) => s.track?.kind === 'video'),
      target,
    );
    if (current !== pc || target !== quality) return;
    senderStatus = `${result.confirmed ? 'Bitrate limit accepted' : 'Bitrate limit not confirmed'}; adaptation: ${result.policy}.`;
  } catch (error) {
    if (current !== pc || target !== quality) return;
    senderStatus = `Sender controls not applied: ${error.message}`;
  }
  window.dispatchEvent(new Event('capturechange'));
}
export async function changeQuality(value) {
  const next = validateQuality(value, getQuality().codecs);
  const track = media?.getVideoTracks()[0];
  if (!track || track.readyState !== 'live') throw new Error('Start the phone camera first.');
  const old = quality;
  const constraints = qualityConstraints(track, old, next, value.orientation ?? 'keep');
  if (constraints) await track.applyConstraints(constraints);
  if (track !== media?.getVideoTracks()[0]) throw new Error('Camera changed during the request.');
  quality = next;
  setHint(track, next.profile);
  if (!pc?.remoteDescription || next.codec !== old.codec || next.profile !== old.profile) {
    await offer();
    return 'Quality targets updated. Check actual statistics after renegotiation.';
  }
  await tuneSender(pc);
  return senderStatus;
}
async function refreshStats() {
  if (statsBusy || !pc || pc.connectionState !== 'connected') return;
  const current = pc;
  statsBusy = true;
  try {
    const report = await current.getStats();
    if (current !== pc || current.connectionState !== 'connected') return;
    const result = videoStats(report, phone ? 'outbound' : 'inbound', previousStats);
    previousStats = result.sample;
    const m = result.metrics;
    if (!m) {
      metrics.textContent = 'Waiting for video RTP statistics.';
      window.dispatchEvent(new Event('ada-stats-reset'));
      return;
    }
    window.dispatchEvent(
      new CustomEvent('ada-stats', {
        detail: { report, direction: phone ? 'outbound' : 'inbound', ...result },
      }),
    );
    const format = (v, digits = 0) => (v === null ? 'N/A' : v.toFixed(digits));
    metrics.textContent = `${phone ? 'Sending' : 'Receiving'}: ${format(m.width)} x ${format(m.height)} | ${format(m.fps, 1)} FPS | ${format(m.mbps, 2)} Mbps | ${m.codec ?? 'N/A'}${phone ? ` | Limit: ${m.limitation ?? 'N/A'} | ${senderStatus} ${codecStatus}` : ` | Dropped frames: ${format(m.dropped)}`}`;
  } catch {
    if (current === pc) {
      metrics.textContent = 'Video statistics unavailable.';
      window.dispatchEvent(new Event('ada-stats-reset'));
    }
  } finally {
    statsBusy = false;
  }
}
const statsTimer = setInterval(refreshStats, 1000);
function resetPeer() {
  if (pc) {
    pc.onconnectionstatechange = null;
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.ondatachannel = null;
    pc.close();
  }
  pc = null;
  previousStats = null;
  window.dispatchEvent(new Event('ada-stats-reset'));
  metrics.textContent = 'Waiting for WebRTC video statistics.';
  queue = [];
  epoch = '';
  if (!phone) playback.reset();
}
export function stopMedia() {
  captureGeneration++;
  media?.getTracks().forEach((t) => t.stop());
  media = null;
  resetPeer();
  $('video').srcObject = null;
  send({ type: 'stopped' });
  window.dispatchEvent(new Event('capturechange'));
}
function peer(id) {
  resetPeer();
  epoch = id;
  const current = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
  current.pendingCandidates = [];
  current.descriptionSent = false;
  pc = current;
  if (!phone) {
    current.ondatachannel = ({ channel }) => {
      receiveLanProbe(channel, (result) => {
        if (current === pc)
          window.dispatchEvent(new CustomEvent('ada-lan-result', { detail: result }));
      });
    };
  }
  current.onicecandidate = (event) => {
    if (current === pc && event.candidate) {
      const data = { type: 'candidate', candidate: event.candidate.toJSON(), epoch: id };
      if (current.descriptionSent) send(data);
      else current.pendingCandidates.push(data);
    }
  };
  current.ontrack = (event) => {
    if (current !== pc) return;
    if (!phone) playback.attach(event);
  };
  current.onconnectionstatechange = () => {
    if (current !== pc) return;
    status(`Media: ${current.connectionState}`);
    if (current.connectionState !== 'connected') {
      previousStats = null;
      window.dispatchEvent(new Event('ada-stats-reset'));
      metrics.textContent = `Media: ${current.connectionState}. No current video statistics.`;
    }
    if (current.connectionState === 'failed')
      status('Media connection failed. The phone may attempt bounded recovery.');
  };
  return current;
}
export async function offer() {
  if (!media || !authenticated || ws?.readyState !== WebSocket.OPEN) return;
  const current = peer(crypto.randomUUID());
  addLanProbe(current);
  senderStatus = 'Waiting for negotiation';
  codecStatus = '';
  media.getTracks().forEach((track) => {
    const sender = current.addTrack(track, media);
    if (track.kind === 'video') {
      setHint(track, quality.profile);
      try {
        preferCodec(
          current.getTransceivers().find((t) => t.sender === sender),
          quality.codec,
        );
      } catch (error) {
        codecStatus = `Codec preference not applied: ${error.message}`;
      }
    }
  });
  const description = await current.createOffer();
  if (current !== pc) return;
  await current.setLocalDescription(description);
  if (current !== pc) return;
  send({
    type: 'offer',
    description: current.localDescription.toJSON(),
    epoch,
    profile: quality.profile,
    codec: quality.codec,
  });
  current.descriptionSent = true;
  current.pendingCandidates.splice(0).forEach(send);
}
export async function recoverMedia(current) {
  if (
    !phone ||
    closed ||
    !authenticated ||
    ws?.readyState !== WebSocket.OPEN ||
    current !== pc ||
    !media?.getVideoTracks().some((track) => track.readyState === 'live') ||
    !['failed', 'disconnected', 'connecting', 'new'].includes(current.connectionState)
  ) {
    return false;
  }
  await offer();
  return true;
}
export async function capture(
  videoConstraints = {
    facingMode: { ideal: 'environment' },
    ...orientedTargets(quality, { width: innerWidth, height: innerHeight }),
  },
  microphoneEnabled = true,
  restored = null,
) {
  const generation = ++captureGeneration;
  const acquired = await navigator.mediaDevices.getUserMedia({
    video: videoConstraints,
    audio: $('audio').checked,
  });
  if (generation !== captureGeneration || ws?.readyState !== WebSocket.OPEN) {
    acquired.getTracks().forEach((t) => t.stop());
    throw new Error('Connection lost. Pair again before starting.');
  }
  const previousMedia = media;
  previousMedia?.getTracks().forEach((track) => {
    track.onended = null;
    track.stop();
  });
  resetPeer();
  send({ type: 'stopped' });
  media = acquired;
  media.getAudioTracks().forEach((track) => {
    track.enabled = microphoneEnabled;
  });
  $('video').srcObject = media;
  media.getVideoTracks()[0].onended = () => {
    stopMedia();
    status('Camera ended. Start it again on this phone.');
  };
  let restoredMessage = '';
  try {
    if (restored) {
      restoredMessage = await restoreProfileControls(media.getVideoTracks()[0], restored);
      if (generation !== captureGeneration) throw new Error('Camera session changed.');
    }
    await offer();
  } catch (error) {
    if (generation === captureGeneration) stopMedia();
    throw error;
  }
  window.dispatchEvent(new Event('capturechange'));
  return restoredMessage;
}
export async function startWithProfile() {
  const saved = readFullProfile();
  if (!saved) throw new Error('No saved camera profile.');
  const previous = quality;
  const codecs = getQuality().codecs;
  const codecMissing = saved.quality.codec !== 'auto' && !codecs.includes(saved.quality.codec);
  quality = validateQuality(
    { ...saved.quality, codec: codecMissing ? 'auto' : saved.quality.codec },
    codecs,
  );
  try {
    const constraints = profileConstraints(saved);
    const devices = await navigator.mediaDevices.enumerateDevices();
    const known = devices.filter((device) => device.kind === 'videoinput' && device.deviceId);
    const lensMissing =
      known.length > 0 && !known.some((device) => device.deviceId === saved.deviceId);
    if (lensMissing) {
      delete constraints.deviceId;
      constraints.facingMode = { ideal: 'environment' };
    }
    const result = await capture(constraints, saved.microphone, saved);
    return `${codecMissing ? 'Saved codec unavailable; using Automatic. ' : ''}${lensMissing ? 'Saved lens unavailable; using an available camera. ' : ''}${result}`;
  } catch (error) {
    quality = previous;
    throw error;
  }
}
function pair() {
  send({ type: 'pair', url: $('network').value, remember: $('remember-phone').checked });
}
function showTrusted(saved, urls = []) {
  hasSavedPhone = saved;
  $('trust-status').textContent = saved
    ? `Trusted phone saved. Reopen ${urls[0] ?? 'the same LAN address'} on that phone.`
    : 'No trusted phone saved.';
  if (urls.length && !$('network').options.length) {
    $('network').replaceChildren(...urls.map((url) => new Option(url, url)));
  }
}
async function message(m) {
  if (m.type === 'network-changed' && !phone && !m.paired && !hasSavedPhone) pair();
  if (m.type === 'trust-status' && !phone) showTrusted(m.saved, m.urls);
  if (m.type === 'authenticated') {
    authenticated = true;
    retryAttempt = 0;
    if (phone) {
      token = m.resume;
      remembered = m.remembered ?? '';
      let stored = true;
      try {
        if (remembered) localStorage.setItem(trustKey, remembered);
        else localStorage.removeItem(trustKey);
      } catch {
        stored = false;
      }
      // Remember the user's explicit restore choice, including the saved torch state.
      try {
        $('use-profile').checked =
          Boolean(readFullProfile()) && localStorage.getItem(restoreKey) === '1';
      } catch {
        $('use-profile').checked = false;
      }
      resetLanProbe();
      $('start').disabled = false;
      status(
        stored
          ? 'Paired. Press Start camera to grant camera access.'
          : 'Paired, but browser storage is unavailable. A new QR may be needed after refresh.',
      );
    } else {
      showTrusted(m.saved, m.urls);
      status(m.saved ? 'Waiting for trusted phone.' : 'Studio ready. Create a pairing code.');
      if (!m.saved && !m.resumable) pair();
      else {
        $('link').textContent = m.saved
          ? 'Open the saved LAN address on your phone.'
          : 'Waiting for the previously paired phone to reconnect.';
        $('link').removeAttribute('href');
        $('qr').hidden = true;
      }
    }
  } else if (m.type === 'pairing') {
    resetPeer();
    window.dispatchEvent(new Event('ada-lan-reset'));
    $('qr').hidden = !m.qr;
    if (m.qr) $('qr').src = m.qr;
    $('link').textContent = m.link ?? 'No LAN interface found';
    if (m.link) $('link').href = m.link;
    else $('link').removeAttribute('href');
    pairingExpires = m.expires;
    $('expiry').textContent = `Expires at ${new Date(m.expires).toLocaleTimeString('en-GB')}`;
    $('network').replaceChildren(
      ...m.urls.map((url) => {
        const option = document.createElement('option');
        option.value = url;
        option.textContent = url;
        option.selected = m.link?.startsWith(url + '/');
        return option;
      }),
    );
  } else if (m.type === 'paired') {
    window.dispatchEvent(new Event('ada-lan-reset'));
    $('qr').hidden = true;
    pairingExpires = 0;
    $('expiry').textContent = '';
    $('link').removeAttribute('href');
    $('link').textContent = 'Phone paired';
    status('Phone paired. Waiting for camera.');
  } else if (m.type === 'offer' && !phone) {
    const current = peer(m.epoch);
    await current.setRemoteDescription(m.description);
    if (current !== pc) return;
    for (const transceiver of current.getTransceivers()) {
      if (transceiver.receiver.track?.kind !== 'video') continue;
      configureReceiver(transceiver.receiver, m.profile);
      if (['H264', 'VP8', 'VP9', 'AV1'].includes(m.codec)) {
        try {
          preferCodec(transceiver, m.codec);
        } catch {
          // The receiver may negotiate a different supported codec.
        }
      }
    }
    const answer = await current.createAnswer();
    if (current !== pc) return;
    await current.setLocalDescription(answer);
    if (current !== pc) return;
    send({ type: 'answer', description: current.localDescription.toJSON(), epoch });
    current.descriptionSent = true;
    current.pendingCandidates.splice(0).forEach(send);
  } else if (m.type === 'answer' && phone && m.epoch === epoch && pc) {
    const current = pc;
    await current.setRemoteDescription(m.description);
    if (current !== pc) return;
    const pending = queue.splice(0);
    for (const candidate of pending) {
      if (current !== pc) return;
      await current.addIceCandidate(candidate);
    }
    await tuneSender(current);
  } else if (m.type === 'candidate' && m.epoch === epoch && pc) {
    if (pc.remoteDescription) await pc.addIceCandidate(m.candidate);
    else queue.push(m.candidate);
  } else if (m.type === 'stop' && phone) {
    stopMedia();
    status('Camera stopped by computer.');
  } else if (['left', 'stopped'].includes(m.type)) {
    resetPeer();
    if (m.type === 'left') window.dispatchEvent(new Event('ada-lan-reset'));
    status('Camera disconnected or stopped.');
  } else if (m.type === 'error') status(m.message);
  window.dispatchEvent(new CustomEvent('signalmessage', { detail: m }));
}
function connect() {
  if (closed) return;
  authenticated = false;
  const socket = new WebSocket(`wss://${location.host}/signal`);
  ws = socket;
  socket.onopen = () => {
    if (socket === ws && !closed)
      send({ type: 'hello', role: phone ? 'phone' : 'controller', token, remembered });
  };
  socket.onmessage = (event) => {
    chain = chain
      .then(() => {
        if (socket === ws && !closed && socket.readyState === WebSocket.OPEN)
          return message(JSON.parse(event.data));
      })
      .catch((error) => {
        if (socket === ws && !closed && socket.readyState === WebSocket.OPEN) status(error.message);
      });
  };
  socket.onclose = (event) => {
    if (socket !== ws) return;
    authenticated = false;
    window.dispatchEvent(new CustomEvent('signalmessage', { detail: { type: 'left' } }));
    stopMedia();
    $('start').disabled = true;
    if (event.code === 1001) {
      status('Desktop app closed. Camera stopped. Reopen the app, then Retry connection.');
      $('retry-connection').hidden = false;
    } else if (phone && [4001, 4003].includes(event.code)) {
      token = '';
      if (remembered) {
        try {
          localStorage.removeItem(trustKey);
        } catch {
          // Storage may be unavailable.
        }
      }
      remembered = '';
      status('Pairing expired or revoked. Scan a new QR code.');
    } else status(event.reason || 'Signaling disconnected. Reconnecting...');
    if (!closed && ![1001, 4001, 4003, 4008].includes(event.code)) {
      if (retryAttempt < 8) retry = setTimeout(connect, signalRetryDelay(retryAttempt++));
      else {
        status('Reconnect limit reached. Check the server, then Retry connection.');
        $('retry-connection').hidden = false;
      }
    }
  };
  socket.onerror = () => {
    if (socket === ws && !closed)
      status('Cannot connect. Check HTTPS trust and use localhost for the computer studio.');
  };
}
if (!phone) installDiagnostics($('video'));
$('title').textContent = phone ? 'Your phone camera' : 'Camera studio';
$('pairing').hidden = phone;
$('capture').hidden = !phone;
$('sound').hidden = phone;
playbackStatus.hidden = phone;
$('retry-connection').onclick = () => {
  if (ws?.readyState === WebSocket.OPEN) return;
  clearTimeout(retry);
  retryAttempt = 0;
  $('retry-connection').hidden = true;
  connect();
};
$('use-profile').onchange = () => {
  try {
    localStorage.setItem(restoreKey, $('use-profile').checked ? '1' : '0');
  } catch {
    status('Profile restore choice could not be saved in this browser.');
  }
};
$('pair').onclick = pair;
$('network').onchange = pair;
$('remember-phone').onchange = pair;
$('revoke').onclick = () => {
  resetPeer();
  send({ type: 'revoke' });
  pair();
};
$('start').onclick = async () => {
  $('start').disabled = true;
  try {
    if ($('use-profile').checked) status(await startWithProfile());
    else await capture();
  } catch (error) {
    status(`${error.name}: ${error.message}`);
  } finally {
    $('start').disabled = !authenticated;
  }
};
$('stop').onclick = () => {
  stopMedia();
  status('Camera stopped.');
};
$('sound').onclick = () => {
  $('video').muted = !$('video').muted;
  $('sound').textContent = $('video').muted ? 'Enable monitor audio' : 'Mute monitor audio';
  void playback.play();
};
const expiryTimer = setInterval(() => {
  if (phone || !pairingExpires) return;
  const seconds = Math.max(0, Math.ceil((pairingExpires - Date.now()) / 1000));
  $('expiry').textContent = seconds
    ? `Pairing code expires in ${seconds}s.`
    : 'Pairing code expired. Create a new code.';
  if (!seconds) {
    pairingExpires = 0;
    $('qr').hidden = true;
    $('link').removeAttribute('href');
  }
}, 1000);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});
window.addEventListener('pagehide', () => {
  clearInterval(expiryTimer);
  closed = true;
  clearTimeout(retry);
  clearInterval(statsTimer);
  stopMedia();
  ws?.close();
  playback.dispose();
});
if (!phone && location.hostname !== 'localhost')
  status('Open the studio using https://localhost on the computer.');
else if (phone && !token && !remembered)
  status('Scan a fresh pairing QR code from the computer studio.');
else if (!window.isSecureContext) status('Trust the local CA before using the camera.');
else connect();
