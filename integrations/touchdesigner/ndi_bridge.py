"""Bridges native TouchDesigner NDI outputs to local browser WebRTC tracks."""

import asyncio
import ctypes as C
import fractions
import os
import threading
import time

import numpy as np
from aiohttp import web
from aiortc import (
    RTCConfiguration,
    RTCPeerConnection,
    RTCSessionDescription,
    VideoStreamTrack,
)
from av import VideoFrame
from public_stream import create_public_app


class Source(C.Structure):
    """Describes a discovered NDI source using the native SDK layout."""

    _fields_ = [("name", C.c_char_p), ("url", C.c_char_p)]


class ReceiverConfig(C.Structure):
    """Configures a progressive BGRA receiver at full source bandwidth."""

    _fields_ = [
        ("source", Source),
        ("color", C.c_int),
        ("bandwidth", C.c_int),
        ("fields", C.c_bool),
        ("name", C.c_char_p),
    ]


class NativeFrame(C.Structure):
    """Maps the NDI SDK video frame v2 structure."""

    _fields_ = [
        ("width", C.c_int),
        ("height", C.c_int),
        ("fourcc", C.c_int),
        ("rate_n", C.c_int),
        ("rate_d", C.c_int),
        ("aspect", C.c_float),
        ("format", C.c_int),
        ("timecode", C.c_int64),
        ("data", C.POINTER(C.c_uint8)),
        ("stride", C.c_int),
        ("metadata", C.c_char_p),
        ("timestamp", C.c_int64),
    ]


class Input:
    """Receives native frames on a worker while keeping only the latest image."""

    def __init__(self, ndi, source, index):
        """Starts a receiver for one named projector output."""
        self.ndi = ndi
        self.index = index
        self.latest = None
        self.count = 0
        self.started = time.monotonic()
        self.error = None
        self.stop_event = threading.Event()
        config = ReceiverConfig(
            source, 0, 100, False, f"Mapping Browser {index}".encode()
        )
        self.receiver = ndi.NDIlib_recv_create_v3(C.byref(config))
        if not self.receiver:
            raise RuntimeError(f"Cannot receive projector {index}")
        self.thread = threading.Thread(target=self.receive, daemon=True)
        self.thread.start()

    def receive(self):
        """Copies received BGRA frames before releasing their native buffers."""
        try:
            while not self.stop_event.is_set():
                frame = NativeFrame()
                kind = self.ndi.NDIlib_recv_capture_v2(
                    self.receiver, C.byref(frame), None, None, 200
                )
                if kind != 1:
                    continue
                try:
                    if frame.fourcc not in [
                        int.from_bytes(b"BGRA", "little"),
                        int.from_bytes(b"BGRX", "little"),
                    ]:
                        raise RuntimeError(
                            f"Unexpected NDI pixel format {frame.fourcc}"
                        )
                    rows = np.ctypeslib.as_array(
                        frame.data, shape=(frame.height * frame.stride,)
                    ).reshape(frame.height, frame.stride)
                    pixels = (
                        rows[:, : frame.width * 4]
                        .reshape(frame.height, frame.width, 4)
                        .copy()
                    )
                    self.count += 1
                    self.latest = (self.count, time.monotonic(), pixels)
                finally:
                    self.ndi.NDIlib_recv_free_video_v2(self.receiver, C.byref(frame))
        except Exception as error:
            self.error = str(error)
        finally:
            self.ndi.NDIlib_recv_destroy(self.receiver)


class ProjectorTrack(VideoStreamTrack):
    """Delivers the newest NDI frame without accumulating stale video."""

    def __init__(self, source):
        """Binds the track to a shared native receiver."""
        super().__init__()
        self.source = source
        self.sequence = 0
        self.origin = time.monotonic()

    async def recv(self):
        """Converts the next source frame to a timestamped WebRTC frame."""
        while self.readyState == "live":
            latest = self.source.latest
            if latest is not None and latest[0] != self.sequence:
                self.sequence, timestamp, pixels = latest
                frame = VideoFrame.from_ndarray(pixels, format="bgra")
                frame.pts = max(0, round((timestamp - self.origin) * 90000))
                frame.time_base = fractions.Fraction(1, 90000)
                return frame
            if self.source.error:
                raise RuntimeError(self.source.error)
            await asyncio.sleep(0.002)
        raise asyncio.CancelledError


async def main():
    """Discovers the three projectors and serves local WebRTC signaling."""
    library = os.environ.get(
        "NDI_LIBRARY",
        "/Applications/TouchDesigner.app/Contents/Frameworks/libndi.dylib",
    )
    ndi = C.CDLL(library)
    signatures = {
        "NDIlib_initialize": (C.c_bool, []),
        "NDIlib_find_create_v2": (C.c_void_p, [C.c_void_p]),
        "NDIlib_find_get_current_sources": (
            C.POINTER(Source),
            [C.c_void_p, C.POINTER(C.c_uint32)],
        ),
        "NDIlib_find_destroy": (None, [C.c_void_p]),
        "NDIlib_recv_create_v3": (C.c_void_p, [C.POINTER(ReceiverConfig)]),
        "NDIlib_recv_capture_v2": (
            C.c_int,
            [C.c_void_p, C.POINTER(NativeFrame), C.c_void_p, C.c_void_p, C.c_uint32],
        ),
        "NDIlib_recv_free_video_v2": (None, [C.c_void_p, C.POINTER(NativeFrame)]),
        "NDIlib_recv_destroy": (None, [C.c_void_p]),
        "NDIlib_destroy": (None, []),
    }
    for name, (result, arguments) in signatures.items():
        function = getattr(ndi, name)
        function.restype, function.argtypes = result, arguments
    if not ndi.NDIlib_initialize():
        raise RuntimeError("NDI initialization failed")
    finder = ndi.NDIlib_find_create_v2(None)
    inputs = {}
    deadline = time.monotonic() + 20
    while len(inputs) < 3 and time.monotonic() < deadline:
        count = C.c_uint32()
        sources = ndi.NDIlib_find_get_current_sources(finder, C.byref(count))
        for position in range(count.value):
            source = sources[position]
            name = source.name.decode()
            for index in range(1, 4):
                if (
                    name.endswith(f"(Mapping Projector {index})")
                    and index not in inputs
                ):
                    inputs[index] = Input(ndi, Source(source.name, source.url), index)
                    print(f"Connected {index}: {name}", flush=True)
        await asyncio.sleep(0.25)
    if len(inputs) != 3:
        raise RuntimeError(
            f"Expected all three Mapping Projector NDI outputs; found {list(inputs)}"
        )
    peers = set()

    async def offer(request):
        """Answers one browser offer with the selected projector video."""
        index = int(request.query.get("output", "0"))
        if index not in inputs:
            raise web.HTTPBadRequest(text="Output must be 1, 2 or 3")
        payload = await request.json()
        peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))
        peers.add(peer)

        @peer.on("connectionstatechange")
        async def state_changed():
            """Releases failed or disconnected peers and their video tracks."""
            if peer.connectionState in {"failed", "closed", "disconnected"}:
                peers.discard(peer)
                await peer.close()

        await peer.setRemoteDescription(
            RTCSessionDescription(sdp=payload["sdp"], type=payload["type"])
        )
        peer.addTrack(ProjectorTrack(inputs[index]))
        await peer.setLocalDescription(await peer.createAnswer())
        return web.json_response(
            {"sdp": peer.localDescription.sdp, "type": peer.localDescription.type}
        )

    async def status(request):
        """Reports measured incoming frame rates and active browser connections."""
        now = time.monotonic()
        return web.json_response(
            {
                "peers": len(peers),
                "outputs": {
                    str(index): {
                        "frames": source.count,
                        "fps": round(source.count / (now - source.started), 1),
                        "age": None
                        if source.latest is None
                        else round(now - source.latest[1], 3),
                        "error": source.error,
                    }
                    for index, source in inputs.items()
                },
            }
        )

    app = web.Application(client_max_size=128 * 1024)
    app.router.add_post("/offer", offer)
    app.router.add_get("/status", status)
    runner = web.AppRunner(app)
    await runner.setup()
    await web.TCPSite(runner, "127.0.0.1", 9985).start()
    print("NDI to WebRTC bridge listening on http://127.0.0.1:9985", flush=True)
    public_runner = web.AppRunner(create_public_app(inputs))
    await public_runner.setup()
    await web.TCPSite(public_runner, "0.0.0.0", 9986).start()
    print(
        "Projector pages listening on http://0.0.0.0:9986/projector/1 (also 2 and 3)",
        flush=True,
    )
    try:
        await asyncio.Event().wait()
    finally:
        await public_runner.cleanup()
        await asyncio.gather(*(peer.close() for peer in list(peers)))
        for source in inputs.values():
            source.stop_event.set()
        for source in inputs.values():
            source.thread.join(timeout=2)
        await runner.cleanup()
        ndi.NDIlib_find_destroy(finder)
        ndi.NDIlib_destroy()


if __name__ == "__main__":
    asyncio.run(main())
