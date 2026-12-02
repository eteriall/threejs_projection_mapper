// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("rejects invalid outputs before contacting the bridge", async () => {
  const fetchBridge = vi.fn();
  vi.stubGlobal("fetch", fetchBridge);
  expect((await POST(new Request("http://localhost/live/touchdesigner/webrtc?output=9", { method: "POST" }))).status).toBe(400);
  expect(fetchBridge).not.toHaveBeenCalled();
});

it("exchanges SDP only with the configured local bridge", async () => {
  vi.stubEnv("TOUCHDESIGNER_WEBRTC_ORIGIN", "http://127.0.0.1:9982");
  const answer = { type: "answer", sdp: "local answer" };
  const fetchBridge = vi.fn().mockResolvedValue(Response.json(answer));
  vi.stubGlobal("fetch", fetchBridge);
  const offer = JSON.stringify({ type: "offer", sdp: "browser offer" });
  const response = await POST(new Request("http://localhost/live/touchdesigner/webrtc?output=2", { method: "POST", body: offer }));
  expect(await response.json()).toEqual(answer);
  expect(String(fetchBridge.mock.calls[0][0])).toBe("http://127.0.0.1:9982/offer?output=2");
  expect(fetchBridge.mock.calls[0][1].body).toBe(offer);
});

it("reports an unavailable bridge explicitly", async () => {
  vi.stubEnv("TOUCHDESIGNER_WEBRTC_ORIGIN", "http://127.0.0.1:9982");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  expect((await POST(new Request("http://localhost/live/touchdesigner/webrtc?output=1", { method: "POST", body: "{}" }))).status).toBe(503);
});
