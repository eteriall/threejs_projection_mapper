"""Serves the Mapping stream from a TouchDesigner output TOP."""
import json
import time


def onHTTPRequest(dat, request, response):
    """Returns a current JPEG frame or the stream status."""
    response["Cache-Control"] = "no-store, max-age=0"
    uri = request["uri"].split("?", 1)[0]
    if uri in ("/presentation/state", "/presentation/command"):
        response["Content-Type"] = "application/json"
        control = parent.Project.op('presentation/text_control')
        if control is None:
            response.update(statusCode=503, data=json.dumps({'error':'Presentation effect unavailable'}))
            return response
        try:
            if uri.endswith('/state') and request['method']=='GET':
                result=control.module.snapshot()
            elif uri.endswith('/command') and request['method']=='POST':
                payload=json.loads(request.get('data','{}'))
                result=control.module.command(payload.get('action',''),payload.get('index'))
            else:
                response.update(statusCode=405,data=json.dumps({'error':'Method not allowed'}))
                return response
            response.update(statusCode=200,statusReason='OK',data=json.dumps(result))
        except (ValueError,TypeError,KeyError) as error:
            response.update(statusCode=400,data=json.dumps({'error':str(error)}))
        return response
    if request["method"] != "GET":
        response.update(statusCode=405, statusReason="Method Not Allowed", data="GET required")
        return response
    uri = request["uri"].split("?", 1)[0]
    outputs = {"/frame.jpg": "null_output", **{
        f"/frame/{index}.jpg": f"null_projector_{index}" for index in range(1, 4)
    }}
    if uri == "/status":
        response.update(statusCode=200, statusReason="OK", data=json.dumps({
            "outputs": {path: {"source": name, "width": op(name).width, "height": op(name).height}
                        for path, name in outputs.items()},
            "fps": 30,
        }))
        response["Content-Type"] = "application/json"
        return response
    if uri not in outputs:
        response.update(statusCode=404, statusReason="Not Found", data="Unknown stream endpoint")
        return response
    source = op(outputs[uri])
    if source is None or source.errors():
        response.update(statusCode=503, statusReason="Service Unavailable", data="Output unavailable")
        return response
    now = time.monotonic()
    cache_key = "mapping_frame:" + uri
    cached = dat.fetch(cache_key, None)
    if cached is None or now - cached[0] >= 1 / 30:
        cached = (now, bytes(source.saveByteArray(".jpg", quality=0.85)))
        dat.store(cache_key, cached)
    response.update(statusCode=200, statusReason="OK", data=cached[1])
    response["Content-Type"] = "image/jpeg"
    response["X-Frame-Time"] = str(cached[0])
    return response
