import { convertHeic } from "@keeratita/heic-converter";

self.onmessage = async (event: MessageEvent<{ input: Blob; options: Record<string, unknown> }>) => {
  try {
    const blob = await convertHeic(event.data.input, {
      ...event.data.options,
      onProgress: (percent) => self.postMessage({ type: "progress", percent }),
    });
    self.postMessage({ type: "result", ok: true, blob });
  } catch (error) {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    self.postMessage({ type: "result", ok: false, error: message });
  }
};

export {};
