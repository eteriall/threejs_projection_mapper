"use client";

import { useSyncExternalStore } from "react";

import { Badge } from "@/components/ui/badge";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { liveFrameRate, liveStatus, subscribeLiveStatus, TOUCHDESIGNER_FRAME_URL, TOUCHDESIGNER_WEBRTC_URL } from "@/lib/live-projector";

/** Shows whether the shared TouchDesigner input is receiving current frames. */
export function LiveInputBadge({ urls = [TOUCHDESIGNER_FRAME_URL] }: { urls?: string[] }) {
  const fps = useSyncExternalStore(subscribeLiveStatus, () => Math.min(...urls.map(liveFrameRate)), () => 0);
  const status = useSyncExternalStore(
    subscribeLiveStatus,
    () => {
      const states = urls.map(liveStatus);
      return states.includes("disconnected") ? "disconnected" : states.every((state) => state === "live") ? "live" : "connecting";
    },
    () => "connecting",
  );
  return (
    <Badge role="status" variant={status === "disconnected" ? "destructive" : "outline"}>
      TouchDesigner · {status}{fps > 0 && Number.isFinite(fps) ? ` · ${fps} FPS` : ""}
    </Badge>
  );
}

/** Selects the live TouchDesigner input while retaining the projector timeline. */
export function LiveInput({ enabled, url, onChange }: {
  enabled: boolean;
  url: string;
  onChange: (url: string) => void;
}) {
  return (
    <Field>
      <div className="flex items-center justify-between gap-3">
        <FieldLabel htmlFor="touchdesigner-live">TouchDesigner live input</FieldLabel>
        <Switch
          id="touchdesigner-live"
          checked={enabled}
          onCheckedChange={(checked) => onChange(checked ? `${TOUCHDESIGNER_WEBRTC_URL}?output=1` : "")}
        />
      </div>
      <FieldDescription>
        Shows the live feed even when the timeline is paused. Turn off to use timeline media.
      </FieldDescription>
      {enabled ? (
        <>
          <FieldLabel htmlFor="touchdesigner-output">TouchDesigner output</FieldLabel>
          <select
            id="touchdesigner-output"
            className="h-8 rounded-md border bg-background px-2 text-sm"
            value={url}
            onChange={(event) => onChange(event.target.value)}
          >
            <option value={TOUCHDESIGNER_FRAME_URL}>Original combined output</option>
            <option value={`${TOUCHDESIGNER_WEBRTC_URL}?output=1`}>Output 1 · local · WebRTC</option>
            <option value={`${TOUCHDESIGNER_WEBRTC_URL}?output=2`}>Output 2 · AI · WebRTC</option>
            <option value={`${TOUCHDESIGNER_WEBRTC_URL}?output=3`}>Output 3 · hack · WebRTC</option>
            <option value={`${TOUCHDESIGNER_FRAME_URL}?output=1`}>Output 1 · local</option>
            <option value={`${TOUCHDESIGNER_FRAME_URL}?output=2`}>Output 2 · AI</option>
            <option value={`${TOUCHDESIGNER_FRAME_URL}?output=3`}>Output 3 · hack</option>
          </select>
          <LiveInputBadge urls={[url]} />
        </>
      ) : null}
    </Field>
  );
}
