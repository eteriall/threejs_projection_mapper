import { describe, expect, it } from "vitest";
import * as THREE from "three";

import {
  buildProjectedSurfaceGeometry,
  buildProjectionVolumeGeometry,
} from "@/lib/projection-mesh";

describe("projected surface mesh", () => {
  it("clips front-facing triangles into a rectangular projector frustum", () => {
    const source = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 1));
    source.position.z = -5;
    source.updateMatrixWorld(true);

    const geometry = buildProjectedSurfaceGeometry(
      source,
      new THREE.Matrix4(),
      {
        aspect: 1,
        far: 10,
        near: 0.1,
        verticalFov: 45,
      },
    );
    const position = geometry.getAttribute("position");

    expect(position.count).toBeGreaterThan(0);
    for (let index = 0; index < position.count; index += 1) {
      expect(Math.abs(position.getX(index))).toBeLessThanOrEqual(2.3);
      expect(Math.abs(position.getY(index))).toBeLessThanOrEqual(2.3);
    }
  });

  it("returns an empty mesh for geometry behind the projector", () => {
    const source = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    source.position.z = 5;
    source.updateMatrixWorld(true);

    const geometry = buildProjectedSurfaceGeometry(
      source,
      new THREE.Matrix4(),
      {
        aspect: 1,
        far: 10,
        near: 0.1,
        verticalFov: 45,
      },
    );

    expect(geometry.getAttribute("position").count).toBe(0);
  });

  it("renders centered white content inside the beam before its end face", () => {
    const nearPoints: THREE.Vector3[] = [];
    for (let row = 0; row < 5; row += 1) {
      for (let column = 0; column < 5; column += 1) {
        nearPoints.push(new THREE.Vector3(column / 2 - 1, 1 - row / 2, -1));
      }
    }
    const geometry = buildProjectionVolumeGeometry(
      nearPoints,
      nearPoints.map((point) => point.clone().multiplyScalar(5)),
      5,
      5,
    );
    const uv = geometry.getAttribute("beamUv");
    const progress = geometry.getAttribute("beamProgress");
    let illuminatedInteriorTriangles = 0;
    for (let index = 0; index < uv.count; index += 3) {
      const u = (uv.getX(index) + uv.getX(index + 1) + uv.getX(index + 2)) / 3;
      const v = (uv.getY(index) + uv.getY(index + 1) + uv.getY(index + 2)) / 3;
      const distance = (
        progress.getX(index) + progress.getX(index + 1) + progress.getX(index + 2)
      ) / 3;
      // A white center on black must contribute before the fully faded end.
      if (u > 0.25 && u < 0.75 && v > 0.25 && v < 0.75 && distance < 1) {
        illuminatedInteriorTriangles += 1;
      }
    }
    expect(illuminatedInteriorTriangles).toBeGreaterThan(0);
    geometry.dispose();
  });

  it("builds a closed-sided volume ending at sampled hit points", () => {
    const nearPoints = [
      new THREE.Vector3(-1, 1, -1),
      new THREE.Vector3(1, 1, -1),
      new THREE.Vector3(-1, -1, -1),
      new THREE.Vector3(1, -1, -1),
    ];
    const farPoints = nearPoints.map((point) => point.clone().multiplyScalar(5));
    const geometry = buildProjectionVolumeGeometry(
      nearPoints,
      farPoints,
      2,
      2,
    );

    expect(geometry.getAttribute("position").count).toBe(30);
    const progress = geometry.getAttribute("beamProgress");
    const beamUv = geometry.getAttribute("beamUv");
    expect(progress.count).toBe(30);
    expect(beamUv.count).toBe(30);
    expect(Math.min(...Array.from(progress.array))).toBe(0);
    expect(Math.max(...Array.from(progress.array))).toBe(1);
    expect(Math.min(...Array.from(beamUv.array))).toBe(0);
    expect(Math.max(...Array.from(beamUv.array))).toBe(1);
  });

});
