import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blackCameraFrame,
  createFramePump,
  createManagedSession,
  managedSetup,
} from '../src/managed-camera.mjs';
import { frameBytes, createFrameStore } from '../src/native-camera.mjs';

test('managed output uses an opaque black frame when video is unavailable', () => {
  const black = blackCameraFrame();
  assert.equal(black.length, frameBytes);
  assert.deepEqual([...black.subarray(0, 8)], [0, 0, 0, 255, 0, 0, 0, 255]);
  assert.equal(black.at(-1), 255);
});

test('managed frame pump has bounded backpressure and stops sending after close', () => {
  let next = null;
  const writes = [];
  let complete;
  const pump = createFramePump(
    { read: () => next },
    {
      write(frame, callback) {
        writes.push(frame);
        complete = callback;
      },
    },
  );
  pump.tick();
  next = Buffer.alloc(frameBytes, 42);
  pump.tick();
  assert.equal(writes.length, 1);
  complete();
  pump.tick();
  assert.equal(writes.length, 2);
  assert.equal(writes[1], next);
  complete();
  next = Buffer.alloc(8);
  pump.tick();
  assert.equal(writes[2], writes[0]);
  pump.stop();
  complete();
  pump.tick();
  assert.equal(writes.length, 3);
});

test('releasing the managed reader clears frames and invalidates pending uploads', () => {
  const store = createFrameStore();
  const first = 'a'.repeat(64);
  const second = 'b'.repeat(64);
  store.register(first);
  const revision = store.begin();
  assert.equal(store.release(second), false);
  assert.equal(store.active(), true);
  assert.equal(store.release(first), true);
  assert.equal(store.active(), false);
  assert.equal(store.register(second), true);
  assert.equal(store.publish(Buffer.alloc(frameBytes), revision), false);
});

test('idle black frames are throttled without delaying the first live frame', () => {
  let now = 0;
  let frame = null;
  let writes = 0;
  const pump = createFramePump(
    { read: () => frame },
    {
      write(value, done) {
        writes++;
        done();
      },
    },
    () => {},
    () => now,
  );
  pump.tick();
  now = 33;
  pump.tick();
  assert.equal(writes, 1);
  frame = Buffer.alloc(frameBytes, 1);
  pump.tick();
  assert.equal(writes, 2);
  frame = null;
  pump.tick();
  assert.equal(writes, 3);
});

test('managed output starts only on consent, serializes toggles and expires a lost tab', async () => {
  let starts = 0,
    stops = 0;
  const controller = createManagedSession(
    { marker: 'missing', executable: 'missing' },
    () => {
      starts++;
      return {
        status: () => ({ phase: 'running' }),
        close: async () => {
          stops++;
        },
      };
    },
    25,
  );
  assert.equal(controller.status().enabled, false);
  assert.equal(starts, 0);
  await Promise.all([controller.enable(), controller.enable()]);
  assert.equal(starts, 1);
  assert.equal(controller.status().phase, 'running');
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(stops, 1);
  assert.equal(controller.status().enabled, false);
  await Promise.all([controller.enable(), controller.disable()]);
  assert.equal(controller.status().enabled, false);
  await controller.close();
  assert.equal(await controller.enable(), false);
  assert.equal(starts, 2);
  assert.equal(stops, 2);
});

test('old markers and modified helper/source files cannot start managed output', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ada-helper-integrity-'));
  const options = {
    marker: path.join(dir, 'installed.json'),
    executable: path.join(dir, 'helper.exe'),
    source: path.join(dir, 'source.cs'),
  };
  const digest = (text) => createHash('sha256').update(text).digest('hex');
  try {
    writeFileSync(options.executable, 'helper');
    writeFileSync(options.source, 'source');
    writeFileSync(options.marker, JSON.stringify({ version: 1, backend: 'unitycapture' }));
    assert.equal(managedSetup(options), false);
    writeFileSync(
      options.marker,
      JSON.stringify({
        version: 2,
        backend: 'unitycapture',
        helperSha256: digest('helper'),
        sourceSha256: digest('source'),
      }),
    );
    assert.equal(managedSetup(options), true);
    writeFileSync(options.executable, 'modified');
    assert.equal(managedSetup(options), false);
    writeFileSync(options.executable, 'helper');
    writeFileSync(options.source, 'updated');
    assert.equal(managedSetup(options), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
