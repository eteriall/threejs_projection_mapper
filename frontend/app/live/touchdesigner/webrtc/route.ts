/** Exchanges signaling with the configured local NDI-to-WebRTC bridge. */
export async function POST(request: Request) {
  const output = new URL(request.url).searchParams.get("output");
  if (!output || !["1", "2", "3"].includes(output)) {
    return Response.json({ detail: "Output must be 1, 2 or 3." }, { status: 400 });
  }
  const origin = process.env.TOUCHDESIGNER_WEBRTC_ORIGIN;
  if (!origin) return Response.json({ detail: "TOUCHDESIGNER_WEBRTC_ORIGIN is not configured." }, { status: 503 });
  try {
    const upstream = await fetch(new URL(`/offer?output=${output}`, origin), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: await request.text(), signal: AbortSignal.timeout(8000),
    });
    return new Response(await upstream.text(), {
      status: upstream.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ detail: "The local WebRTC bridge is disconnected." }, { status: 503 });
  }
}
