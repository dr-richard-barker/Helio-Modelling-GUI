import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Droplets,
  Pause,
  Play,
  RotateCcw,
  StepForward,
  Upload,
  Wind,
} from 'lucide-react';
import {
  LbmAirSolver,
  WateringSoilSolver,
  type CfdFieldView,
  type CfdGeometryMode,
  type CvAnalysisMetrics,
  type LbmDiagnostics,
} from '../engine/cfdSolver';
import { CROP_SPECIES, SUBSTRATES } from '../engine/presets';
import type { SimulationResult } from '../engine/types';

interface LunarLeafCFDViewProps {
  result: SimulationResult;
}

type CfdSubMode = 'air_cfd' | 'watering_cv';

function turboColor(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const r = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * x - 3))));
  const g = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * x - 2))));
  const b = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * x - 1))));
  return [r, g, b];
}

export const LunarLeafCFDView: React.FC<LunarLeafCFDViewProps> = ({ result }) => {
  const { params } = result;
  const [subMode, setSubMode] = useState<CfdSubMode>('air_cfd');

  // --- Air CFD state ---
  const defaultGeom: CfdGeometryMode =
    params.species === 'arabidopsis' || params.species === 'red_lettuce' ? 'rosette' : 'canopy';
  const [geomMode, setGeomMode] = useState<CfdGeometryMode>(defaultGeom);
  const [fieldView, setFieldView] = useState<CfdFieldView>('h2o');
  const [airRunning, setAirRunning] = useState(true);
  const [diag, setDiag] = useState<LbmDiagnostics>({
    step: 0,
    meanVelocityMs: params.airflowMs,
    boundaryLayerThicknessMm: 4.5,
    lbmGbMolM2S: result.summary.meanBoundaryLayerGb,
    meanScalarH2o: 12,
    meanScalarCo2Ppm: params.co2Ppm,
  });

  const airCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const solverRef = useRef<LbmAirSolver | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  // --- Watering & CV state ---
  const [cvRunning, setCvRunning] = useState(true);
  const [cvAutoIrrigate, setCvAutoIrrigate] = useState(true);
  const [exgThreshold, setExgThreshold] = useState(24);
  const [targetMoisturePct, setTargetMoisturePct] = useState(58);
  const [meanMoisturePct, setMeanMoisturePct] = useState(65);
  const [pulseCount, setPulseCount] = useState(0);
  const [uploadedImageUrl, setUploadedImageUrl] = useState<string | null>(null);
  const [cvMetrics, setCvMetrics] = useState<CvAnalysisMetrics>({
    greenCoverPct: 48,
    stressPct: 6,
    surfaceWetnessPct: 62,
    recommendedAction: 'HOLD',
  });

  const soilCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cvSourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cvMaskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const soilSolverRef = useRef<WateringSoilSolver>(new WateringSoilSolver(0.65));
  const uploadedImgRef = useRef<HTMLImageElement | null>(null);

  // Sync geometry mode when crop species changes
  useEffect(() => {
    const nextG: CfdGeometryMode =
      params.species === 'arabidopsis' || params.species === 'red_lettuce' ? 'rosette' : 'canopy';
    setGeomMode(nextG);
  }, [params.species]);

  // Initialize / rebuild LBM solver when geometry changes
  useEffect(() => {
    const solver = new LbmAirSolver(geomMode, params.species);
    solver.reset(params.airflowMs);
    solverRef.current = solver;
  }, [geomMode, params.species]);

  // Render Air CFD canvas
  const drawAirField = () => {
    const canvas = airCanvasRef.current;
    const solver = solverRef.current;
    if (!canvas || !solver) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { nx, ny } = solver;
    const imgData = ctx.createImageData(nx, ny);
    const data = imgData.data;

    for (let y = 0; y < ny; y++) {
      // Flip y so y=0 (substrate) is at the bottom of the canvas
      const sy = ny - 1 - y;
      for (let x = 0; x < nx; x++) {
        const i = sy * nx + x;
        const p = (y * nx + x) * 4;
        if (solver.solid[i]) {
          if (solver.leafSource[i]) {
            data[p] = 74;
            data[p + 1] = 222;
            data[p + 2] = 128;
            data[p + 3] = 255;
          } else {
            data[p] = 51;
            data[p + 1] = 65;
            data[p + 2] = 85;
            data[p + 3] = 255;
          }
          continue;
        }

        let val = 0;
        if (fieldView === 'h2o') val = solver.h2o[i];
        else if (fieldView === 'co2') val = 1 - solver.co2[i];
        else if (fieldView === 'o2') val = solver.o2[i];
        else if (fieldView === 'temp') val = solver.temp[i];
        else val = Math.min(1, Math.hypot(solver.ux[i], solver.uy[i]) / 0.14);

        const [r, g, b] = turboColor(val);
        data[p] = r;
        data[p + 1] = g;
        data[p + 2] = b;
        data[p + 3] = 255;
      }
    }

    const off = document.createElement('canvas');
    off.width = nx;
    off.height = ny;
    off.getContext('2d')?.putImageData(imgData, 0, 0);

    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);

    // Draw velocity vectors
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    const scaleX = canvas.width / nx;
    const scaleY = canvas.height / ny;
    for (let y = 4; y < ny - 3; y += 6) {
      for (let x = 4; x < nx - 3; x += 6) {
        const i = (ny - 1 - y) * nx + x;
        if (solver.solid[i]) continue;
        const px = x * scaleX;
        const py = y * scaleY;
        const vx = solver.ux[i] * 140;
        const vy = -solver.uy[i] * 140;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + vx, py + vy);
        ctx.stroke();
      }
    }
  };

  // Animation loop for Air CFD
  useEffect(() => {
    if (subMode !== 'air_cfd') return;
    let raf = 0;
    let frame = 0;
    const tick = () => {
      const solver = solverRef.current;
      if (solver && airRunning) {
        solver.step(paramsRef.current, 3);
        drawAirField();
        frame++;
        if (frame % 6 === 0) {
          setDiag(solver.getDiagnostics(paramsRef.current));
        }
      } else {
        drawAirField();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [subMode, airRunning, fieldView, geomMode]);

  // Run CV segmentation on source canvas (either uploaded photo or synthetic chamber view)
  const runCvPipeline = (moisturePct: number) => {
    const src = cvSourceCanvasRef.current;
    const mask = cvMaskCanvasRef.current;
    if (!src || !mask) return;
    const sctx = src.getContext('2d');
    const mctx = mask.getContext('2d');
    if (!sctx || !mctx) return;

    const w = src.width;
    const h = src.height;

    if (uploadedImgRef.current && uploadedImageUrl) {
      sctx.drawImage(uploadedImgRef.current, 0, 0, w, h);
    } else {
      // Synthetic top-down chamber camera feed reflecting live species, LAI, and substrate wetness
      const subColor = SUBSTRATES[paramsRef.current.substrate].bedColorHex;
      sctx.fillStyle = subColor;
      sctx.fillRect(0, 0, w, h);

      // Darken wet patches proportionally to moisturePct
      const wetAlpha = Math.max(0.05, Math.min(0.65, moisturePct / 120));
      sctx.fillStyle = `rgba(12, 20, 32, ${wetAlpha})`;
      for (const cx of [50, 115, 180, 245]) {
        sctx.beginPath();
        sctx.arc(cx, h * 0.5, 36, 0, Math.PI * 2);
        sctx.fill();
      }

      // Draw plant canopy blobs reflecting targetLai & water stress
      const dryStress = Math.max(0, (55 - moisturePct) / 40);
      const gVal = Math.round(175 - dryStress * 45);
      const rVal = Math.round(62 + dryStress * 95);
      sctx.fillStyle = `rgb(${rVal}, ${gVal}, 58)`;
      const numBlobs = Math.round(12 + paramsRef.current.targetLai * 6);
      for (let i = 0; i < numBlobs; i++) {
        const bx = ((i * 73) % (w - 30)) + 15;
        const by = ((i * 47) % (h - 24)) + 12;
        const rad = 10 + ((i * 13) % 12);
        sctx.beginPath();
        sctx.arc(bx, by, rad, 0, Math.PI * 2);
        sctx.fill();
      }
    }

    const frame = sctx.getImageData(0, 0, w, h);
    const out = mctx.createImageData(w, h);
    const d = frame.data;
    const o = out.data;

    let greenPx = 0;
    let stressPx = 0;
    let wetPx = 0;
    const totalPx = w * h;

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const exg = 2 * g - r - b;
      const lum = (r + g + b) / 3;

      if (exg > exgThreshold) {
        greenPx++;
        // Healthy green mask
        o[i] = 34;
        o[i + 1] = 197;
        o[i + 2] = 94;
        o[i + 3] = 255;
      } else if (r > g * 0.92 && g > b * 1.2 && lum > 70) {
        stressPx++;
        // Chlorosis / wilting amber mask
        o[i] = 245;
        o[i + 1] = 158;
        o[i + 2] = 11;
        o[i + 3] = 255;
      } else if (lum < 68) {
        wetPx++;
        // Wet substrate cyan mask
        o[i] = 14;
        o[i + 1] = 165;
        o[i + 2] = 233;
        o[i + 3] = 255;
      } else {
        // Dry substrate
        o[i] = 51;
        o[i + 1] = 65;
        o[i + 2] = 85;
        o[i + 3] = 255;
      }
    }

    mctx.putImageData(out, 0, 0);
    const greenCoverPct = Number(((greenPx / totalPx) * 100).toFixed(1));
    const stressPct = Number(((stressPx / totalPx) * 100).toFixed(1));
    const surfaceWetnessPct = Number(((wetPx / Math.max(1, totalPx - greenPx)) * 100).toFixed(1));
    const recommendedAction =
      moisturePct < targetMoisturePct || stressPct > 12 ? 'IRRIGATE_PULSE' : 'HOLD';

    setCvMetrics({ greenCoverPct, stressPct, surfaceWetnessPct, recommendedAction });
    return recommendedAction;
  };

  // Draw 2D soil moisture heatmap
  const drawSoilField = () => {
    const canvas = soilCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const soil = soilSolverRef.current;
    const { nx, ny, theta } = soil;

    const img = ctx.createImageData(nx, ny);
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const val = theta[y * nx + x];
        const p = (y * nx + x) * 4;
        // Dry brown-slate -> optimal teal -> saturated deep blue
        img.data[p] = Math.round(95 * (1 - val) + 14 * val);
        img.data[p + 1] = Math.round(72 * (1 - val) + 165 * val);
        img.data[p + 2] = Math.round(58 * (1 - val) + 233 * val);
        img.data[p + 3] = 255;
      }
    }
    const off = document.createElement('canvas');
    off.width = nx;
    off.height = ny;
    off.getContext('2d')?.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
  };

  // Animation loop for Watering & CV mode
  useEffect(() => {
    if (subMode !== 'watering_cv') return;
    let raf = 0;
    let tickCount = 0;
    const loop = () => {
      const soil = soilSolverRef.current;
      if (cvRunning) {
        soil.step(paramsRef.current, result.rootSummary.waterUptakeLDayM2);
      }
      drawSoilField();
      tickCount++;
      if (tickCount % 10 === 0) {
        const mPct = soil.getMeanMoisturePct();
        setMeanMoisturePct(mPct);
        const rec = runCvPipeline(mPct);
        if (cvRunning && cvAutoIrrigate && rec === 'IRRIGATE_PULSE' && tickCount % 30 === 0) {
          soil.applyPulse(0.32);
          setPulseCount((c) => c + 1);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [subMode, cvRunning, cvAutoIrrigate, exgThreshold, targetMoisturePct, uploadedImageUrl, result.rootSummary.waterUptakeLDayM2]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      uploadedImgRef.current = img;
      setUploadedImageUrl(url);
    };
    img.src = url;
  };

  return (
    <div className="h-full overflow-y-auto bg-slate-50 dark:bg-[#080B12] p-5">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Top Sub-Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              LunarLeaf-CFD &amp; Computer Vision Watering Workbench
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Run real-time 2D D2Q9 Lattice-Boltzmann air/gas-exchange CFD or couple a custom CV
              canopy/moisture model to the 2D root-zone watering solver.
            </p>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-1">
            <button
              type="button"
              onClick={() => setSubMode('air_cfd')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                subMode === 'air_cfd'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Wind className="h-3.5 w-3.5" />
              <span>Air &amp; Gas-Exchange CFD</span>
            </button>
            <button
              type="button"
              onClick={() => setSubMode('watering_cv')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                subMode === 'watering_cv'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Droplets className="h-3.5 w-3.5" />
              <span>Watering &amp; CV Model</span>
            </button>
          </div>
        </div>

        {subMode === 'air_cfd' ? (
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
            {/* CFD Canvas */}
            <div className="lg:col-span-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setAirRunning((v) => !v)}
                    className="flex items-center gap-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    {airRunning ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    <span>{airRunning ? 'Pause' : 'Run'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      solverRef.current?.step(params, 8);
                      drawAirField();
                      if (solverRef.current) setDiag(solverRef.current.getDiagnostics(params));
                    }}
                    className="flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    <StepForward className="h-3.5 w-3.5" />
                    <span>Step</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      solverRef.current?.reset(params.airflowMs);
                      drawAirField();
                    }}
                    className="flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['h2o', 'H₂O Vapor'],
                      ['co2', 'CO₂ Depletion'],
                      ['o2', 'O₂ Plume'],
                      ['velocity', 'Velocity |u|'],
                      ['temp', 'ΔT Thermal'],
                    ] as Array<[CfdFieldView, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setFieldView(id)}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                        fieldView === id
                          ? 'bg-cyan-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <canvas
                ref={airCanvasRef}
                width={784}
                height={392}
                className="w-full rounded-md border border-slate-200 dark:border-slate-800 bg-slate-950"
              />

              <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  D2Q9 LBM Grid (112×56) · Active Crop: {CROP_SPECIES[params.species].name} ·
                  Gravity: {params.gravityG.toFixed(3)}g · Airflow: {params.airflowMs.toFixed(2)} m/s
                </span>
                <span className="font-mono">Step #{diag.step}</span>
              </div>
            </div>

            {/* CFD Controls & Diagnostics */}
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Leaf / Canopy Obstacle
                </h3>
                <div className="space-y-1.5">
                  {(
                    [
                      ['isolated_leaf', 'Isolated Leaf'],
                      ['rosette', 'Rosette (Arabidopsis / Lettuce)'],
                      ['canopy', 'Full Canopy Array'],
                    ] as Array<[CfdGeometryMode, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setGeomMode(id)}
                      className={`w-full text-left px-2.5 py-1.5 rounded text-xs font-medium border ${
                        geomMode === id
                          ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4 space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Boundary-Layer Diagnostics
                </h3>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">LBM δ_bl Thickness</dt>
                    <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {diag.boundaryLayerThicknessMm} mm
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">LBM Conductance gb</dt>
                    <dd className="font-mono font-semibold text-cyan-600 dark:text-cyan-400">
                      {diag.lbmGbMolM2S} mol·m⁻²·s⁻¹
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Helios Mean gb</dt>
                    <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {result.summary.meanBoundaryLayerGb.toFixed(2)} mol·m⁻²·s⁻¹
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Mean Air Speed</dt>
                    <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {diag.meanVelocityMs} m/s
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Near-Leaf CO₂</dt>
                    <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {diag.meanScalarCo2Ppm} ppm
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* CV Camera + Segmentation + 2D Soil Moisture */}
            <div className="lg:col-span-2 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                    <span className="flex items-center gap-1.5">
                      <Camera className="h-3.5 w-3.5 text-cyan-500" />
                      {uploadedImageUrl ? 'Uploaded Camera Frame' : 'Synthetic Chamber Camera'}
                    </span>
                    <label className="cursor-pointer flex items-center gap-1 text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline">
                      <Upload className="h-3 w-3" />
                      <span>Upload Photo</span>
                      <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                    </label>
                  </div>
                  <canvas
                    ref={cvSourceCanvasRef}
                    width={300}
                    height={170}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-950"
                  />
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                    <span>CV Segmentation (ExG + Wetness)</span>
                    {uploadedImageUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          uploadedImgRef.current = null;
                          setUploadedImageUrl(null);
                        }}
                        className="text-[11px] text-slate-500 hover:text-slate-200"
                      >
                        Use Synthetic
                      </button>
                    )}
                  </div>
                  <canvas
                    ref={cvMaskCanvasRef}
                    width={300}
                    height={170}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-950"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    2D Root-Zone Moisture &amp; Gravity Infiltration ({params.gravityG.toFixed(3)}g)
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        soilSolverRef.current.applyPulse(0.38);
                        setPulseCount((c) => c + 1);
                      }}
                      className="rounded bg-cyan-600 hover:bg-cyan-500 px-2.5 py-1 text-[11px] font-medium text-white"
                    >
                      Trigger Watering Pulse
                    </button>
                    <button
                      type="button"
                      onClick={() => setCvRunning((v) => !v)}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                    >
                      {cvRunning ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        soilSolverRef.current.reset(0.65);
                        setPulseCount(0);
                      }}
                      className="rounded border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                    >
                      Reset
                    </button>
                  </div>
                </div>
                <canvas
                  ref={soilCanvasRef}
                  width={672}
                  height={220}
                  className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-950"
                />
                <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Top: 4 Drip/Mist Emitters · OpenSimRoot Uptake: {result.rootSummary.waterUptakeLDayM2} L·m⁻²·day⁻¹</span>
                  <span className="font-mono">Pulses: {pulseCount}</span>
                </div>
              </div>
            </div>

            {/* CV Parameters & Telemetry */}
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  CV &amp; Irrigation Controls
                </h3>
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                  <span>Auto-Irrigate from CV</span>
                  <input
                    type="checkbox"
                    checked={cvAutoIrrigate}
                    onChange={(e) => setCvAutoIrrigate(e.target.checked)}
                    className="h-4 w-4 accent-cyan-600"
                  />
                </label>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">ExG Green Threshold</span>
                    <span className="font-mono">{exgThreshold}</span>
                  </div>
                  <input
                    type="range"
                    min={8}
                    max={60}
                    value={exgThreshold}
                    onChange={(e) => setExgThreshold(Number(e.target.value))}
                    className="w-full"
                  />
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-500 dark:text-slate-400">Target Moisture Setpoint</span>
                    <span className="font-mono">{targetMoisturePct}%</span>
                  </div>
                  <input
                    type="range"
                    min={30}
                    max={85}
                    value={targetMoisturePct}
                    onChange={(e) => setTargetMoisturePct(Number(e.target.value))}
                    className="w-full"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] p-4 space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  CV &amp; Root-Zone Telemetry
                </h3>
                <dl className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Green Canopy Cover (ExG)</dt>
                    <dd className="font-mono font-semibold text-emerald-500">{cvMetrics.greenCoverPct}%</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Chlorosis / Stress Mask</dt>
                    <dd className="font-mono font-semibold text-amber-500">{cvMetrics.stressPct}%</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Mean Soil Moisture θ</dt>
                    <dd className="font-mono font-semibold text-cyan-500">{meanMoisturePct}%</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Controller Decision</dt>
                    <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {cvMetrics.recommendedAction}
                    </dd>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-2">
                    <dt className="text-slate-500 dark:text-slate-400">OpenSimRoot Length</dt>
                    <dd className="font-mono font-semibold">{result.rootSummary.totalRootLengthM} m</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Root:Shoot Ratio</dt>
                    <dd className="font-mono font-semibold">{result.rootSummary.rootShootRatio}</dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
