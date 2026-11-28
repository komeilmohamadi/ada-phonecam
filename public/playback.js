// One attachment per media epoch. A second audio/video track must not reload the video.
export function createPlayback(video, report = () => {}, makeStream = () => new MediaStream()) {
  let stream = null;
  let generation = 0;
  let attempt = 0;
  let disposed = false;
  let abortRetries = 0;
  const listeners = new Map();
  const live = () => !disposed && stream && video.srcObject === stream;
  async function play() {
    if (!live()) return;
    const epoch = generation;
    const request = ++attempt;
    try {
      await video.play();
      if (epoch === generation && request === attempt && live()) {
        abortRetries = 0;
        report('playing', 'Playback started. Check receiving statistics for live frames.');
      }
    } catch (error) {
      if (epoch !== generation || request !== attempt || !live()) return;
      if (error.name === 'AbortError') {
        report('waiting', 'Playback was interrupted by a stream change. Retrying automatically.');
        if (abortRetries++ < 2) queueMicrotask(play);
      } else if (error.name === 'NotAllowedError') {
        if (!video.muted) {
          video.muted = true;
          report('waiting', 'Monitor audio blocked. Retrying video muted.');
          void play();
        } else report('blocked', 'Browser blocked autoplay. Use Retry playback.');
      } else {
        report('error', `Playback failed (${error.name || 'Error'}): ${error.message}`);
      }
    }
  }
  for (const [event, handler] of Object.entries({
    loadeddata: () => {
      if (live() && video.paused) void play();
    },
    playing: () => {
      if (live()) report('playing', 'Video playback active.');
    },
    waiting: () => {
      if (live()) report('waiting', 'Waiting for decoded video frames.');
    },
    error: () => {
      if (live())
        report(
          'error',
          `Video decoder error: ${video.error?.message || video.error?.code || 'unknown'}`,
        );
    },
  })) {
    listeners.set(event, handler);
    video.addEventListener(event, handler);
  }
  return {
    attach(event) {
      if (disposed) return;
      const incoming = event.streams?.[0];
      if (!stream) stream = incoming ?? makeStream();
      if (event.track && !stream.getTracks().some((track) => track.id === event.track.id))
        stream.addTrack(event.track);
      if (video.srcObject !== stream) {
        generation++;
        abortRetries = 0;
        video.srcObject = stream;
        report('waiting', 'Track attached. Waiting for decoded video frames.');
        void play();
      }
    },
    play,
    reset() {
      generation++;
      attempt++;
      stream = null;
      video.pause();
      video.srcObject = null;
      report('idle', 'No remote stream attached.');
    },
    dispose() {
      this.reset();
      disposed = true;
      for (const [event, handler] of listeners) video.removeEventListener(event, handler);
    },
  };
}
