import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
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

export function startManagedCamera({ executable, marker, reader, log = console.log }) {
  if (process.platform !== 'win32' || !existsSync(marker) || !existsSync(executable)) return null;
  let child;
  let timer;
  let retry;
  let pump;
  let stopped = false;
  let failures = 0;
  function cleanup() {
    clearInterval(timer);
    pump?.stop();
    reader.close();
  }
  function launch() {
    if (stopped) return;
    const current = spawn(executable, [], {
      windowsHide: true,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    child = current;
    let finished = false;
    const failed = (message) => {
      if (finished) return;
      finished = true;
      cleanup();
      if (!stopped) {
        log(`Windows camera helper stopped: ${message}`);
        if (++failures <= 3) retry = setTimeout(launch, failures * 1500);
      }
    };
    current.stderr.on('data', (chunk) => log(`Windows camera: ${String(chunk).trim()}`));
    current.stdin.on('error', () => current.kill());
    current.on('error', (error) => failed(error.message));
    current.once('exit', (code) => failed(`exit ${code}`));
    current.once('spawn', () => {
      if (stopped || finished) return current.kill();
      pump = createFramePump(reader, current.stdin, () => current.kill());
      timer = setInterval(() => pump.tick(), 1000 / 30);
      log('Windows camera helper started. Test Ada PhoneCam in a compatible camera app.');
    });
  }
  launch();
  return {
    async close() {
      stopped = true;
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
