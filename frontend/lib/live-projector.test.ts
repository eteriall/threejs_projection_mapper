import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { acquireLiveTexture, liveStatus, TOUCHDESIGNER_FRAME_URL } from "@/lib/live-projector";

const context = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
const frame = { close: vi.fn() };
const releases: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as unknown as CanvasRenderingContext2D);
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(frame));
});

afterEach(() => {
  releases.splice(0).forEach((release) => release());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("live projector input", () => {
  it("shares a single frame receiver and texture across three projectors", async () => {
    const fetchFrame = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ "content-type": "image/jpeg" }),
      blob: async () => new Blob(["frame"]),
    });
    vi.stubGlobal("fetch", fetchFrame);
    const inputs = Array.from({ length: 3 }, () => acquireLiveTexture(TOUCHDESIGNER_FRAME_URL));
    releases.push(...inputs.map((input) => input.release));
    expect(inputs[0].texture).toBe(inputs[1].texture);
    expect(inputs[0].texture).toBe(inputs[2].texture);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFrame).toHaveBeenCalledTimes(1);
    expect(context.drawImage).toHaveBeenCalledOnce();
    expect(frame.close).toHaveBeenCalledOnce();
    expect(liveStatus(TOUCHDESIGNER_FRAME_URL)).toBe("live");

    const dispose = vi.spyOn(inputs[0].texture, "dispose");
    inputs[0].release();
    inputs[1].release();
    expect(dispose).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(35);
    expect(fetchFrame).toHaveBeenCalledTimes(2);
    inputs[2].release();
    expect(dispose).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchFrame).toHaveBeenCalledTimes(2);
  });

  it("blacks out a disconnected source and reconnects without overlapping requests", async () => {
    const fetchFrame = vi.fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({
        ok: true,
        headers: new Headers({ "content-type": "image/jpeg" }),
        blob: async () => new Blob(["frame"]),
      });
    vi.stubGlobal("fetch", fetchFrame);
    const source = acquireLiveTexture(TOUCHDESIGNER_FRAME_URL);
    releases.push(source.release);
    await vi.advanceTimersByTimeAsync(0);
    expect(liveStatus(TOUCHDESIGNER_FRAME_URL)).toBe("disconnected");
    expect(context.fillRect).toHaveBeenCalledTimes(2);
    expect(context.drawImage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchFrame).toHaveBeenCalledTimes(2);
    expect(liveStatus(TOUCHDESIGNER_FRAME_URL)).toBe("live");
  });

  it("aborts an in-flight request when the final projector stops using it", () => {
    const fetchFrame = vi.fn().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal("fetch", fetchFrame);
    const source = acquireLiveTexture(TOUCHDESIGNER_FRAME_URL);
    releases.push(source.release);
    const signal = fetchFrame.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    source.release();
    expect(signal.aborted).toBe(true);
  });
});
