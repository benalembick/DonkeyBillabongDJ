/**
 * MP3 encoding off the window: the app window's Content Security Policy doesn't allow compiling WebAssembly,
 * a worker does (the mashup renderer uses the same encoder the same way).
 */
import { encodeMp3 } from "./mp3";
import type { RenderPcm } from "./wav";

const scope = self as unknown as { onmessage: ((event: MessageEvent<RenderPcm>) => void) | null; postMessage(message: unknown, transfer?: Transferable[]): void };
scope.onmessage = async (event) => {
  try { const mp3 = await encodeMp3(event.data); scope.postMessage({ mp3 }, [mp3]); }
  catch (error) { scope.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
