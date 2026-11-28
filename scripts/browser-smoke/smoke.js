import { createPlayback } from '/playback.js';
const video = document.getElementById('video');
const result = document.getElementById('result');
const statuses = [];
const playback = createPlayback(video, (state, text) => statuses.push({ state, text }));
const canvas = document.createElement('canvas');
canvas.width = 1280;
canvas.height = 720;
const ctx = canvas.getContext('2d', { willReadFrequently: true });
let frame = 0;
const timer = setInterval(() => {
  ctx.fillStyle = frame++ % 2 ? '#264ca0' : '#216940';
  ctx.fillRect(0, 0, 1280, 720);
  ctx.fillStyle = 'white';
  ctx.font = '50px sans-serif';
  ctx.fillText(`Ada test frame ${frame}`, 80, 150);
}, 33);
const source = canvas.captureStream(30);
const audio = new AudioContext();
const oscillator = audio.createOscillator();
const destination = audio.createMediaStreamDestination();
oscillator.connect(destination);
oscillator.start();
source.addTrack(destination.stream.getAudioTracks()[0]);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let peers = [];
async function session(label, nativeOutput, streamless) {
  playback.reset();
  const sender = new RTCPeerConnection({ iceServers: [] });
  const receiver = new RTCPeerConnection({ iceServers: [] });
  peers = [sender, receiver];
  const pending = new Map(peers.map((peer) => [peer, []]));
  for (const [from, to] of [
    [sender, receiver],
    [receiver, sender],
  ]) {
    from.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      if (to.remoteDescription) to.addIceCandidate(candidate).catch(() => {});
      else pending.get(to).push(candidate);
    };
  }
  receiver.ontrack = (event) =>
    playback.attach(streamless ? { track: event.track, streams: [] } : event);
  for (const track of source.getTracks()) sender.addTrack(track, source);
  await sender.setLocalDescription(await sender.createOffer());
  await receiver.setRemoteDescription(sender.localDescription);
  for (const candidate of pending.get(receiver)) await receiver.addIceCandidate(candidate);
  await receiver.setLocalDescription(await receiver.createAnswer());
  await sender.setRemoteDescription(receiver.localDescription);
  for (const candidate of pending.get(sender)) await sender.addIceCandidate(candidate);
  const deadline = performance.now() + 15000;
  while ((video.readyState < 2 || video.currentTime === 0) && performance.now() < deadline)
    await wait(100);
  const start = video.currentTime;
  let uploads = 0;
  for (let i = 0; i < 30; i++) {
    if (nativeOutput && video.readyState >= 2) {
      ctx.drawImage(video, 0, 0, 1280, 720);
      const response = await fetch('/api/native-camera/frame', {
        method: 'POST',
        headers: { 'X-Ada-Frame': '1', 'Content-Type': 'application/octet-stream' },
        body: ctx.getImageData(0, 0, 1280, 720).data,
      });
      if (response.status !== 204) throw Error(`Native upload failed: ${response.status}`);
      uploads++;
    }
    await wait(33);
  }
  const report = await receiver.getStats();
  const inbound = [...report.values()].find(
    (stat) => stat.type === 'inbound-rtp' && stat.kind === 'video',
  );
  const pass =
    receiver.connectionState === 'connected' &&
    video.currentTime > start &&
    inbound?.framesDecoded > 0 &&
    !video.paused;
  results.push({
    label,
    pass,
    connection: receiver.connectionState,
    framesDecoded: inbound?.framesDecoded,
    width: video.videoWidth,
    height: video.videoHeight,
    elapsedPlayback: video.currentTime - start,
    uploads,
  });
  peers.forEach((peer) => peer.close());
  peers = [];
  if (!pass) throw Error(`${label} did not play decoded frames`);
}
try {
  await session('native output off; audio and video', false, false);
  await session('native upload on; new peer epoch', true, false);
  await session('streamless tracks after reconnect', false, true);
  result.textContent = JSON.stringify(
    { pass: true, browser: navigator.userAgent, results, statuses },
    null,
    2,
  );
} catch (error) {
  result.textContent = JSON.stringify(
    { pass: false, error: String(error), results, statuses },
    null,
    2,
  );
} finally {
  clearInterval(timer);
  peers.forEach((peer) => peer.close());
  source.getTracks().forEach((track) => track.stop());
  oscillator.stop();
  await audio.close();
  playback.dispose();
  await fetch('/result', { method: 'POST', body: result.textContent });
}
