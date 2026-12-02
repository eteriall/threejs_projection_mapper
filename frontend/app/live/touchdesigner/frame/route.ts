/** Proxies a local TouchDesigner JPEG without exposing a cross-origin texture. */
export async function GET(request?: Request) {
  const output = request ? new URL(request.url).searchParams.get("output") : null;
  if (output !== null && !["1", "2", "3"].includes(output)) {
    return Response.json({ detail: "Output must be 1, 2, or 3." }, { status: 400 });
  }
  const origin = process.env.TOUCHDESIGNER_ORIGIN;
  if (!origin) {
    return Response.json(
      { detail: "TOUCHDESIGNER_ORIGIN is not configured." },
      { status: 503 },
    );
  }
  try {
    const upstream = await fetch(new URL(output ? `/frame/${output}.jpg` : "/frame.jpg", origin), {
      cache: "no-store",
      signal: AbortSignal.timeout(2500),
    });
    if (!upstream.ok || !upstream.headers.get("content-type")?.startsWith("image/jpeg")) {
      return Response.json({ detail: "TouchDesigner has no live frame." }, { status: 502 });
    }
    return new Response(await upstream.arrayBuffer(), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "no-store, max-age=0",
        "X-Frame-Time": upstream.headers.get("x-frame-time") ?? "",
      },
    });
  } catch {
    return Response.json(
      { detail: "TouchDesigner is disconnected." },
      { status: 503 },
    );
  }
}
