"""Serve the three NDI projector outputs over tunnel-compatible HTTP video."""

import asyncio
import fractions
from pathlib import Path

import av
from aiohttp import web

WIDTH = 1280
HEIGHT = 720
FPS = 25


def create_public_app(inputs):
    """Create a viewer-only application with shared JPEG encoders."""
    app = web.Application()
    frames = {}
    codecs = {}
    sequences = {}
    page = Path(__file__).with_name("projector.html").read_text()

    def encode(index, pixels):
        """Encode one resized video frame using the output's shared encoder."""
        if index not in codecs:
            codec = av.CodecContext.create("mjpeg", "w")
            codec.width, codec.height = WIDTH, HEIGHT
            codec.pix_fmt = "yuvj420p"
            codec.time_base = fractions.Fraction(1, FPS)
            codec.qmin = 2
            codec.qmax = 2
            codec.thread_count = 1
            codecs[index] = codec
        frame = av.VideoFrame.from_ndarray(pixels, format="bgra")
        frame = frame.reformat(width=WIDTH, height=HEIGHT, format="yuvj420p")
        return b"".join(bytes(packet) for packet in codecs[index].encode(frame))

    async def produce():
        """Keep the latest shared high-quality JPEG at up to twenty-five FPS."""
        while True:
            started = asyncio.get_running_loop().time()
            pending = [
                (index, latest)
                for index, source in inputs.items()
                if (latest := source.latest) is not None
                and sequences.get(index) != latest[0]
            ]
            encoded = await asyncio.gather(
                *(
                    asyncio.to_thread(encode, index, latest[2])
                    for index, latest in pending
                )
            )
            for (index, latest), jpeg in zip(pending, encoded, strict=True):
                frames[index] = (latest[0], jpeg)
                sequences[index] = latest[0]
            await asyncio.sleep(
                max(0, 1 / FPS - (asyncio.get_running_loop().time() - started))
            )

    async def lifecycle(application):
        """Start and stop the shared encoders with the HTTP server."""
        task = asyncio.create_task(produce())
        yield
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)

    async def index(request):
        """Show links to the three projector pages."""
        return web.Response(
            text=page.replace("__OUTPUT__", "0"), content_type="text/html"
        )

    async def projector(request):
        """Show a borderless live viewer for a valid projector output."""
        output = request.match_info["output"]
        if output not in {"1", "2", "3"}:
            raise web.HTTPNotFound()
        return web.Response(
            text=page.replace("__OUTPUT__", output), content_type="text/html"
        )

    async def stream(request):
        """Send the latest images without queueing obsolete frames per viewer."""
        output = int(request.match_info["output"])
        if output not in inputs:
            raise web.HTTPNotFound()
        response = web.StreamResponse(
            headers={
                "Content-Type": "multipart/x-mixed-replace; boundary=frame",
                "Cache-Control": "no-store, no-cache",
                "X-Accel-Buffering": "no",
            }
        )
        await response.prepare(request)
        previous = None
        try:
            while True:
                current = frames.get(output)
                if current is not None and current[0] != previous:
                    previous, jpeg = current
                    chunk = (
                        b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: "
                        + str(len(jpeg)).encode()
                        + b"\r\n\r\n"
                        + jpeg
                        + b"\r\n"
                    )
                    await asyncio.wait_for(response.write(chunk), timeout=10)
                await asyncio.sleep(1 / FPS)
        except (ConnectionError, asyncio.TimeoutError):
            pass
        return response

    async def health(request):
        """Report whether each projector has a current encoded frame."""
        return web.json_response({"outputs": {str(i): i in frames for i in inputs}})

    app.cleanup_ctx.append(lifecycle)
    app.router.add_get("/", index)
    app.router.add_get("/projector/{output}", projector)
    app.router.add_get("/stream/{output:[1-3]}.mjpg", stream)
    app.router.add_get("/health", health)
    return app
