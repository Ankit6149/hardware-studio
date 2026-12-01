'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { distanceMm, formatMm, type Vec3Like } from './geometry';

export interface MeasureResult {
  /** Distance between the two picked points, in millimetres. */
  distanceMm: number;
  /** Picked points in scene units (divide by unitsPerMm for mm coordinates). */
  from: Vec3Like;
  to: Vec3Like;
}

export interface GlbViewerProps {
  /** URL or object-URL of a binary glTF (.glb) file. */
  src: string;
  /**
   * Scene units per millimetre. The glTF spec defines length in metres, so a
   * standard GLB exported in metres needs `0.001`; CAD exports configured in
   * millimetres need `1`. Defaults to `1` (1 scene unit = 1 mm). The viewer
   * cannot infer this from the file â€” measurements use exactly this scale.
   */
  unitsPerMm?: number;
  /** Called with the clicked mesh name, or null when selection is cleared. */
  onSelectBody?: (name: string | null) => void;
  /** Called with a completed two-point measurement, or null when cleared. */
  onMeasure?: (result: MeasureResult | null) => void;
  className?: string;
}

type ViewerStatus = 'loading' | 'ready' | 'error';

const CLICK_TOLERANCE_PX = 5;

function disposeMaterial(material: THREE.Material): void {
  const record = material as unknown as Record<string, unknown>;
  for (const value of Object.values(record)) {
    if (value instanceof THREE.Texture) value.dispose();
  }
  material.dispose();
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = (mesh as THREE.Mesh).material as
      | THREE.Material
      | THREE.Material[]
      | undefined;
    if (Array.isArray(mat)) mat.forEach(disposeMaterial);
    else if (mat) disposeMaterial(mat);
  });
}

/**
 * Real-geometry GLB viewer: loads an actual .glb, renders on demand (no
 * permanent animation loop, no auto-rotate), supports click-to-select with
 * honest mesh naming, and a two-click millimetre measure mode.
 */
export function GlbViewer({
  src,
  unitsPerMm = 1,
  onSelectBody,
  onMeasure,
  className,
}: GlbViewerProps): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [load, setLoad] = useState<{ src: string; status: ViewerStatus; error: string }>({
    src: '',
    status: 'loading',
    error: '',
  });
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [measureMode, setMeasureMode] = useState<boolean>(false);
  const [measureLabel, setMeasureLabel] = useState<string | null>(null);
  const [measureHint, setMeasureHint] = useState<boolean>(false);

  const configError: string | null = !src
    ? 'No model source provided.'
    : !Number.isFinite(unitsPerMm) || unitsPerMm <= 0
      ? 'unitsPerMm must be a positive finite number.'
      : null;
  const status: ViewerStatus = configError
    ? 'error'
    : load.src !== src
      ? 'loading'
      : load.status;
  const errorMessage: string = configError ?? load.error;

  // Latest callbacks/scale for the imperative three.js handlers.
  const onSelectRef = useRef(onSelectBody);
  const onMeasureRef = useRef(onMeasure);
  const measureModeRef = useRef(false);
  const resetViewRef = useRef<(() => void) | null>(null);
  const clearMeasureRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    onSelectRef.current = onSelectBody;
    onMeasureRef.current = onMeasure;
  }, [onSelectBody, onMeasure]);

  useEffect(() => {
    measureModeRef.current = measureMode;
    if (!measureMode) clearMeasureRef.current?.();
  }, [measureMode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || configError) return;

    // WebGL unavailability surfaces as a WebGLRenderer constructor throw
    // below and is reported through the same error state.

    let disposed = false;
    const abort = new AbortController();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      // Renderer creation is synchronous hardware init; report its failure
      // from a microtask so the error surfaces as async load state.
      queueMicrotask(() => {
        if (!disposed) {
          setLoad({
            src,
            status: 'error',
            error: 'Failed to create the WebGL renderer. WebGL may be unavailable in this browser.',
          });
        }
      });
      return () => {
        disposed = true;
      };
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f14);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x223044, 0.6));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
    keyLight.position.set(1, 1.5, 1);
    scene.add(keyLight);

    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    // Damping needs a continuous loop; render-on-demand keeps it off.
    controls.enableDamping = false;
    controls.autoRotate = false;

    const render = (): void => {
      if (!disposed) renderer.render(scene, camera);
    };
    controls.addEventListener('change', render);

    const resize = (): void => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === 0 || height === 0) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      render();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    resize();

    // --- model + interaction state -------------------------------------------
    const meshes: THREE.Mesh[] = [];
    let modelRoot: THREE.Object3D | null = null;
    let homePosition: THREE.Vector3 | null = null;
    let homeTarget: THREE.Vector3 | null = null;
    let modelRadius = 1;
    let selectionBox: THREE.BoxHelper | null = null;
    const measureGroup = new THREE.Group();
    scene.add(measureGroup);
    const measurePoints: THREE.Vector3[] = [];

    const clearSelection = (notify: boolean): void => {
      if (selectionBox) {
        scene.remove(selectionBox);
        selectionBox.geometry.dispose();
        const m = selectionBox.material;
        if (Array.isArray(m)) m.forEach(disposeMaterial);
        else disposeMaterial(m);
        selectionBox = null;
      }
      setSelectedName(null);
      if (notify) onSelectRef.current?.(null);
    };

    const clearMeasure = (): void => {
      measurePoints.length = 0;
      while (measureGroup.children.length > 0) {
        const child = measureGroup.children[0];
        measureGroup.remove(child);
        disposeObject(child);
      }
      setMeasureLabel(null);
      setMeasureHint(false);
      onMeasureRef.current?.(null);
      render();
    };
    clearMeasureRef.current = clearMeasure;

    resetViewRef.current = (): void => {
      if (homePosition && homeTarget) {
        camera.position.copy(homePosition);
        controls.target.copy(homeTarget);
        controls.update();
        render();
      }
    };

    const addMeasureMarker = (point: THREE.Vector3): void => {
      const radius = Math.max(modelRadius / 120, 1e-6);
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 16, 12),
        new THREE.MeshBasicMaterial({ color: 0xffb020 }),
      );
      marker.position.copy(point);
      measureGroup.add(marker);
    };

    const handleMeasurePick = (point: THREE.Vector3): void => {
      if (measurePoints.length >= 2) clearMeasure();
      measurePoints.push(point.clone());
      addMeasureMarker(point);
      if (measurePoints.length === 1) {
        setMeasureHint(true);
      } else {
        const [a, b] = measurePoints;
        const lineGeometry = new THREE.BufferGeometry().setFromPoints([a, b]);
        const line = new THREE.Line(
          lineGeometry,
          new THREE.LineBasicMaterial({ color: 0xffb020 }),
        );
        measureGroup.add(line);
        const result: MeasureResult = {
          distanceMm: distanceMm(a, b, unitsPerMm),
          from: { x: a.x, y: a.y, z: a.z },
          to: { x: b.x, y: b.y, z: b.z },
        };
        setMeasureLabel(formatMm(result.distanceMm));
        setMeasureHint(false);
        onMeasureRef.current?.(result);
      }
      render();
    };

    const handleSelectPick = (mesh: THREE.Mesh): void => {
      clearSelection(false);
      selectionBox = new THREE.BoxHelper(mesh, 0xffb020);
      scene.add(selectionBox);
      setSelectedName(mesh.name);
      onSelectRef.current?.(mesh.name);
      render();
    };

    // A click is a pointerup near its pointerdown; drags belong to OrbitControls.
    const raycaster = new THREE.Raycaster();
    let downX = 0;
    let downY = 0;
    renderer.domElement.addEventListener(
      'pointerdown',
      (event: PointerEvent) => {
        downX = event.clientX;
        downY = event.clientY;
      },
      { signal: abort.signal },
    );
    renderer.domElement.addEventListener(
      'pointerup',
      (event: PointerEvent) => {
        if (disposed || meshes.length === 0) return;
        const moved = Math.hypot(event.clientX - downX, event.clientY - downY);
        if (moved > CLICK_TOLERANCE_PX) return;
        const rect = renderer.domElement.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const ndc = new THREE.Vector2(
          ((event.clientX - rect.left) / rect.width) * 2 - 1,
          -((event.clientY - rect.top) / rect.height) * 2 + 1,
        );
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(meshes, false);
        if (hits.length === 0) {
          if (!measureModeRef.current) {
            clearSelection(true);
            render();
          }
          return;
        }
        if (measureModeRef.current) handleMeasurePick(hits[0].point);
        else handleSelectPick(hits[0].object as THREE.Mesh);
      },
      { signal: abort.signal },
    );

    // --- load the GLB ---------------------------------------------------------
    new GLTFLoader().load(
      src,
      (gltf) => {
        if (disposed) {
          disposeObject(gltf.scene);
          return;
        }
        modelRoot = gltf.scene;
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            // Honest naming: keep the file's name, else report the mesh index.
            if (!obj.name) obj.name = `Mesh ${meshes.length}`;
            meshes.push(obj);
          }
        });
        if (meshes.length === 0) {
          setLoad({ src, status: 'error', error: 'The GLB file contains no renderable meshes.' });
          return;
        }
        scene.add(gltf.scene);
        const box = new THREE.Box3().setFromObject(gltf.scene);
        if (box.isEmpty() || !Number.isFinite(box.min.x + box.max.x)) {
          setLoad({ src, status: 'error', error: 'The GLB geometry has no finite bounds.' });
          return;
        }
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        modelRadius = Math.max(sphere.radius, 1e-6);
        const fitDistance =
          (modelRadius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.1;
        const direction = new THREE.Vector3(1, 0.7, 1).normalize();
        camera.position.copy(sphere.center).addScaledVector(direction, fitDistance);
        camera.near = Math.max(modelRadius / 1000, 1e-6);
        camera.far = modelRadius * 100;
        camera.updateProjectionMatrix();
        controls.target.copy(sphere.center);
        controls.update();
        homePosition = camera.position.clone();
        homeTarget = sphere.center.clone();
        setSelectedName(null);
        setMeasureLabel(null);
        setMeasureHint(false);
        setLoad({ src, status: 'ready', error: '' });
        render();
      },
      undefined,
      (error: unknown) => {
        if (disposed) return;
        const detail =
          error instanceof Error ? error.message : 'Unknown load error';
        setLoad({ src, status: 'error', error: `Could not load the GLB model: ${detail}` });
      },
    );

    return () => {
      disposed = true;
      abort.abort();
      resizeObserver.disconnect();
      controls.removeEventListener('change', render);
      clearSelection(false);
      clearMeasureRef.current = null;
      resetViewRef.current = null;
      if (modelRoot) disposeObject(modelRoot);
      disposeObject(measureGroup);
      controls.dispose();
      envTexture.dispose();
      pmrem.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
    // Rebuild only when the model or its unit scale changes; callbacks are refs.
  }, [src, unitsPerMm, configError]);

  const toggleMeasure = useCallback((): void => {
    setMeasureMode((prev) => !prev);
  }, []);

  const buttonStyle: React.CSSProperties = {
    background: 'rgba(20, 28, 38, 0.9)',
    color: '#dbe7f3',
    border: '1px solid #35506b',
    borderRadius: 6,
    padding: '4px 10px',
    fontSize: 12,
    cursor: 'pointer',
  };

  return (
    <div
      className={className}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 320,
        background: '#0b0f14',
        overflow: 'hidden',
      }}
    >
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />

      <div
        style={{
          position: 'absolute',
          top: 8,
          right: 8,
          display: 'flex',
          gap: 6,
        }}
      >
        <button
          type="button"
          onClick={toggleMeasure}
          aria-pressed={measureMode}
          style={{
            ...buttonStyle,
            ...(measureMode
              ? { background: '#8a5a00', borderColor: '#ffb020', color: '#fff3d6' }
              : {}),
          }}
        >
          Measure
        </button>
        <button
          type="button"
          onClick={() => resetViewRef.current?.()}
          style={buttonStyle}
        >
          Reset view
        </button>
      </div>

      <div
        aria-live="polite"
        style={{
          position: 'absolute',
          left: 8,
          bottom: 8,
          maxWidth: '80%',
          background: 'rgba(11, 15, 20, 0.85)',
          color: '#dbe7f3',
          border: '1px solid #24384d',
          borderRadius: 6,
          padding: '5px 9px',
          fontSize: 12,
          pointerEvents: 'none',
        }}
      >
        {measureMode && measureLabel
          ? `Distance: ${measureLabel}`
          : measureMode && measureHint
            ? 'Measure: click a second point on the model.'
            : measureMode
              ? 'Measure: click two points on the model.'
              : selectedName
                ? `Selected: ${selectedName}`
                : 'Drag to orbit Â· scroll to zoom Â· click a part to select it.'}
      </div>

      {status === 'loading' ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#9fc3e8',
            fontSize: 14,
          }}
        >
          Loading modelâ€¦
        </div>
      ) : null}

      {status === 'error' ? (
        <div
          role="alert"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
            textAlign: 'center',
            color: '#ffb4b4',
            fontSize: 14,
          }}
        >
          {errorMessage}
        </div>
      ) : null}
    </div>
  );
}

export default GlbViewer;

