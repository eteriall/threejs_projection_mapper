"use client";

import { useFBO } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

import { acquireLiveTexture } from "@/lib/live-projector";
import { projectionCookieSize, PROJECTOR_COOKIE_OVERSCAN } from "@/lib/stage-bounds";

/** Fits shared live frames into the same rectangular projector cookie as timeline media. */
export function LiveProjectionContent({
  aspect,
  url,
  onTexture,
}: {
  aspect: number;
  url: string;
  onTexture: (texture: THREE.Texture) => void;
}) {
  const { gl } = useThree();
  const target = useFBO(1024, 1024, { depthBuffer: false, stencilBuffer: false });
  const scene = useMemo(() => new THREE.Scene(), []);
  const camera = useMemo(() => new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2), []);
  const clearColor = useMemo(() => new THREE.Color(), []);

  useEffect(() => {
    const source = acquireLiveTexture(url);
    const [width, height] = projectionCookieSize(aspect, PROJECTOR_COOKIE_OVERSCAN);
    const geometry = new THREE.PlaneGeometry(width, height);
    const material = new THREE.MeshBasicMaterial({ map: source.texture, depthTest: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.z = -1;
    scene.add(mesh);
    onTexture(target.texture);
    return () => {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
      source.release();
    };
  }, [aspect, onTexture, scene, target.texture, url]);

  useFrame(() => {
    const previousTarget = gl.getRenderTarget();
    const alpha = gl.getClearAlpha();
    gl.getClearColor(clearColor);
    gl.setRenderTarget(target);
    gl.setClearColor("black", 1);
    gl.clear();
    gl.render(scene, camera);
    gl.setRenderTarget(previousTarget);
    gl.setClearColor(clearColor, alpha);
  });
  return null;
}
