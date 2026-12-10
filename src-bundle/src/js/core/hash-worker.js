// 큰 버퍼의 SHA-256 을 본 스레드 밖에서 셈(wgba-read.js sha256Worker — 켜기 뒤 푼 code 확인). 가져오는 모듈 없는 고전 워커.
// 시작하면 { ready, subtle } → { buffer, offset, length }(전송)를 받아 내장 digest → { hex } 또는 { error } 와 함께 버퍼를 돌려보냄(전송).
const subtle = self.crypto?.subtle ?? null;

self.onmessage = async (event) => {
  const { buffer = null, offset = 0, length = 0 } = event.data ?? {};
  try {
    const digest = await subtle.digest("SHA-256", new Uint8Array(buffer, offset, length));
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    self.postMessage({ hex, buffer }, [buffer]);
  } catch (error) {
    self.postMessage({ error: String(error?.message ?? error), buffer }, buffer ? [buffer] : []);
  }
};

self.postMessage({ ready: true, subtle: Boolean(subtle) });
