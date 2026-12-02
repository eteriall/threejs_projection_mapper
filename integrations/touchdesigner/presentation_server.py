"""Accept browser screen sharing and publish it as a local NDI source."""

import asyncio
import ctypes as C
import threading
from pathlib import Path

import aiohttp
import av
import numpy as np
from aiohttp import web
from aiortc import RTCConfiguration, RTCPeerConnection, RTCSessionDescription
from ndi_bridge import NativeFrame


class SenderConfig(C.Structure):
    """Describe the named synchronous NDI sender."""

    _fields_ = [("name", C.c_char_p), ("groups", C.c_char_p),
                ("clock_video", C.c_bool), ("clock_audio", C.c_bool)]


class ScreenSender:
    """Keep one latest screen frame and send it on an isolated worker."""

    def __init__(self):
        """Initialize the sender and a waiting-screen frame."""
        self.ndi = C.CDLL('/Applications/TouchDesigner.app/Contents/Frameworks/libndi.dylib')
        signatures = {
            'NDIlib_initialize': (C.c_bool, []),
            'NDIlib_send_create': (C.c_void_p, [C.POINTER(SenderConfig)]),
            'NDIlib_send_send_video_v2': (None, [C.c_void_p, C.POINTER(NativeFrame)]),
            'NDIlib_send_destroy': (None, [C.c_void_p]),
            'NDIlib_destroy': (None, []),
        }
        for name, (result, args) in signatures.items():
            fn = getattr(self.ndi, name)
            fn.restype, fn.argtypes = result, args
        if not self.ndi.NDIlib_initialize():
            raise RuntimeError('NDI initialization failed')
        self.handle = self.ndi.NDIlib_send_create(C.byref(SenderConfig(b'Mapping Presentation Share', None, False, False)))
        if not self.handle:
            raise RuntimeError('NDI sender creation failed')
        with av.open(str(Path(__file__).with_name('sharing_wait.png'))) as image:
            self.placeholder = next(image.decode(video=0)).to_ndarray(format='bgra')
        self.latest = self.placeholder
        self.sharing = False
        self.frames = 0
        self.stop_event = threading.Event()
        self.thread = threading.Thread(target=self.send, daemon=True)
        self.thread.start()

    def send(self):
        """Synchronously send frames while their pixel buffers remain alive."""
        previous = None
        while not self.stop_event.is_set():
            pixels = self.latest
            if pixels is previous and self.sharing:
                self.stop_event.wait(.01)
                continue
            frame = NativeFrame(1280, 720, int.from_bytes(b'BGRA', 'little'), 25, 1,
                                1280 / 720, 1, 0, pixels.ctypes.data_as(C.POINTER(C.c_uint8)),
                                1280 * 4, None, 0)
            self.ndi.NDIlib_send_send_video_v2(self.handle, C.byref(frame))
            previous = pixels
            self.stop_event.wait(.01 if self.sharing else .2)

    def reset(self):
        """Replace a stopped share with the waiting screen."""
        self.sharing = False
        self.latest = self.placeholder

    def close(self):
        """Stop the worker before releasing the native sender."""
        self.stop_event.set()
        self.thread.join()
        self.ndi.NDIlib_send_destroy(self.handle)
        self.ndi.NDIlib_destroy()


def create_app():
    """Create a local presenter panel with WebRTC ingestion and TD controls."""
    app = web.Application(client_max_size=128 * 1024)
    sender = ScreenSender()
    peers = set()
    tasks = set()
    owner = None

    async def index(request):
        """Serve the presenter panel on its local origin."""
        return web.FileResponse(Path(__file__).with_name('presenter.html'))

    async def proxy(request):
        """Forward validated presentation actions to the local TD component."""
        path = '/presentation/state'
        data = None
        if request.method == 'POST':
            data = await request.json()
            if data.get('action') not in {'start', 'pause', 'resume', 'next', 'prev', 'ready', 'team', 'activate'}:
                raise web.HTTPBadRequest(text='Unknown presentation action')
            path = '/presentation/command'
        try:
            async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=4)) as session:
                async with session.request(request.method, 'http://127.0.0.1:9981'+path, json=data) as response:
                    result = await response.json()
                    result['sharing'] = sender.sharing
                    result['shared_frames'] = sender.frames
                    return web.json_response(result, status=response.status)
        except (aiohttp.ClientError, asyncio.TimeoutError) as error:
            return web.json_response({'error': 'TouchDesigner is unavailable: '+str(error)}, status=503)

    async def ingest(track, peer):
        """Letterbox decoded browser frames and publish only the latest frame."""
        try:
            while peer in peers:
                frame = await track.recv()
                scale = min(1280 / frame.width, 720 / frame.height)
                width = max(2, int(frame.width * scale) // 2 * 2)
                height = max(2, int(frame.height * scale) // 2 * 2)
                pixels = frame.reformat(width=width, height=height, format='bgra').to_ndarray()
                canvas = np.zeros((720, 1280, 4), dtype=np.uint8)
                canvas[:, :, 3] = 255
                x, y = (1280-width)//2, (720-height)//2
                canvas[y:y+height, x:x+width] = pixels
                if owner is peer:
                    sender.latest = canvas
                    sender.sharing = True
                    sender.frames += 1
        except Exception as error:
            print('Screen share ended:', type(error).__name__, flush=True)
        finally:
            if owner is peer:
                sender.reset()

    async def offer(request):
        """Accept one explicitly selected browser screen-sharing video track."""
        nonlocal owner
        payload = await request.json()
        if owner is not None:
            previous = owner
            owner = None
            peers.discard(previous)
            await previous.close()
        sender.reset()
        peer = RTCPeerConnection(RTCConfiguration(iceServers=[]))
        owner = peer
        peers.add(peer)

        @peer.on('track')
        def track_received(track):
            """Consume an incoming video track without retaining old frames."""
            if track.kind == 'video':
                task = asyncio.create_task(ingest(track, peer))
                tasks.add(task)
                task.add_done_callback(tasks.discard)

        @peer.on('connectionstatechange')
        async def changed():
            """Clear the source when the presenting browser disconnects."""
            if peer.connectionState in {'failed', 'closed', 'disconnected'}:
                peers.discard(peer)
                if owner is peer:
                    sender.reset()
                if peer.connectionState != 'closed':
                    await peer.close()

        await peer.setRemoteDescription(RTCSessionDescription(sdp=payload['sdp'], type=payload['type']))
        await peer.setLocalDescription(await peer.createAnswer())
        return web.json_response({'sdp': peer.localDescription.sdp, 'type': peer.localDescription.type})

    async def stop(request):
        """Stop screen sharing without changing the presentation timer."""
        nonlocal owner
        old = owner
        owner = None
        if old is not None:
            peers.discard(old)
            await old.close()
        sender.reset()
        return web.json_response({'sharing': False})

    async def cleanup(application):
        """Release connections and the synchronous native sender on shutdown."""
        await asyncio.gather(*(peer.close() for peer in list(peers)))
        for task in list(tasks):
            task.cancel()
        await asyncio.gather(*list(tasks), return_exceptions=True)
        sender.close()

    app.router.add_get('/', index)
    app.router.add_get('/state', proxy)
    app.router.add_post('/command', proxy)
    app.router.add_post('/share', offer)
    app.router.add_post('/stop-share', stop)
    app.on_cleanup.append(cleanup)
    return app


if __name__ == '__main__':
    web.run_app(create_app(), host='127.0.0.1', port=9987)
