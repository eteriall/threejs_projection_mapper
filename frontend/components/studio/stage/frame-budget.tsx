import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

/** Limits the editor render loop while keeping animation time in real seconds. */
export function StageFrameBudget() {
  const { advance, clock } = useThree();
  useEffect(() => {
    const interval = 1000 / 30;
    const origin = performance.now() - clock.elapsedTime * 1000;
    let next = performance.now();
    let request = 0;
    /** Advances the entire scene at thirty frames per second without catch-up renders. */
    const tick = (now: number) => {
      if (now >= next - 0.5) {
        advance((now - origin) / 1000);
        next += interval;
        if (next < now) next = now + interval;
      }
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [advance, clock]);
  return null;
}
