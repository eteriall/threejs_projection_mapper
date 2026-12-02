/** Returns a repeating, smoothly eased camera blend with thirty-second legs. */
export function cameraTransitionProgress(elapsed: number): number {
  const phase = (Math.max(0, elapsed) % 60) / 30;
  const progress = phase <= 1 ? phase : 2 - phase;
  return progress * progress * (3 - 2 * progress);
}
