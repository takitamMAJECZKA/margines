import { deriveBytes } from "./argon";

self.onmessage = async ({
  data,
}: MessageEvent<{ password: Uint8Array; salt: Uint8Array }>) => {
  try {
    const bytes = await deriveBytes(data.password, data.salt);
    self.postMessage(bytes);
    bytes.fill(0);
  } catch {
    self.postMessage(null);
  }
};
