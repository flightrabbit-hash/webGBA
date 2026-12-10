import { deflateBytes } from "./wgbp.js";

self.onmessage = (event) => {
  const { bytes, level, progress } = event.data ?? {};
  let last = 0;
  const onProgress = progress
    ? (fraction) => {
        const now = performance.now();
        if (fraction < 1 && now - last < 40) return;
        last = now;
        self.postMessage({ type: "progress", fraction });
      }
    : null;
  try {
    const out = deflateBytes(new Uint8Array(bytes), { level, onProgress });
    self.postMessage({ type: "done", bytes: out.buffer, offset: out.byteOffset, length: out.length }, [out.buffer]);
  } catch (error) {
    self.postMessage({ type: "error", message: String(error?.message ?? error) });
  }
};

self.postMessage({ type: "ready" });
