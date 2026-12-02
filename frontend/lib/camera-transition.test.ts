import { expect, it } from "vitest";
import { cameraTransitionProgress } from "./camera-transition";

it("travels to the second camera and back continuously", () => {
  expect([0, 15, 30, 45, 60, 75].map(cameraTransitionProgress)).toEqual([0, 0.5, 1, 0.5, 0, 0.5]);
});

it("slows down at both ends and reverses without a jump", () => {
  expect(cameraTransitionProgress(1)).toBeLessThan(1 / 30);
  expect(cameraTransitionProgress(29)).toBeGreaterThan(29 / 30);
  expect(cameraTransitionProgress(29.99)).toBeCloseTo(cameraTransitionProgress(30.01), 8);
  expect(cameraTransitionProgress(59.99)).toBeCloseTo(cameraTransitionProgress(60.01), 8);
});
