import * as THREE from "three";

type Resource = {
  video: HTMLVideoElement;
  texture: THREE.VideoTexture;
  peer?: RTCPeerConnection;
  controller: AbortController;
  users: number;
  status: "connecting" | "live" | "disconnected";
  fps: number;
  retry?: ReturnType<typeof setTimeout>;
  stats?: ReturnType<typeof setInterval>;
};

const resources = new Map<string, Resource>();
const listeners = new Set<() => void>();

/** Observes WebRTC connection and decoded-frame-rate changes. */
export function subscribeWebRTC(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Returns the current connection state of a live video receiver. */
export function webRTCStatus(url: string) {
  return resources.get(url)?.status ?? "connecting";
}

/** Returns measured decoded frames per second rather than a configured target. */
export function webRTCFps(url: string) {
  return resources.get(url)?.fps ?? 0;
}

/** Shares a native browser video texture and peer connection for one projector. */
export function acquireWebRTCTexture(url: string) {
  let resource = resources.get(url);
  if (!resource) {
    const video = document.createElement("video");
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    const texture = new THREE.VideoTexture(video);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false;
    resource = { video, texture, controller: new AbortController(), users: 0, status: "connecting", fps: 0 };
    resources.set(url, resource);
    const current = resource;
    const notify = () => listeners.forEach((listener) => listener());
    const connect = async () => {
      if (current.controller.signal.aborted) return;
      current.status = "connecting";
      notify();
      const peer = new RTCPeerConnection({ iceServers: [] });
      current.peer = peer;
      let failed = false;
      const disconnect = () => {
        if (failed || current.controller.signal.aborted || current.peer !== peer) return;
        failed = true;
        peer.onconnectionstatechange = null;
        peer.close();
        clearInterval(current.stats);
        video.pause();
        video.srcObject = null;
        current.status = "disconnected";
        current.fps = 0;
        notify();
        current.retry = setTimeout(() => void connect(), 1000);
      };
      peer.onconnectionstatechange = () => {
        if (["failed", "disconnected", "closed"].includes(peer.connectionState)) disconnect();
      };
      peer.ontrack = (event) => {
        video.srcObject = new MediaStream([event.track]);
        void video.play().then(() => {
          if (current.peer !== peer || current.controller.signal.aborted) return;
          current.status = "live";
          notify();
        }).catch(disconnect);
      };
      try {
        peer.addTransceiver("video", { direction: "recvonly" });
        await peer.setLocalDescription(await peer.createOffer());
        if (peer.iceGatheringState !== "complete") {
          await new Promise<void>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error("ICE gathering timed out")), 3000);
            peer.onicegatheringstatechange = () => {
              if (peer.iceGatheringState === "complete") {
                clearTimeout(timeout);
                resolve();
              }
            };
          });
        }
        const response = await fetch(url, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(peer.localDescription),
          signal: AbortSignal.any([current.controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error(`WebRTC signaling failed (${response.status})`);
        await peer.setRemoteDescription(await response.json());
        let previousFrames = 0;
        let previousTime = performance.now();
        current.stats = setInterval(async () => {
          if (peer.connectionState !== "connected") return;
          const stats = await peer.getStats();
          let frames = 0;
          stats.forEach((report) => {
            if (report.type === "inbound-rtp" && report.kind === "video") frames += report.framesDecoded ?? 0;
          });
          const now = performance.now();
          current.fps = Math.max(0, Math.round((frames - previousFrames) * 1000 / (now - previousTime)));
          previousFrames = frames;
          previousTime = now;
          notify();
        }, 1000);
      } catch {
        disconnect();
      }
    };
    void connect();
  }
  const current = resource;
  current.users += 1;
  let released = false;
  return {
    texture: current.texture,
    release: () => {
      if (released) return;
      released = true;
      if (--current.users === 0) {
        current.controller.abort();
        clearTimeout(current.retry);
        clearInterval(current.stats);
        current.peer?.close();
        current.video.pause();
        current.video.srcObject = null;
        current.texture.dispose();
        resources.delete(url);
      }
    },
  };
}
