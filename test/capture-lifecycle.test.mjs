import test from 'node:test';
import assert from 'node:assert/strict';

test('capture keeps the working camera on acquisition failure and discards permission results after Stop', async () => {
  class Element extends EventTarget {
    constructor() {
      super();
      this.checked = false;
      this.disabled = false;
      this.options = [];
      this.dataset = {};
    }
    after() {}
    setAttribute() {}
    pause() {}
    play() {
      return Promise.resolve();
    }
  }
  const elements = new Map();
  const window = new EventTarget();
  window.isSecureContext = true;
  const restore = new Map();
  const set = (name, value) => {
    restore.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  };
  class Socket {
    static OPEN = 1;
    static current;
    constructor() {
      this.readyState = 1;
      Socket.current = this;
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  class Peer {
    constructor() {
      this.connectionState = 'new';
      this.senders = [];
    }
    addTrack(track) {
      const sender = { track };
      this.senders.push(sender);
      return sender;
    }
    getTransceivers() {
      return this.senders.map((sender) => ({ sender }));
    }
    createOffer() {
      return Promise.resolve({ type: 'offer', sdp: 'synthetic' });
    }
    setLocalDescription(description) {
      this.localDescription = { ...description, toJSON: () => description };
      return Promise.resolve();
    }
    close() {}
  }
  let acquire;
  set('window', window);
  set('document', {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, new Element());
      return elements.get(id);
    },
    createElement: () => new Element(),
  });
  set('location', {
    pathname: '/phone',
    hash: '#test',
    host: 'localhost:8443',
    hostname: 'localhost',
  });
  set('history', { replaceState() {} });
  set('localStorage', { getItem: () => null, removeItem() {}, setItem() {} });
  set('navigator', { mediaDevices: { getUserMedia: () => acquire() } });
  set('WebSocket', Socket);
  set('RTCPeerConnection', Peer);
  set(
    'CustomEvent',
    class extends Event {
      constructor(type, init) {
        super(type);
        this.detail = init?.detail;
      }
    },
  );
  set('innerWidth', 1080);
  set('innerHeight', 1920);
  const makeMedia = (id) => {
    const track = {
      id,
      kind: 'video',
      readyState: 'live',
      stop() {
        this.readyState = 'ended';
      },
    };
    return { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] };
  };
  try {
    const app = await import('../public/stream.js');
    Socket.current.onmessage({ data: JSON.stringify({ type: 'authenticated', resume: 'test' }) });
    await new Promise((resolve) => setImmediate(resolve));
    const original = makeMedia('original');
    acquire = async () => original;
    await app.capture({});
    acquire = async () => {
      throw new DOMException('Lens unavailable', 'OverconstrainedError');
    };
    await assert.rejects(app.capture({}), /Lens unavailable/);
    assert.equal(app.getMedia(), original);
    assert.equal(original.getTracks()[0].readyState, 'live');
    let resolvePermission;
    acquire = () =>
      new Promise((resolve) => {
        resolvePermission = resolve;
      });
    const pending = app.capture({});
    app.stopMedia();
    const late = makeMedia('late');
    resolvePermission(late);
    await assert.rejects(pending, /Connection lost/);
    assert.equal(late.getTracks()[0].readyState, 'ended');
    assert.equal(app.getMedia(), null);
    const shutdownMedia = makeMedia('shutdown');
    acquire = async () => shutdownMedia;
    await app.capture({});
    Socket.current.onclose({ code: 1001, reason: 'Desktop app closed.' });
    assert.equal(shutdownMedia.getTracks()[0].readyState, 'ended');
    assert.equal(app.getMedia(), null);
    assert.equal(elements.get('start').disabled, true);
    assert.equal(elements.get('retry-connection').hidden, false);
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    for (const [name, descriptor] of restore) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
});
