import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Sun,
  Crosshair,
  X,
} from 'lucide-react';
import { CROP_SPECIES, SUBSTRATES } from '../engine/presets';
import { getColormapCssGradient, sampleColormap } from '../engine/exporters';
import { getDiurnalLightFactor } from '../engine/heliosCore';
import type { CropSpeciesId, LeafPrimitive, OverlayMode, SimulationResult } from '../engine/types';

interface HeliosViewport3DProps {
  result: SimulationResult;
  overlayMode: OverlayMode;
  onOverlayModeChange: (mode: OverlayMode) => void;
  diurnalHour: number;
  onDiurnalHourChange: (hour: number) => void;
  isDark: boolean;
}

type CameraPresetId = 'bay' | 'top' | 'side' | 'leaf' | 'roots';

const CAMERA_PRESETS: Record<
  CameraPresetId,
  { label: string; pos: [number, number, number]; target: [number, number, number] }
> = {
  bay: { label: 'Bay 3/4', pos: [1.65, 1.12, 1.55], target: [0, 0.28, 0] },
  top: { label: 'Top Canopy', pos: [0.01, 2.05, 0.14], target: [0, 0.18, 0] },
  side: { label: 'Side Profile', pos: [0.02, 0.42, 1.88], target: [0, 0.28, 0] },
  leaf: { label: 'Canopy Close', pos: [0.58, 0.56, 0.58], target: [0.06, 0.24, 0.04] },
  roots: { label: 'Root Zone', pos: [1.38, -0.06, 1.44], target: [0, -0.14, 0] },
};

const OVERLAY_OPTIONS: Array<{ id: OverlayMode; label: string }> = [
  { id: 'albedo', label: 'Albedo' },
  { id: 'ppfd', label: 'PPFD' },
  { id: 'leaf_temp', label: 'Temp' },
  { id: 'photosynthesis', label: 'An' },
  { id: 'stomatal', label: 'gs' },
  { id: 'boundary_layer', label: 'gb' },
];

// Reusable math objects outside render loop
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _baseColor = new THREE.Color();
const _stressColor = new THREE.Color();
const _targetCamPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _upVec = new THREE.Vector3(0, 1, 0);
const _rootDir = new THREE.Vector3();
const _rootStart = new THREE.Vector3();
const _rootEnd = new THREE.Vector3();
const _rootColor0 = new THREE.Color('#f5e6c8');
const _rootColor1 = new THREE.Color('#e2b857');
const _rootColor2 = new THREE.Color('#7dd3fc');

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

// Create species-specific curved botanical leaf blade BufferGeometry (length along +Z from 0..1, width along X -0.5..0.5)
function createSpeciesLeafGeometry(species: CropSpeciesId): THREE.BufferGeometry {
  const segL = species === 'arabidopsis' || species === 'dwarf_wheat' ? 7 : 6;
  const segW = species === 'red_lettuce' ? 4 : 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segL; i++) {
    const v = i / segL; // 0 = base petiole attachment, 1 = leaf tip
    let halfWidth = 0.5 * Math.sin(Math.pow(v, 0.72) * Math.PI);
    let archY = Math.sin(v * Math.PI * 0.85) * 0.14 - v * v * 0.16;

    if (species === 'arabidopsis') {
      // Slender petiole (v < 0.36) transitioning smoothly into a spatulate/obovate rosette blade
      if (v < 0.32) {
        halfWidth = 0.048 + 0.025 * (v / 0.32);
      } else {
        const b = (v - 0.32) / 0.68; // 0..1 along blade
        halfWidth = 0.073 + 0.427 * Math.sin(Math.pow(b, 0.75) * Math.PI);
      }
      archY = Math.sin(v * Math.PI * 0.75) * 0.07 - v * v * 0.11;
    } else if (species === 'dwarf_wheat') {
      // Narrow parallel-sided grass blade tapering cleanly to a point with graceful droop
      halfWidth = 0.45 * (1 - Math.pow(v, 1.85)) * (v < 0.08 ? 0.65 + (v / 0.08) * 0.35 : 1);
      archY = Math.sin(v * Math.PI * 0.7) * 0.18 - Math.pow(v, 2.3) * 0.34;
    } else if (species === 'red_lettuce') {
      // Broad cupped obovate lettuce leaf with gentle margin undulation
      halfWidth = 0.5 * Math.sin(Math.pow(v, 0.85) * Math.PI);
      archY = Math.sin(v * Math.PI * 0.9) * 0.16 - v * v * 0.12;
    } else {
      // Ovate-acuminate leaflet (Dwarf Tomato / Soybean)
      halfWidth = 0.5 * Math.sin(Math.pow(v, 0.58) * Math.PI);
      archY = Math.sin(v * Math.PI * 0.85) * 0.12 - v * v * 0.15;
    }

    for (let j = 0; j <= segW; j++) {
      const u = j / segW;
      const xNorm = (u - 0.5) * 2; // -1..1
      const x = xNorm * halfWidth;
      // Cupping / midrib crease
      const cupFactor = species === 'red_lettuce' ? 0.085 : 0.042;
      const ruffle =
        species === 'red_lettuce' && Math.abs(xNorm) > 0.65
          ? Math.sin(v * Math.PI * 4) * 0.028 * Math.abs(xNorm)
          : 0;
      const crease = Math.abs(xNorm) * cupFactor * Math.sin(v * Math.PI);
      const y = archY + crease + ruffle;
      const z = v;

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = segW + 1;
  for (let i = 0; i < segL; i++) {
    for (let j = 0; j < segW; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Procedural substrate bed CanvasTexture (hydroponic channels or lunar regolith grains)
function createSubstrateTexture(
  substrateId: string,
  baseHex: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (substrateId === 'hydroponic_nft') {
      // Precision NFT channels & net-pot slots
      ctx.fillStyle = '#334155';
      for (let y = 24; y < canvas.height; y += 52) {
        ctx.fillRect(16, y, canvas.width - 32, 34);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 2;
        ctx.strokeRect(16, y, canvas.width - 32, 34);
      }
      ctx.fillStyle = '#1e293b';
      for (let y = 41; y < canvas.height; y += 52) {
        for (let x = 44; x < canvas.width - 30; x += 54) {
          ctx.beginPath();
          ctx.arc(x, y, 10, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      // Granular basaltic/anorthositic lunar regolith or sintered porous ceramic texture
      let s = 4219;
      const rand = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
      for (let i = 0; i < 4200; i++) {
        const x = rand() * canvas.width;
        const y = rand() * canvas.height;
        const r = 0.8 + rand() * 2.4;
        const v = Math.round(55 + rand() * 68);
        ctx.fillStyle = `rgba(${v}, ${v + 2}, ${v + 4}, ${0.22 + rand() * 0.3})`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Subtle irrigation drip lines
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.lineWidth = 3;
      for (let y = 40; y < canvas.height; y += 64) {
        ctx.beginPath();
        ctx.moveTo(12, y);
        ctx.lineTo(canvas.width - 12, y);
        ctx.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

// Procedural subtle radial contact shadow plane texture
function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(128, 128, 14, 128, 128, 122);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0.58)');
    grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.25)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Compute spectral RGB tint from Red/Blue/Far-Red percentages
function getLedSpectrumColor(redPct: number, farRedPct: number, isSolar: boolean): THREE.Color {
  if (isSolar) {
    return new THREE.Color('#fff5e0');
  }
  const r = Math.min(1, 0.52 + (redPct / 100) * 0.48 + farRedPct * 0.008);
  const b = Math.min(1, 0.48 + ((100 - redPct) / 100) * 0.52);
  const g = Math.max(0.28, 0.56 - Math.abs(redPct - 62) * 0.005);
  return new THREE.Color(r, g, b);
}

export const HeliosViewport3D: React.FC<HeliosViewport3DProps> = ({
  result,
  overlayMode,
  onOverlayModeChange,
  diurnalHour,
  onDiurnalHourChange,
  isDark,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [selectedLeaf, setSelectedLeaf] = useState<LeafPrimitive | null>(null);
  const [showRays, setShowRays] = useState(true);
  const [showEnclosure, setShowEnclosure] = useState(true);
  const [clearRootBox, setClearRootBox] = useState(false);
  const [showSoilVolume, setShowSoilVolume] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [activeCamera, setActiveCamera] = useState<CameraPresetId>('bay');
  const [webglError, setWebglError] = useState<string | null>(null);

  // Refs bridging React state into stable Three.js lifecycle
  const resultRef = useRef(result);
  resultRef.current = result;
  const overlayRef = useRef(overlayMode);
  overlayRef.current = overlayMode;

  const sceneApiRef = useRef<{
    syncScene: (
      res: SimulationResult,
      mode: OverlayMode,
      rays: boolean,
      enclosure: boolean,
      dark: boolean,
      clearBox: boolean,
      showSoil: boolean
    ) => void;
    flyToPreset: (preset: CameraPresetId) => void;
    highlightLeaf: (leaf: LeafPrimitive | null) => void;
  } | null>(null);

  // Initialize Three.js WebGL scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('WebGL context could not be initialized on this device.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 520);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(isDark ? '#080B12' : '#EEF3F8');
    scene.fog = new THREE.FogExp2(isDark ? '#080B12' : '#EEF3F8', 0.14);

    // Mandatory studio environment reflections via RoomEnvironment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 520),
      0.05,
      40
    );
    camera.position.set(...CAMERA_PRESETS.bay.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.bay.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 0.55;
    controls.maxDistance = 4.6;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    // 3-Point studio + growth-bay lighting rig
    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff4e6, 1.35);
    keyLight.position.set(2.4, 3.6, 2.1);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 10;
    keyLight.shadow.camera.left = -1.6;
    keyLight.shadow.camera.right = 1.6;
    keyLight.shadow.camera.top = 1.6;
    keyLight.shadow.camera.bottom = -1.6;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x67e8f9, 0.55);
    rimLight.position.set(-2.5, 1.8, -2.0);
    scene.add(rimLight);

    // Overhead luminaire point light (reflects live PPFD & spectrum)
    const bayLight = new THREE.PointLight(0xffb4e6, 1.6, 3.2, 1.6);
    bayLight.position.set(0, 0.56, 0);
    scene.add(bayLight);

    // Deck floor & metric coordinate grid
    const deckGeo = new THREE.PlaneGeometry(14, 14);
    const deckMat = new THREE.MeshStandardMaterial({
      color: isDark ? 0x0c111c : 0xe2e8f0,
      roughness: 0.88,
      metalness: 0.12,
    });
    const deckMesh = new THREE.Mesh(deckGeo, deckMat);
    deckMesh.rotation.x = -Math.PI / 2;
    deckMesh.position.y = -0.22;
    deckMesh.receiveShadow = true;
    scene.add(deckMesh);

    const gridHelper = new THREE.GridHelper(6, 30, 0x334155, 0x1e293b);
    gridHelper.position.y = -0.205;
    (gridHelper.material as THREE.Material).transparent = true;
    (gridHelper.material as THREE.Material).opacity = 0.45;
    scene.add(gridHelper);

    // Contact shadow plane directly under growth bay plinth
    const contactShadowTex = createContactShadowTexture();
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 1.85),
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
      })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = -0.44;
    scene.add(contactShadow);

    // =========================================================================
    // COMPOSITE MULTI-PART LUNAR GROWTH CHAMBER (THREE.Group, 10+ distinct parts)
    // =========================================================================
    const chamberGroup = new THREE.Group();
    scene.add(chamberGroup);

    const frameMetalMat = new THREE.MeshPhysicalMaterial({
      color: 0x94a3b8,
      metalness: 0.86,
      roughness: 0.24,
      clearcoat: 0.15,
    });
    const darkChassisMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.48,
      roughness: 0.56,
    });
    const accentCopperMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      metalness: 0.65,
      roughness: 0.3,
    });

    // 1. Structural Base Plinth & Extended Root-Zone Growth Box (y = -0.42 to 0.02)
    const plinthBase = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.08, 1.18), darkChassisMat);
    plinthBase.position.set(0, -0.38, 0);
    plinthBase.castShadow = true;
    plinthBase.receiveShadow = true;
    chamberGroup.add(plinthBase);

    const trayRim = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.04, 1.12), frameMetalMat);
    trayRim.position.set(0, -0.005, 0);
    trayRim.castShadow = true;
    trayRim.receiveShadow = true;
    chamberGroup.add(trayRim);

    // Extended root-box lower frame rails & toggleable opaque/clear walls (y = -0.34 to 0.0)
    const rootBoxWallMat = new THREE.MeshPhysicalMaterial({
      color: 0x1e293b,
      metalness: 0.35,
      roughness: 0.45,
      transparent: false,
      opacity: 1.0,
      side: THREE.DoubleSide,
    });
    const rootBoxWallsGroup = new THREE.Group();
    const boxWallFront = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.34, 0.014), rootBoxWallMat);
    boxWallFront.position.set(0, -0.17, 0.525);
    const boxWallBack = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.34, 0.014), rootBoxWallMat);
    boxWallBack.position.set(0, -0.17, -0.525);
    const boxWallLeft = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.34, 1.04), rootBoxWallMat);
    boxWallLeft.position.set(-0.825, -0.17, 0);
    const boxWallRight = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.34, 1.04), rootBoxWallMat);
    boxWallRight.position.set(0.825, -0.17, 0);
    rootBoxWallsGroup.add(boxWallFront, boxWallBack, boxWallLeft, boxWallRight);
    chamberGroup.add(rootBoxWallsGroup);

    // 2. Substrate / Soil-Regolith Volume (top surface + 30cm root-zone bed, toggleable off to reveal roots)
    const substrateMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0.05,
    });
    const substrateMesh = new THREE.Mesh(new THREE.BoxGeometry(1.60, 0.02, 1.00), substrateMat);
    substrateMesh.position.set(0, 0.008, 0);
    substrateMesh.receiveShadow = true;
    chamberGroup.add(substrateMesh);

    const soilVolumeMesh = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.30, 0.98), substrateMat);
    soilVolumeMesh.position.set(0, -0.155, 0);
    chamberGroup.add(soilVolumeMesh);

    // 3. Four Vertical Corner Struts + Machined Brackets
    const strutGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.04, 12);
    const collarGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.04, 12);
    const corners: Array<[number, number]> = [
      [-0.84, -0.54],
      [0.84, -0.54],
      [-0.84, 0.54],
      [0.84, 0.54],
    ];
    for (const [cx, cz] of corners) {
      const strut = new THREE.Mesh(strutGeo, frameMetalMat);
      strut.position.set(cx, 0.42, cz);
      strut.castShadow = true;
      chamberGroup.add(strut);

      const collarLow = new THREE.Mesh(collarGeo, darkChassisMat);
      collarLow.position.set(cx, -0.04, cz);
      chamberGroup.add(collarLow);

      const collarTop = new THREE.Mesh(collarGeo, darkChassisMat);
      collarTop.position.set(cx, 0.92, cz);
      chamberGroup.add(collarTop);
    }

    // 4. Top Canopy Rail Frame
    const railLongGeo = new THREE.BoxGeometry(1.74, 0.035, 0.035);
    const railShortGeo = new THREE.BoxGeometry(0.035, 0.035, 1.12);
    const topRailF = new THREE.Mesh(railLongGeo, frameMetalMat);
    topRailF.position.set(0, 0.93, 0.54);
    const topRailB = new THREE.Mesh(railLongGeo, frameMetalMat);
    topRailB.position.set(0, 0.93, -0.54);
    const topRailL = new THREE.Mesh(railShortGeo, frameMetalMat);
    topRailL.position.set(-0.84, 0.93, 0);
    const topRailR = new THREE.Mesh(railShortGeo, frameMetalMat);
    topRailR.position.set(0.84, 0.93, 0);
    chamberGroup.add(topRailF, topRailB, topRailL, topRailR);

    // 5. Nutrient & Coolant Manifold Pipe on left flank
    const manifoldCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.92, -0.14, 0.36),
      new THREE.Vector3(-0.92, -0.02, 0.36),
      new THREE.Vector3(-0.92, -0.02, -0.36),
      new THREE.Vector3(-0.92, -0.14, -0.36),
    ]);
    const manifoldMesh = new THREE.Mesh(
      new THREE.TubeGeometry(manifoldCurve, 24, 0.016, 10, false),
      accentCopperMat
    );
    chamberGroup.add(manifoldMesh);

    // 6. Aspirated Microclimate Sensor Mast (Temp / RH / CO2 / Anemometer probe)
    const mastGroup = new THREE.Group();
    mastGroup.position.set(0.76, 0.02, -0.44);
    const mastPole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.42, 8), frameMetalMat);
    mastPole.position.y = 0.21;
    mastGroup.add(mastPole);
    for (let p = 0; p < 3; p++) {
      const shieldPlate = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.028, 0.008, 12),
        frameMetalMat
      );
      shieldPlate.position.y = 0.34 + p * 0.018;
      mastGroup.add(shieldPlate);
    }
    chamberGroup.add(mastGroup);

    // 7. Movable Overhead LED Luminaire / Solar Collector Assembly
    const luminaireGroup = new THREE.Group();
    luminaireGroup.position.y = 0.56;
    chamberGroup.add(luminaireGroup);

    const lampHousing = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.045, 0.94), darkChassisMat);
    lampHousing.castShadow = true;
    luminaireGroup.add(lampHousing);

    // Heatsink cooling fins on top of LED fixture
    for (let f = -6; f <= 6; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.026, 0.88), frameMetalMat);
      fin.position.set(f * 0.11, 0.032, 0);
      luminaireGroup.add(fin);
    }

    // 4 Emissive LED spectrum bars facing downward
    const ledEmitMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xff88cc,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });
    for (let b = -1.5; b <= 1.5; b += 1) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.014, 0.075), ledEmitMat);
      bar.position.set(0, -0.026, b * 0.22);
      luminaireGroup.add(bar);
    }

    // Suspension cables connecting luminaire up to top rail
    const cableGeo = new THREE.CylinderGeometry(0.004, 0.004, 1, 6);
    const cables: THREE.Mesh[] = [];
    const cableOffsets: Array<[number, number]> = [
      [-0.72, -0.42],
      [0.72, -0.42],
      [-0.72, 0.42],
      [0.72, 0.42],
    ];
    for (const [ox, oz] of cableOffsets) {
      const cable = new THREE.Mesh(cableGeo, frameMetalMat);
      cable.position.set(ox, 0.75, oz);
      chamberGroup.add(cable);
      cables.push(cable);
    }

    // 8. Cutaway Pressurized Enclosure Glass Panels + Rear Airflow Plenum
    const enclosureGroup = new THREE.Group();
    chamberGroup.add(enclosureGroup);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      metalness: 0.05,
      roughness: 0.1,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(1.68, 0.92), glassMat);
    backWall.position.set(0, 0.47, -0.54);
    backWall.renderOrder = 4;
    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(1.08, 0.92), glassMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-0.84, 0.47, 0);
    leftWall.renderOrder = 4;
    enclosureGroup.add(backWall, leftWall);

    // Airflow plenum vent louver box on rear wall (LunarLeaf-CFD forced convection fan bank)
    const fanPlenum = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.14, 0.045), darkChassisMat);
    fanPlenum.position.set(0, 0.24, -0.555);
    enclosureGroup.add(fanPlenum);
    for (let v = -2; v <= 2; v++) {
      const fanRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.045, 0.007, 8, 18),
        accentCopperMat
      );
      fanRing.position.set(v * 0.24, 0.24, -0.53);
      enclosureGroup.add(fanRing);
    }

    // =========================================================================
    // CANOPY INSTANCED MESHES (3D Leaves + Grounded Stems + Ray Lines + Selection Ring)
    // =========================================================================
    let leafGeo = createSpeciesLeafGeometry('red_lettuce');
    let lastSpeciesId: CropSpeciesId | '' = 'red_lettuce';
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.52,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });

    const stemGeo = new THREE.CylinderGeometry(0.004, 0.006, 1, 6);
    const stemMat = new THREE.MeshStandardMaterial({
      color: 0x3b6633,
      roughness: 0.78,
      metalness: 0.02,
    });

    const MAX_LEAVES = 640;
    const leafInstanced = new THREE.InstancedMesh(leafGeo, leafMat, MAX_LEAVES);
    leafInstanced.castShadow = !isSoftwareGl;
    leafInstanced.receiveShadow = !isSoftwareGl;
    leafInstanced.frustumCulled = false;
    leafInstanced.count = 0;
    chamberGroup.add(leafInstanced);

    const stemInstanced = new THREE.InstancedMesh(stemGeo, stemMat, 64);
    stemInstanced.frustumCulled = false;
    stemInstanced.count = 0;
    chamberGroup.add(stemInstanced);

    // OpenSimRoot 3D Root System InstancedMesh
    const MAX_ROOTS = 3000;
    const rootGeo = new THREE.CylinderGeometry(0.72, 1.0, 1, 5);
    const rootMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.02,
    });
    const rootInstanced = new THREE.InstancedMesh(rootGeo, rootMat, MAX_ROOTS);
    rootInstanced.frustumCulled = false;
    rootInstanced.count = 0;
    chamberGroup.add(rootInstanced);

    // Ray-tracing flux lines (Helios RadiationModel visual)
    const rayLineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.34,
    });
    const rayLinesGeo = new THREE.BufferGeometry();
    const rayLines = new THREE.LineSegments(rayLinesGeo, rayLineMat);
    chamberGroup.add(rayLines);

    // Selection marker ring for clicked leaf primitive
    const reticleGeo = new THREE.RingGeometry(0.024, 0.032, 24);
    const reticleMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const reticleMesh = new THREE.Mesh(reticleGeo, reticleMat);
    reticleMesh.visible = false;
    reticleMesh.renderOrder = 10;
    chamberGroup.add(reticleMesh);

    // =========================================================================
    // ON-DEMAND RENDER LOOP WITH SOFTWARE-WEBGL PACING & SMOOTH CAMERA DAMPING
    // =========================================================================
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let isCameraFlying = false;
    let disposed = false;
    let activeSubstrateTex: THREE.CanvasTexture | null = null;
    let lastSubstrateId = '';

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    let lastTs = performance.now();

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (disposed) return;
        const dt = Math.min(0.06, Math.max(0.008, (now - lastTs) / 1000));
        lastTs = now;
        renderDirty = false;

        let needsMoreFrames = false;
        if (isCameraFlying) {
          const alpha = 1 - Math.exp(-7.5 * dt);
          camera.position.lerp(_targetCamPos, alpha);
          controls.target.lerp(_targetLook, alpha);
          if (
            camera.position.distanceTo(_targetCamPos) < 0.008 &&
            controls.target.distanceTo(_targetLook) < 0.008
          ) {
            camera.position.copy(_targetCamPos);
            controls.target.copy(_targetLook);
            isCameraFlying = false;
          } else {
            needsMoreFrames = true;
          }
        }

        if (reticleMesh.visible) {
          reticleMesh.lookAt(camera.position);
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsMoreFrames) {
            requestRender();
          }
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('start', () => {
      isCameraFlying = false;
    });
    controls.addEventListener('change', requestRender);

    // Sync simulation data to 3D geometry & heatmap instance colors
    function syncScene(
      res: SimulationResult,
      mode: OverlayMode,
      raysVisible: boolean,
      enclosureVisible: boolean,
      darkTheme: boolean,
      clearBox: boolean,
      showSoil: boolean
    ) {
      const { params, leaves, roots, ranges } = res;
      const sp = CROP_SPECIES[params.species];
      const sub = SUBSTRATES[params.substrate];

      // Theme sync
      const bgHex = darkTheme ? '#080B12' : '#EEF3F8';
      scene.background = new THREE.Color(bgHex);
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.set(bgHex);
      }
      deckMat.color.set(darkTheme ? 0x0c111c : 0xdde5ef);

      // Substrate texture update only when substrate changes
      if (lastSubstrateId !== params.substrate) {
        if (activeSubstrateTex) activeSubstrateTex.dispose();
        activeSubstrateTex = createSubstrateTexture(
          params.substrate,
          sub.bedColorHex,
          renderer.capabilities.getMaxAnisotropy()
        );
        substrateMat.map = activeSubstrateTex;
        substrateMat.needsUpdate = true;
        lastSubstrateId = params.substrate;
      }

      // Position overhead luminaire according to lampHeightCm
      const lampY = Math.max(0.32, Math.min(0.86, params.lampHeightCm / 100));
      luminaireGroup.position.y = lampY;
      const cableLen = Math.max(0.05, 0.93 - lampY);
      for (const cable of cables) {
        cable.scale.set(1, cableLen, 1);
        cable.position.y = lampY + cableLen / 2;
      }

      // Luminaire spectral glow & intensity synced to diurnal hour & spectrum
      const hourFactor = getDiurnalLightFactor(params, params.diurnalHour);
      const specColor = getLedSpectrumColor(
        params.redBlueRatio,
        params.farRedFraction,
        params.lightMode === 'lunar_solar_collector'
      );
      ledEmitMat.emissive.copy(specColor);
      ledEmitMat.emissiveIntensity = hourFactor > 0 ? 0.45 + hourFactor * (params.ppfd / 500) * 1.45 : 0.04;
      bayLight.color.copy(specColor);
      bayLight.position.y = lampY - 0.05;
      bayLight.intensity = hourFactor > 0 ? 0.5 + hourFactor * (params.ppfd / 500) * 1.8 : 0.15;

      enclosureGroup.visible = enclosureVisible;

      // Extended Root Box walls (opaque chassis vs clear glass) & Soil volume visibility
      if (clearBox) {
        rootBoxWallMat.color.setHex(0xbae6fd);
        rootBoxWallMat.transparent = true;
        rootBoxWallMat.opacity = 0.16;
        rootBoxWallMat.depthWrite = false;
        rootBoxWallMat.roughness = 0.12;
        rootBoxWallMat.metalness = 0.08;
      } else {
        rootBoxWallMat.color.setHex(0x1e293b);
        rootBoxWallMat.transparent = false;
        rootBoxWallMat.opacity = 1.0;
        rootBoxWallMat.depthWrite = true;
        rootBoxWallMat.roughness = 0.55;
        rootBoxWallMat.metalness = 0.4;
      }
      rootBoxWallMat.needsUpdate = true;
      substrateMesh.visible = showSoil;
      soilVolumeMesh.visible = showSoil;

      if (params.species !== lastSpeciesId) {
        const nextGeo = createSpeciesLeafGeometry(params.species);
        leafInstanced.geometry = nextGeo;
        leafGeo.dispose();
        leafGeo = nextGeo;
        lastSpeciesId = params.species;
      }

      // Update Leaf InstancedMesh transforms & biophysical colors
      const count = Math.min(MAX_LEAVES, leaves.length);
      leafInstanced.count = count;
      _baseColor.set(sp.baseAlbedoHex);
      _stressColor.set(sp.stressedAlbedoHex);

      // Track plant stems (one vertical grounded stem per unique plantIndex)
      const plantBaseMap = new Map<number, { x: number; z: number; maxY: number }>();

      for (let i = 0; i < count; i++) {
        const l = leaves[i];
        _dummy.position.set(l.x, l.y + 0.02, l.z);
        _dummy.rotation.set(-l.rotX, l.rotY, l.rotZ, 'YXZ');
        _dummy.scale.set(l.widthM * 1.15, l.lengthM * 0.9, l.lengthM * 1.15);
        _dummy.updateMatrix();
        leafInstanced.setMatrixAt(i, _dummy.matrix);

        // Compute instance color
        if (mode === 'albedo') {
          _color.copy(_stressColor).lerp(_baseColor, l.chlorophyllHealth);
          // Slight natural per-leaf variation
          const shade = 0.86 + ((l.id * 17) % 19) * 0.014;
          _color.multiplyScalar(shade);
        } else {
          const r = ranges[mode];
          let val = 0;
          if (mode === 'ppfd') val = l.absorbedPPFD;
          else if (mode === 'leaf_temp') val = l.leafTempC;
          else if (mode === 'photosynthesis') val = l.photosynthesisAn;
          else if (mode === 'stomatal') val = l.stomatalGs;
          else if (mode === 'boundary_layer') val = l.boundaryLayerGb;

          const t = (val - r.min) / Math.max(1e-4, r.max - r.min);
          const [rr, gg, bb] = sampleColormap(mode, t);
          _color.setRGB(rr / 255, gg / 255, bb / 255);
        }
        leafInstanced.setColorAt(i, _color);

        const existing = plantBaseMap.get(l.plantIndex);
        if (!existing) {
          plantBaseMap.set(l.plantIndex, { x: l.x, z: l.z, maxY: l.y });
        } else {
          existing.x = existing.x * 0.75 + l.x * 0.25;
          existing.z = existing.z * 0.75 + l.z * 0.25;
          existing.maxY = Math.max(existing.maxY, l.y);
        }
      }

      leafInstanced.instanceMatrix.needsUpdate = true;
      if (leafInstanced.instanceColor) leafInstanced.instanceColor.needsUpdate = true;

      // Grounded stems anchored at substrate surface (y = 0.02), clamped below luminaire
      const isRosette = params.species === 'arabidopsis' || params.species === 'red_lettuce';
      const maxStemTop = lampY - 0.045;
      let stemIdx = 0;
      plantBaseMap.forEach((p) => {
        if (stemIdx >= 64) return;
        const rawH = isRosette ? 0.008 : Math.max(0.03, p.maxY * 0.78);
        const h = Math.max(0.006, Math.min(rawH, maxStemTop - 0.02));
        const rScale = isRosette ? 0.55 : 1;
        _dummy.position.set(p.x, 0.02 + h / 2, p.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(rScale, h, rScale);
        _dummy.updateMatrix();
        stemInstanced.setMatrixAt(stemIdx++, _dummy.matrix);
      });
      stemInstanced.count = stemIdx;
      stemInstanced.instanceMatrix.needsUpdate = true;

      // Update OpenSimRoot 3D Root Segments
      const rootCount = Math.min(MAX_ROOTS, roots.length);
      rootInstanced.count = rootCount;
      for (let i = 0; i < rootCount; i++) {
        const seg = roots[i];
        _rootStart.set(seg.x0, seg.y0, seg.z0);
        _rootEnd.set(seg.x1, seg.y1, seg.z1);
        _rootDir.subVectors(_rootEnd, _rootStart);
        const len = Math.max(0.002, _rootDir.length());
        _rootDir.divideScalar(len);
        _dummy.position.addVectors(_rootStart, _rootEnd).multiplyScalar(0.5);
        _dummy.quaternion.setFromUnitVectors(_upVec, _rootDir);
        const rVis = seg.radiusM * 1.65;
        _dummy.scale.set(rVis, len, rVis);
        _dummy.updateMatrix();
        rootInstanced.setMatrixAt(i, _dummy.matrix);

        if (seg.order === 0) _color.copy(_rootColor0);
        else if (seg.order === 1) _color.copy(_rootColor1);
        else _color.copy(_rootColor2);
        rootInstanced.setColorAt(i, _color);
      }
      rootInstanced.instanceMatrix.needsUpdate = true;
      if (rootInstanced.instanceColor) rootInstanced.instanceColor.needsUpdate = true;
      _dummy.quaternion.identity();

      // Update Helios RadiationModel Monte Carlo light rays (sampled 42 rays)
      rayLines.visible = raysVisible && hourFactor > 0;
      if (rayLines.visible && count > 0) {
        const rayCount = Math.min(44, count);
        const step = Math.max(1, Math.floor(count / rayCount));
        const pts: number[] = [];
        const solarAz = ((params.diurnalHour - 12) / 12) * Math.PI * 0.7;
        const xShift = params.lightMode === 'lunar_solar_collector' ? Math.sin(solarAz) * 0.35 : 0;

        for (let i = 0; i < count && pts.length / 6 < rayCount; i += step) {
          const l = leaves[i];
          const srcX = Math.max(-0.72, Math.min(0.72, l.x + xShift));
          const srcZ = Math.max(-0.42, Math.min(0.42, l.z));
          pts.push(srcX, lampY - 0.03, srcZ, l.x, l.y + 0.03, l.z);
        }
        rayLinesGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        rayLinesGeo.computeBoundingSphere();
        rayLineMat.color.copy(specColor);
      }

      requestRender();
    }

    function flyToPreset(presetId: CameraPresetId) {
      const p = CAMERA_PRESETS[presetId];
      _targetCamPos.set(...p.pos);
      _targetLook.set(...p.target);
      isCameraFlying = true;
      requestRender();
    }

    function highlightLeaf(leaf: LeafPrimitive | null) {
      if (!leaf) {
        reticleMesh.visible = false;
      } else {
        reticleMesh.position.set(leaf.x, leaf.y + 0.045, leaf.z);
        reticleMesh.visible = true;
      }
      requestRender();
    }

    sceneApiRef.current = { syncScene, flyToPreset, highlightLeaf };

    // Click-to-probe individual 3D leaf primitive via Raycaster
    let pointerDownPos = { x: 0, y: 0 };
    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return; // Ignore orbit drag
      const rect = renderer.domElement.getBoundingClientRect();
      _ndc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _ndc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      _raycaster.setFromCamera(_ndc, camera);
      const hits = _raycaster.intersectObject(leafInstanced, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const leaf = resultRef.current.leaves[hits[0].instanceId];
        if (leaf) {
          setSelectedLeaf(leaf);
          highlightLeaf(leaf);
        }
      } else {
        setSelectedLeaf(null);
        highlightLeaf(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // WebGL context loss guard
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglError('WebGL context interrupted. Reload to restore the 3D canopy.');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    // Responsive ResizeObserver
    const ro = new ResizeObserver(() => {
      if (!container || disposed) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w < 10 || h < 10) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);

    // Initial sync & shader warm-up
    syncScene(resultRef.current, overlayRef.current, true, true, isDark, false, true);
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      envTex.dispose();
      contactShadowTex.dispose();
      if (activeSubstrateTex) activeSubstrateTex.dispose();
      leafGeo.dispose();
      leafMat.dispose();
      stemGeo.dispose();
      stemMat.dispose();
      rootGeo.dispose();
      rootMat.dispose();
      rootBoxWallMat.dispose();
      rayLinesGeo.dispose();
      rayLineMat.dispose();
      renderer.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-sync 3D canopy & heatmap whenever simulation results, overlay mode, or toggles change
  useEffect(() => {
    sceneApiRef.current?.syncScene(
      result,
      overlayMode,
      showRays,
      showEnclosure,
      isDark,
      clearRootBox,
      showSoilVolume
    );
    if (selectedLeaf) {
      const updated = result.leaves[selectedLeaf.id] ?? null;
      setSelectedLeaf(updated);
      sceneApiRef.current?.highlightLeaf(updated);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, overlayMode, showRays, showEnclosure, isDark, clearRootBox, showSoilVolume]);

  const handleCameraPreset = (preset: CameraPresetId) => {
    setActiveCamera(preset);
    sceneApiRef.current?.flyToPreset(preset);
  };

  const activeRange = overlayMode !== 'albedo' ? result.ranges[overlayMode] : null;
  const hourStr = `${String(Math.floor(diurnalHour)).padStart(2, '0')}:00`;
  const lightActive = getDiurnalLightFactor(result.params, diurnalHour) > 0;

  return (
    <div className="relative w-full h-full min-h-[430px] overflow-hidden bg-slate-100 dark:bg-[#080B12] select-none">
      {/* Isolated Three.js Canvas Mount */}
      <div
        ref={containerRef}
        className="w-full h-full cursor-crosshair"
        aria-label="Interactive 3D Helios lunar plant canopy viewport"
      />

      {/* Graceful WebGL fallback */}
      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/90 p-6 text-center">
          <div className="max-w-sm border border-slate-700 bg-slate-900 p-5 rounded-lg">
            <p className="text-sm font-semibold text-slate-100">3D Viewport Unavailable</p>
            <p className="mt-1.5 text-xs text-slate-400">{webglError}</p>
          </div>
        </div>
      )}

      {/* Top-Left Minimal Scene Spec Readout (unboxed clean metadata, no backdrop-filter) */}
      <div className="pointer-events-none absolute top-3.5 left-4 z-10 flex flex-col gap-0.5">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
          <span>{CROP_SPECIES[result.params.species].name}</span>
          <span className="text-slate-400 dark:text-slate-500">·</span>
          <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {result.summary.leafCount} leaves · {result.rootSummary.segmentCount} roots (depth{' '}
            {result.rootSummary.maxRootDepthCm} cm)
          </span>
          <span className="text-slate-400 dark:text-slate-500">·</span>
          <span className="font-mono tabular-nums text-cyan-700 dark:text-cyan-400">
            {result.params.gravityG.toFixed(3)} g
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
          <span>Click any leaf to inspect Helios fluxes</span>
          <span>/</span>
          <span>
            {hourStr} ({lightActive ? 'Lights On' : 'Dark Phase'})
          </span>
        </div>
      </div>

      {/* Top-Right Leaf Primitive Inspector (appears on click) */}
      {selectedLeaf && (
        <div className="absolute top-3.5 right-4 z-20 w-64 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#0F141F]/95 p-3 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Crosshair className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
              <span>Leaf Primitive #{selectedLeaf.id}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedLeaf(null);
                sceneApiRef.current?.highlightLeaf(null);
              }}
              className="p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              aria-label="Close leaf inspector"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Height z</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {(selectedLeaf.y * 100).toFixed(1)} cm
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Absorbed PPFD</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {selectedLeaf.absorbedPPFD.toFixed(0)} µmol
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Leaf Temp</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {selectedLeaf.leafTempC.toFixed(2)} °C
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Net An</dt>
              <dd className="font-mono tabular-nums font-medium text-cyan-700 dark:text-cyan-400">
                {selectedLeaf.photosynthesisAn.toFixed(2)} µmol
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Stomatal gs</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {selectedLeaf.stomatalGs.toFixed(3)} mol
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Boundary gb</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {selectedLeaf.boundaryLayerGb.toFixed(3)} mol
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Transpiration</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {selectedLeaf.transpirationE.toFixed(2)} mmol
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Leaf VPD</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {selectedLeaf.vpdKpa.toFixed(2)} kPa
              </dd>
            </div>
          </dl>
        </div>
      )}

      {/* Scientific Colorbar Scale Legend (when biophysical heatmap is active) */}
      {activeRange && overlayMode !== 'albedo' && (
        <div
          className={`pointer-events-none absolute left-4 z-10 w-56 rounded-md border border-slate-300 dark:border-slate-800 bg-white/95 dark:bg-[#0F141F]/95 px-3 py-2 transition-all duration-200 ${
            dockCollapsed ? 'bottom-12' : 'bottom-24'
          }`}
        >
          <div className="flex items-baseline justify-between text-[11px]">
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {activeRange.label}
            </span>
            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {activeRange.unit}
            </span>
          </div>
          <div
            className="mt-1.5 h-2 w-full rounded-sm"
            style={{ background: getColormapCssGradient(overlayMode) }}
          />
          <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-400">
            <span>{activeRange.min}</span>
            <span>{((activeRange.min + activeRange.max) / 2).toFixed(1)}</span>
            <span>{activeRange.max}</span>
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock (Zero Viewport Occlusion, no backdrop-filter) */}
      <div className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 flex flex-col items-center max-w-[96%]">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="mb-1 flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#0F141F]/95 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" />
              <span>Show Controls</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" />
              <span>Hide Controls</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <div className="flex flex-wrap items-center justify-center gap-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-[#0F141F]/95 px-3 py-2 shadow-sm">
            {/* Heatmap Overlay Selector */}
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#080B12] p-0.5 rounded-md border border-slate-200 dark:border-slate-800">
              {OVERLAY_OPTIONS.map((opt) => {
                const active = overlayMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onOverlayModeChange(opt.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-cyan-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" />

            {/* Camera View Presets */}
            <div className="flex items-center gap-1">
              <Camera className="h-3.5 w-3.5 text-slate-400 mr-0.5 hidden sm:block" />
              {(Object.keys(CAMERA_PRESETS) as CameraPresetId[]).map((pid) => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => handleCameraPreset(pid)}
                  className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                    activeCamera === pid
                      ? 'border-cyan-500/60 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {CAMERA_PRESETS[pid].label}
                </button>
              ))}
            </div>

            <div className="h-4 w-px bg-slate-200 dark:bg-slate-800 hidden sm:block" />

            {/* Scene Layer Toggles & Diurnal Time Scrubber */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowRays((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                  showRays
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                <Sun className="h-3 w-3" />
                <span>Rays</span>
              </button>

              <button
                type="button"
                onClick={() => setShowEnclosure((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                  showEnclosure
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                }`}
              >
                {showEnclosure ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                <span>Bay Wall</span>
              </button>

              <button
                type="button"
                onClick={() => setClearRootBox((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                  clearRootBox
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                }`}
                title="Toggle root growth box walls between opaque and clear glass"
              >
                {clearRootBox ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                <span>Clear Box</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSoilVolume((v) => !v)}
                className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                  !showSoilVolume
                    ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                }`}
                title="Toggle soil/regolith volume off to reveal 3D roots"
              >
                <span>{showSoilVolume ? 'Hide Soil' : 'Soil Off'}</span>
              </button>

              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 pl-1">
                <span className="font-mono tabular-nums whitespace-nowrap">{hourStr}</span>
                <input
                  type="range"
                  min={0}
                  max={23}
                  step={1}
                  value={diurnalHour}
                  onChange={(e) => onDiurnalHourChange(Number(e.target.value))}
                  className="w-20"
                  aria-label="Diurnal simulation hour"
                />
              </label>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
