import * as THREE from "three";
import { acquireWebRTCTexture, subscribeWebRTC, webRTCFps, webRTCStatus } from "@/lib/live-webrtc";

export const TOUCHDESIGNER_FRAME_URL = "/live/touchdesigner/frame";
export const TOUCHDESIGNER_WEBRTC_URL = "/live/touchdesigner/webrtc";

type StreamStatus = "connecting" | "live" | "disconnected";
type Stream = {
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
  controller: AbortController;
  users: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  status: StreamStatus;
};

const streams = new Map<string, Stream>();
const listeners = new Set<() => void>();

/** Observes connection changes without creating another frame connection. */
export function subscribeLiveStatus(listener: () => void): () => void {
  listeners.add(listener);
  const unsubscribe = subscribeWebRTC(listener);
  return () => { listeners.delete(listener); unsubscribe(); };
}

/** Returns the current connection state for a configured live input. */
export function liveStatus(url: string): StreamStatus {
  if (url.startsWith(TOUCHDESIGNER_WEBRTC_URL)) return webRTCStatus(url);
  return streams.get(url)?.status ?? "connecting";
}

/** Returns measured video frame rate for a WebRTC input. */
export function liveFrameRate(url: string): number {
  return webRTCFps(url);
}

/** Shares one sequential frame receiver and GPU texture across projectors. */
export function acquireLiveTexture(url: string): {
  texture: THREE.Texture;
  release: () => void;
} {
  if (url.startsWith(TOUCHDESIGNER_WEBRTC_URL)) return acquireWebRTCTexture(url);
  let stream = streams.get(url);
  if (!stream) {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Live projection requires a 2D canvas context.");
    }
    context.fillStyle = "black";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    stream = {
      texture,
      canvas,
      controller: new AbortController(),
      users: 0,
      timer: undefined,
      status: "connecting",
    };
    streams.set(url, stream);
    const resource = stream;
    const receive = async () => {
      const started = performance.now();
      let nextStatus: StreamStatus = "live";
      let frame: ImageBitmap | undefined;
      try {
        const response = await fetch(url, {
          cache: "no-store",
          signal: AbortSignal.any([
            resource.controller.signal,
            AbortSignal.timeout(3000),
          ]),
        });
        if (!response.ok || !response.headers.get("content-type")?.startsWith("image/jpeg")) {
          throw new Error(`Live input unavailable (${response.status}).`);
        }
        frame = await createImageBitmap(await response.blob());
        if (resource.controller.signal.aborted) {
          return;
        }
        context.drawImage(frame, 0, 0, canvas.width, canvas.height);
      } catch {
        if (resource.controller.signal.aborted) {
          return;
        }
        nextStatus = "disconnected";
        context.fillRect(0, 0, canvas.width, canvas.height);
      } finally {
        frame?.close();
      }
      resource.texture.needsUpdate = true;
      if (resource.status !== nextStatus) {
        resource.status = nextStatus;
        listeners.forEach((listener) => listener());
      }
      resource.timer = setTimeout(
        () => void receive(),
        nextStatus === "live" ? Math.max(0, 1000 / 30 - (performance.now() - started)) : 1000,
      );
    };
    void receive();
  }
  const resource = stream;
  resource.users += 1;
  let released = false;
  return {
    texture: resource.texture,
    release: () => {
      if (released) return;
      released = true;
      resource.users -= 1;
      if (resource.users === 0) {
        resource.controller.abort();
        clearTimeout(resource.timer);
        resource.texture.dispose();
        streams.delete(url);
        listeners.forEach((listener) => listener());
      }
    },
  };
}
