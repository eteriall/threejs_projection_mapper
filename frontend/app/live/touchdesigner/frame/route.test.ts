// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("TouchDesigner frame proxy", () => {
  it.each([1, 2, 3])("routes output %s to its own frame", async (output) => {
    vi.stubEnv("TOUCHDESIGNER_ORIGIN", "http://127.0.0.1:9981");
    const fetchFrame = vi.fn().mockResolvedValue(new Response(new Uint8Array([255, 216]), {
      headers: { "Content-Type": "image/jpeg" },
    }));
    vi.stubGlobal("fetch", fetchFrame);
    expect((await GET(new Request(`http://localhost/live/touchdesigner/frame?output=${output}`))).status).toBe(200);
    expect(String(fetchFrame.mock.calls[0][0])).toBe(`http://127.0.0.1:9981/frame/${output}.jpg`);
  });

  it("rejects unknown outputs without requesting the sender", async () => {
    vi.stubEnv("TOUCHDESIGNER_ORIGIN", "http://127.0.0.1:9981");
    const fetchFrame = vi.fn();
    vi.stubGlobal("fetch", fetchFrame);
    expect((await GET(new Request("http://localhost/live/touchdesigner/frame?output=4"))).status).toBe(400);
    expect(fetchFrame).not.toHaveBeenCalled();
  });

  it("requires explicit configuration", async () => {
    vi.stubEnv("TOUCHDESIGNER_ORIGIN", "");
    expect((await GET()).status).toBe(503);
  });

  it("passes through current JPEG bytes without caching", async () => {
    vi.stubEnv("TOUCHDESIGNER_ORIGIN", "http://127.0.0.1:9981");
    const jpeg = new Uint8Array([255, 216, 255, 217]);
    const fetchFrame = vi.fn().mockResolvedValue(new Response(jpeg, {
      headers: { "Content-Type": "image/jpeg", "X-Frame-Time": "123" },
    }));
    vi.stubGlobal("fetch", fetchFrame);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(jpeg);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("x-frame-time")).toBe("123");
    expect(String(fetchFrame.mock.calls[0][0])).toBe("http://127.0.0.1:9981/frame.jpg");
  });

  it("reports disconnected and invalid sources explicitly", async () => {
    vi.stubEnv("TOUCHDESIGNER_ORIGIN", "http://127.0.0.1:9981");
    const fetchFrame = vi.fn().mockRejectedValueOnce(new Error("connection refused"))
      .mockResolvedValueOnce(new Response("not an image"));
    vi.stubGlobal("fetch", fetchFrame);
    expect((await GET()).status).toBe(503);
    expect((await GET()).status).toBe(502);
  });
});
