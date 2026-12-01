'use client';

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { convertOcctResult } from './stepTessellate';

interface OcctModule {
  ReadStepFile: (content: Uint8Array, params: { linearUnit: string } | null) => unknown;
}
type OcctFactory = (opts: { locateFile: (file: string) => string }) => Promise<OcctModule>;

/**
 * STEP viewer: tessellates real B-Rep geometry with OpenCascade (WASM,
 * /occt-import-js.wasm) at millimetre output and renders it with three.js.
 * Loads lazily; failures surface as explicit error state, never a blank box.
 */
export const StepViewer: React.FC<{ bytes: Uint8Array; name: string }> = ({ bytes, name }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [load, setLoad] = useState<{ key: string; status: 'loading' | 'ready' | 'error'; error: string; info: string }>({
    key: '', status: 'loading', error: '', info: '',
  });
  const key = `${name}:${bytes.length}`;
  const status = load.key !== key ? 'loading' : load.status;
  const errorMessage = load.key !== key ? '' : load.error;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let cleanup: (() => void) | null = null;

    void (async () => {
      try {
        const mod = (await import('occt-import-js')) as unknown as { default: OcctFactory };
        const occt = await mod.default({
          locateFile: (f: string) => (f.endsWith('.wasm') ? '/occt-import-js.wasm' : f),
        });
        if (disposed) return;
        const raw = occt.ReadStepFile(bytes, { linearUnit: 'millimeter' });
        const converted = convertOcctResult(raw);
        if (disposed || !converted.bounds) return;

        const renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(container.clientWidth || 640, container.clientHeight || 384);
        container.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x0f172a);
        const pmrem = new THREE.PMREMGenerator(renderer);
        const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        scene.environment = env;

        const group = new THREE.Group();
        for (const mesh of converted.meshes) {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
          if (mesh.normals) geo.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
          else geo.computeVertexNormals();
          geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
          const mat = new THREE.MeshStandardMaterial({
            color: mesh.color ? new THREE.Color(mesh.color[0], mesh.color[1], mesh.color[2]) : new THREE.Color(0x94a3b8),
            metalness: 0.15,
            roughness: 0.55,
          });
          const m = new THREE.Mesh(geo, mat);
          m.name = mesh.name;
          group.add(m);
        }
        scene.add(group);

        const { min, max } = converted.bounds;
        const center = new THREE.Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
        const size = Math.max(max.x - min.x, max.y - min.y, max.z - min.z, 1);
        const camera = new THREE.PerspectiveCamera(45, (container.clientWidth || 640) / (container.clientHeight || 384), size / 100, size * 100);
        camera.position.set(center.x + size * 1.2, center.y - size * 1.2, center.z + size * 0.9);
        camera.up.set(0, 0, 1);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.target.copy(center);
        controls.enableDamping = false;
        const render = (): void => renderer.render(scene, camera);
        controls.addEventListener('change', render);
        const resize = new ResizeObserver(() => {
          const w = container.clientWidth || 640;
          const h = container.clientHeight || 384;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          render();
        });
        resize.observe(container);
        render();
        setLoad({
          key, status: 'ready', error: '',
          info: `${converted.meshes.length} bodies · ${converted.triangleCount} triangles · ${(max.x - min.x).toFixed(1)} × ${(max.y - min.y).toFixed(1)} × ${(max.z - min.z).toFixed(1)} mm (OpenCascade)`,
        });

        cleanup = () => {
          resize.disconnect();
          controls.removeEventListener('change', render);
          controls.dispose();
          group.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.geometry.dispose();
              const mat = obj.material;
              if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
              else mat.dispose();
            }
          });
          env.dispose();
          pmrem.dispose();
          renderer.dispose();
          renderer.forceContextLoss();
          renderer.domElement.remove();
        };
      } catch (e: unknown) {
        if (!disposed) {
          setLoad({
            key, status: 'error', info: '',
            error: e instanceof Error ? `${e.message} (needs /occt-import-js.wasm served)` : 'STEP tessellation failed',
          });
        }
      }
    })();

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [bytes, key]);

  return (
    <figure className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full overflow-hidden rounded bg-slate-950" aria-label={`STEP 3D view of ${name}`} />
      {status === 'loading' ? (
        <p className="absolute inset-x-3 top-3 text-xs text-slate-200">Tessellating STEP with OpenCascade…</p>
      ) : null}
      {status === 'error' ? (
        <p role="alert" className="absolute inset-x-3 top-3 rounded bg-rose-950/80 px-2 py-1.5 text-xs leading-5 text-rose-100">{errorMessage}</p>
      ) : null}
      {status === 'ready' ? (
        <figcaption className="absolute inset-x-3 bottom-3 rounded bg-slate-900/80 px-2 py-1 font-mono text-[10px] text-slate-200">{load.info}</figcaption>
      ) : null}
    </figure>
  );
};
