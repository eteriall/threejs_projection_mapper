# Local TouchDesigner input

## Projector pages on LAN and ngrok

With TouchDesigner open and its three NDI outputs enabled, run:

```sh
./run_projector_web.sh
```

This starts the bridge if needed and exposes a viewer-only HTTP server on port
9986 through ngrok. Open `/projector/1`, `/projector/2`, and `/projector/3` on
the printed LAN address or public HTTPS address. `/` lists the three pages.
Each page has a fullscreen button visible on hover and preserves the output's
16:9 aspect ratio against black. The public URL changes when ngrok restarts.
Keep this command and TouchDesigner running; Ctrl-C closes the tunnel and any
bridge started by this command. If the existing bridge predates this feature,
restart it first. The full `run_touchdesigner_local.sh` stack also starts this
updated bridge, so this command can reuse it.

Public video uses shared 1280 x 720 MJPEG encoders at up to 25 FPS with
high JPEG quality (quantizer 2), so video
travels through the HTTP tunnel. The local WebRTC endpoint remains on loopback
port 9985. The public server exposes only viewer pages, video, and health data.
Anyone with the public URL can view the projector outputs while it is running.

## Preferred: native NDI to WebRTC

The three projector feeds now use native NDI Out TOPs and a separate local
WebRTC bridge, rather than exporting JPEG snapshots on TouchDesigner's main
thread. The browser decodes a video stream directly into a Three.js VideoTexture.

In the open project, `/project1/mapping_stream/ndi_projector_1` through
`ndi_projector_3` publish **Mapping Projector 1**, **2**, and **3** at a target
60 FPS. Current outputs are 640 × 360 with 2,000 particles each. The live badge
reports the browser's measured decoded FPS, not the configured target rate.

Install and run the bridge from this repository:

```sh
venv/bin/python -m pip install -r integrations/touchdesigner/requirements.txt
bash integrations/touchdesigner/run_bridge.sh
```

It loads the NDI runtime bundled with TouchDesigner on macOS; set `NDI_LIBRARY`
to an explicit alternative runtime path if needed. WebRTC signaling binds to
`127.0.0.1:9985`, and viewer pages bind to `0.0.0.0:9986`.
`/status` on port 9985 reports source counters and connection state.
Set `TOUCHDESIGNER_WEBRTC_ORIGIN=http://127.0.0.1:9985` in the frontend environment
(the current local setup uses `frontend/.env.local`). The signaling endpoint is
`/live/touchdesigner/webrtc?output=1`, `2`, or `3`; video travels over local
WebRTC connections, not through Next.js HTTP requests.

Select a projector's **WebRTC** output in its live input selector. Keep
TouchDesigner and the bridge running. Disable **Preferences → General → Stop
Playing when Minimized** so minimizing TouchDesigner doesn't pause the sender.
This preference is disabled in the current installation.

Native NDI output: https://derivative.ca/UserGuide/NDI_Out_TOP
NDI receive API: https://docs.ndi.video/all/developing-with-ndi/sdk/ndi-recv

## Legacy JPEG receiver

The Three.js Projection Mapper projectors can display the same live TouchDesigner output on this
Mac. This uses a shared JPEG frame receiver at up to 30 fps, not an encoded
WebRTC video stream. No camera, microphone, external signaling server, or screen
capture is involved.

The current sender is `/project1/mapping_stream` in TouchDesigner. Its
`select_source` TOP references `parent.Project.op('logo_particles/null_output')`.
Change that TOP reference to choose another output. `fit_stream` letterboxes
the image into 1280 × 720, and `null_output` feeds the frame endpoint.

The `webserver_frames` DAT binds to `127.0.0.1:9981`, with callbacks from
[frame_callbacks.py](frame_callbacks.py). In the current TouchDesigner project,
the callback DAT is synced to `code/py/mapping_stream/frame_callbacks.py` relative
to the `.toe` folder. `/status` reports the source and dimensions; `/frame.jpg`
returns the latest JPEG. Captures are demand-driven and capped at 30 fps.

Set `TOUCHDESIGNER_ORIGIN=http://127.0.0.1:9981` in the repository `.env`, then
start the app with `./run_local.sh` so the frontend inherits that variable.
The frontend route `/live/touchdesigner/frame` proxies this one configured sender
and reports 503 if TouchDesigner is disconnected. It does not accept arbitrary
upstream URLs from visitors.

Select a projector and enable **TouchDesigner live input** in its inspector.
The saved scene-object property `liveStreamUrl` selects that input; all
projectors using it share one fetch/decode loop and texture. The original
timeline clips remain available when the switch is turned off. Live input runs
independently of timeline playback, but still respects projector blackout.

When disconnected, the texture becomes black and the status badge reports the
disconnection. The receiver retries once a second. Closing the project or
disabling the final live input stops fetching and releases the GPU texture.

To recreate the sender in a different `.toe`, create a `baseCOMP` with
`selectTOP → fitTOP → nullTOP` and a `webserverDAT`. Set `fit=fitbest`, custom
resolution 1280 × 720, the server's local address to `127.0.0.1`, port 9981,
and the server callbacks DAT to the supplied Python code. Keep those internal
names (`select_source`, `null_output`) so the callback references resolve.


## Team presentations

With TouchDesigner open, run `bash integrations/touchdesigner/run_presenter.sh`
and open http://localhost:9987. The regular `run_touchdesigner_local.sh` launcher
also starts this presenter service. Browser sharing requires selecting a screen
or window through the browser picker; it is never started automatically.

The `PRESENT` effect sends screen sharing to projectors 1 and 3. Projector 2
shows a three-minute countdown with a shrinking ring, the team name, both logos,
and two placeholder rating QRs. The QRs do not submit votes.

The controller has seven demo teams, Previous / Next, Getting Ready, Start,
Pause, and Resume. Team changes enter Getting Ready and reset the available
slot; Start begins a fresh slot, while Resume preserves the remaining time.
The same controls are available in TouchDesigner under `control_projectors`.

Browser WebRTC video enters the loopback-only service on port 9987 and is sent
as `Mapping Presentation Share` through NDI into TouchDesigner. The existing
projector WebRTC and public MJPEG outputs receive the composed TD output.
The sender uses the synchronous NDI send API so pixel buffers remain valid
until each send completes. Source: https://docs.ndi.video/all/developing-with-ndi/sdk/ndi-send
