import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { frameBytes } from './native-camera.mjs';

export function blackCameraFrame() {
  const frame = Buffer.alloc(frameBytes);
  for (let i = 3; i < frame.length; i += 4) frame[i] = 255;
  return frame;
}

// Never queue another full frame while the child is consuming the previous one.
export function createFramePump(reader, sink, onError = () => {}, now = Date.now) {
  const black = blackCameraFrame();
  let busy = false;
  let stopped = false;
  let lastBlack = -Infinity;
  return {
    tick() {
      if (busy || stopped) return;
      const frame = reader.read();
      const next = Buffer.isBuffer(frame) && frame.length === frameBytes ? frame : black;
      if (next === black) {
        if (now() - lastBlack < 150) return;
        lastBlack = now();
      } else lastBlack = -Infinity;
      busy = true;
      try {
        sink.write(next, (error) => {
          busy = false;
          if (error && !stopped) onError(error);
        });
      } catch (error) {
        busy = false;
        if (!stopped) onError(error);
      }
    },
    stop() {
      stopped = true;
    },
  };
}

export function managedSetup({ executable, marker, source }) {
  try {
    const setup = JSON.parse(readFileSync(marker, 'utf8'));
    const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
    return (
      setup.version === 2 &&
      setup.backend === 'unitycapture' &&
      setup.helperSha256 === digest(executable) &&
      (!source || setup.sourceSha256 === digest(source))
    );
  } catch {
    return false;
  }
}

export function startManagedCamera({ executable, marker, source, reader, log = console.log }) {
  if (process.platform !== 'win32' || !managedSetup({ executable, marker, source })) return null;
  let child;
  let timer;
  let retry;
  let pump;
  let stopped = false;
  let failures = 0;
  let phase = 'starting';
  let startup;
  let lastError = null;
  function cleanup() {
    clearInterval(timer);
    clearTimeout(startup);
    pump?.stop();
    reader.close();
  }
  function launch() {
    if (stopped) return;
    phase = 'starting';
    const current = spawn(executable, [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    child = current;
    let finished = false;
    const failed = (message) => {
      if (finished) return;
      finished = true;
      cleanup();
      phase = stopped ? 'stopped' : 'failed';
      lastError = message;
      if (!stopped) {
        log(`Windows camera helper stopped: ${message}`);
        if (++failures <= 3) retry = setTimeout(launch, failures * 1500);
      }
    };
    current.stderr.on('data', (chunk) => log(`Windows camera: ${String(chunk).trim()}`));
    current.stdin.on('error', () => current.kill());
    current.on('error', (error) => failed(error.message));
    current.once('exit', (code) => failed(`exit ${code}`));
    let output = '';
    startup = setTimeout(() => {
      lastError = 'Helper readiness timeout. Reinstall the updated helper.';
      current.kill();
    }, 5000);
    current.stdout.on('data', (chunk) => {
      output = (output + String(chunk)).slice(-4096);
      if (phase === 'running' || !output.includes('ADA_CAMERA_READY\n')) return;
      if (stopped || finished) return current.kill();
      clearTimeout(startup);
      phase = 'running';
      lastError = null;
      pump = createFramePump(reader, current.stdin, () => current.kill());
      pump.tick();
      timer = setInterval(() => pump.tick(), 1000 / 30);
      log('Windows camera helper ready. Camera client delivery is not yet verified.');
    });
  }
  launch();
  return {
    status: () => ({ phase, error: lastError }),
    async close() {
      stopped = true;
      phase = 'stopped';
      clearTimeout(retry);
      cleanup();
      const current = child;
      if (!current || current.exitCode !== null || current.signalCode !== null) return;
      await new Promise((resolve) => {
        const deadline = setTimeout(() => {
          current.kill();
          resolve();
        }, 1000);
        current.once('close', () => {
          clearTimeout(deadline);
          resolve();
        });
        current.stdin.end();
      });
    },
  };
}

// Output is opt-in per Studio session. A lost tab expires without leaving a sender alive.
export function createManagedSession(options, start = startManagedCamera, leaseMs = 6000) {
  let helper = null;
  let lease;
  let disposed = false;
  let sequence = Promise.resolve();
  const installed = () => managedSetup(options);
  const disable = () => {
    clearTimeout(lease);
    sequence = sequence.then(async () => {
      const current = helper;
      helper = null;
      await current?.close();
    });
    return sequence;
  };
  return {
    enable() {
      sequence = sequence.then(() => {
        if (disposed) return false;
        clearTimeout(lease);
        helper ??= start(options);
        lease = setTimeout(disable, leaseMs);
        lease.unref?.();
        return Boolean(helper);
      });
      return sequence;
    },
    disable,
    status() {
      return {
        installed: installed(),
        enabled: Boolean(helper),
        backend: 'DirectShow',
        ...(helper?.status() ?? { phase: 'off', error: null }),
      };
    },
    async close() {
      disposed = true;
      await disable();
    },
  };
}
