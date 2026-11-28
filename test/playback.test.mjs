import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayback } from '../public/playback.js';

const flush = () => new Promise((resolve) => setImmediate(resolve));
function fixture(results = []) {
  const video = new EventTarget();
  let source = null;
  let assignments = 0;
  let plays = 0;
  video.muted = true;
  video.paused = true;
  Object.defineProperty(video, 'srcObject', {
    get: () => source,
    set(value) {
      source = value;
      assignments++;
    },
  });
  video.pause = () => {
    video.paused = true;
  };
  video.play = () => {
    plays++;
    return results.shift()?.() ?? Promise.resolve();
  };
  const tracks = [];
  const stream = { getTracks: () => tracks, addTrack: (track) => tracks.push(track) };
  const reports = [];
  const playback = createPlayback(
    video,
    (...args) => reports.push(args),
    () => stream,
  );
  return {
    video,
    stream,
    reports,
    playback,
    get assignments() {
      return assignments;
    },
    get plays() {
      return plays;
    },
  };
}

test('audio and video track events attach once without interrupting a pending play', async () => {
  const f = fixture();
  f.playback.attach({ streams: [f.stream], track: { id: 'video' } });
  f.playback.attach({ streams: [f.stream], track: { id: 'audio' } });
  await flush();
  assert.equal(f.assignments, 1);
  assert.equal(f.plays, 1);
  assert.equal(f.stream.getTracks().length, 2);
});
test('streamless tracks play and stale play rejections cannot replace current status', async () => {
  let reject;
  const f = fixture([
    () =>
      new Promise((_, fail) => {
        reject = fail;
      }),
  ]);
  f.playback.attach({ streams: [], track: { id: 'old' } });
  f.playback.reset();
  f.playback.attach({ streams: [], track: { id: 'new' } });
  await flush();
  reject(new DOMException('old stream removed', 'AbortError'));
  await flush();
  assert.equal(f.reports.at(-1)[0], 'playing');
});
test('AbortError retries are bounded and do not claim an autoplay policy failure', async () => {
  const abort = () => Promise.reject(new DOMException('interrupted', 'AbortError'));
  const f = fixture([abort, abort, abort, abort]);
  f.playback.attach({ track: { id: 'video' } });
  await flush();
  assert.equal(f.plays, 3);
  assert.equal(
    f.reports.some(([state]) => state === 'blocked'),
    false,
  );
});
test('audio autoplay denial retries muted; a decoder failure is reported accurately', async () => {
  const f = fixture([() => Promise.reject(new DOMException('audio', 'NotAllowedError'))]);
  f.video.muted = false;
  f.playback.attach({ track: { id: 'video' } });
  await flush();
  assert.equal(f.video.muted, true);
  assert.equal(f.plays, 2);
  f.video.error = { message: 'decode failed' };
  f.video.dispatchEvent(new Event('error'));
  assert.match(f.reports.at(-1)[1], /decode failed/);
  f.playback.dispose();
  const count = f.reports.length;
  f.video.dispatchEvent(new Event('playing'));
  assert.equal(f.reports.length, count);
});
