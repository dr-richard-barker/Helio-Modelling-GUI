import { CROP_SPECIES, SUBSTRATES } from './presets';
import type { RootSegment, RootSystemSummary, SimulationParams } from './types';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * OpenSimRoot-inspired 3D functional-structural Root System Architecture (RSA) generator.
 * Anchors each plant's primary/seminal roots directly beneath its canopy crown inside the
 * 1.6m x 1.0m x 0.30m deep growth container, responding to gravity (GSA) and substrate impedance.
 */
export function generateRootSystem(
  params: SimulationParams,
  leafCount: number
): { roots: RootSegment[]; summary: RootSystemSummary } {
  const sp = CROP_SPECIES[params.species];
  const sub = SUBSTRATES[params.substrate];

  const seed =
    params.species.length * 2027 +
    params.substrate.length * 409 +
    Math.round(params.growthDay * 19) +
    Math.round(params.gravityG * 1000) +
    Math.round(params.waterAvailability * 100);
  const rand = mulberry32(seed);

  const trayWidth = 1.6;
  const trayDepth = 1.0;
  const trayArea = trayWidth * trayDepth;
  const boxDepthM = 0.29; // Physical root box floor at y = -0.30m

  const maturity = Math.min(1.0, Math.max(0.28, (params.growthDay - 3) / 36));
  const rawPlants = Math.round(params.plantDensity * trayArea * 0.45);
  const numPlants = Math.max(6, Math.min(36, rawPlants));
  const cols = Math.max(2, Math.round(Math.sqrt(numPlants * (trayWidth / trayDepth))));
  const rows = Math.max(2, Math.ceil(numPlants / cols));
  const cellW = (trayWidth - 0.18) / cols;
  const cellD = (trayDepth - 0.16) / rows;

  // Gravitropic Setpoint Angle (GSA) response: 0g = wandering/skewing, 0.165g = lunar, 1g = vertical
  const gravitropismIndex = Math.min(1.0, Math.pow(Math.max(0.015, params.gravityG), 0.42));
  const impedance = sub.mechanicalImpedance ?? 0.3;
  const hydraulicK = sub.hydraulicConductivity ?? 0.8;

  const targetDepthM = Math.min(
    boxDepthM,
    ((sp.maxRootDepthCm ?? 22) / 100) * (0.35 + 0.65 * maturity) * (1 - impedance * 0.32)
  );
  const isFibrous = sp.isFibrousRoot ?? false;
  const branchDensity = (sp.lateralBranchDensity ?? 1.0) * (0.75 + 0.4 * maturity);

  const roots: RootSegment[] = [];
  let segId = 0;
  const MAX_SEGMENTS = 3000;

  let totalLengthM = 0;
  let totalSurfaceAreaM2 = 0;
  let maxObservedDepthM = 0;

  // Match plant crown grid in generateCanopyGeometry (using same base seed offsets)
  const crownRand = mulberry32(
    params.species.length * 1009 +
      Math.round(params.growthDay * 13) +
      Math.round(params.plantDensity * 7) +
      Math.round(params.targetLai * 31)
  );

  const primarySteps = isFibrous ? 4 : 5;
  const primaryAxesPerPlant = isFibrous ? 3 : 1;
  const lateralsPerAxis = Math.max(3, Math.round(5 * branchDensity));

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (roots.length >= MAX_SEGMENTS) break;
      const plantIndex = r * cols + c;
      const crownX = -trayWidth / 2 + 0.09 + (c + 0.5) * cellW + (crownRand() - 0.5) * cellW * 0.16;
      const crownZ = -trayDepth / 2 + 0.08 + (r + 0.5) * cellD + (crownRand() - 0.5) * cellD * 0.16;
      // Consume remaining crownRand calls per plant to stay roughly aligned
      crownRand();
      crownRand();

      for (let ax = 0; ax < primaryAxesPerPlant; ax++) {
        if (roots.length >= MAX_SEGMENTS) break;
        let x = crownX;
        let y = -0.005;
        let z = crownZ;

        const baseAz = (ax / primaryAxesPerPlant) * Math.PI * 2 + rand() * 0.9;
        // Initial direction vector (downward weighted by gravitropismIndex)
        let dx = Math.cos(baseAz) * (isFibrous ? 0.55 : 0.18) * (1.25 - gravitropismIndex * 0.65);
        let dz = Math.sin(baseAz) * (isFibrous ? 0.55 : 0.18) * (1.25 - gravitropismIndex * 0.65);
        let dy = -(0.35 + gravitropismIndex * 0.65);
        const stepLen = (targetDepthM / primarySteps) * (0.85 + rand() * 0.3);

        for (let s = 0; s < primarySteps; s++) {
          if (roots.length >= MAX_SEGMENTS) break;
          // Deflect by microgravity wandering + regolith mechanical tortuosity
          const tortuosity = 0.14 + impedance * 0.25 + (1 - gravitropismIndex) * 0.35;
          dx += (rand() - 0.5) * tortuosity;
          dz += (rand() - 0.5) * tortuosity;
          dy -= gravitropismIndex * 0.28;
          const norm = Math.hypot(dx, dy, dz) || 1;
          dx /= norm;
          dy /= norm;
          dz /= norm;

          const nx = Math.max(-trayWidth / 2 + 0.04, Math.min(trayWidth / 2 - 0.04, x + dx * stepLen));
          const ny = Math.max(-boxDepthM, Math.min(-0.004, y + dy * stepLen));
          const nz = Math.max(-trayDepth / 2 + 0.04, Math.min(trayDepth / 2 - 0.04, z + dz * stepLen));

          const segLen = Math.hypot(nx - x, ny - y, nz - z);
          const radius = (isFibrous ? 0.0014 : 0.0022) * (1 - (s / primarySteps) * 0.45);
          const uptake = Math.min(1, hydraulicK * params.waterAvailability * (0.7 + 0.3 * (1 - s / primarySteps)));

          roots.push({
            id: segId++,
            plantIndex,
            order: 0,
            x0: x,
            y0: y,
            z0: z,
            x1: nx,
            y1: ny,
            z1: nz,
            radiusM: radius,
            lengthM: segLen,
            waterUptakeRate: uptake,
          });
          totalLengthM += segLen;
          totalSurfaceAreaM2 += 2 * Math.PI * radius * segLen;
          maxObservedDepthM = Math.max(maxObservedDepthM, -ny);

          // Spawn 1st-order lateral roots from this node
          if (s >= 0 && roots.length < MAX_SEGMENTS) {
            const numLat = Math.max(1, Math.round(lateralsPerAxis / primarySteps));
            for (let l = 0; l < numLat; l++) {
              if (roots.length >= MAX_SEGMENTS) break;
              const latAz = baseAz + l * 2.39996 + rand() * 1.4;
              const latDip = -(0.1 + gravitropismIndex * 0.35 + rand() * 0.25);
              const latLen = (0.032 + 0.045 * maturity) * (1 - impedance * 0.25) * (0.7 + rand() * 0.6);
              const lx1 = Math.max(-trayWidth / 2 + 0.04, Math.min(trayWidth / 2 - 0.04, nx + Math.cos(latAz) * latLen));
              const ly1 = Math.max(-boxDepthM, Math.min(-0.005, ny + latDip * latLen));
              const lz1 = Math.max(-trayDepth / 2 + 0.04, Math.min(trayDepth / 2 - 0.04, nz + Math.sin(latAz) * latLen));
              const lSegLen = Math.hypot(lx1 - nx, ly1 - ny, lz1 - nz);
              const lRad = radius * 0.55;

              roots.push({
                id: segId++,
                plantIndex,
                order: 1,
                x0: nx,
                y0: ny,
                z0: nz,
                x1: lx1,
                y1: ly1,
                z1: lz1,
                radiusM: lRad,
                lengthM: lSegLen,
                waterUptakeRate: uptake * 1.1,
              });
              totalLengthM += lSegLen;
              totalSurfaceAreaM2 += 2 * Math.PI * lRad * lSegLen;
              maxObservedDepthM = Math.max(maxObservedDepthM, -ly1);

              // Spawn 2nd-order fine absorptive rootlets
              if (roots.length < MAX_SEGMENTS && rand() < 0.72) {
                const fAz = latAz + (rand() - 0.5) * 1.6;
                const fLen = lSegLen * (0.45 + rand() * 0.35);
                const fx1 = Math.max(-trayWidth / 2 + 0.04, Math.min(trayWidth / 2 - 0.04, lx1 + Math.cos(fAz) * fLen));
                const fy1 = Math.max(-boxDepthM, Math.min(-0.005, ly1 - (0.15 + rand() * 0.3) * fLen));
                const fz1 = Math.max(-trayDepth / 2 + 0.04, Math.min(trayDepth / 2 - 0.04, lz1 + Math.sin(fAz) * fLen));
                const fSegLen = Math.hypot(fx1 - lx1, fy1 - ly1, fz1 - lz1);
                const fRad = lRad * 0.55;

                roots.push({
                  id: segId++,
                  plantIndex,
                  order: 2,
                  x0: lx1,
                  y0: ly1,
                  z0: lz1,
                  x1: fx1,
                  y1: fy1,
                  z1: fz1,
                  radiusM: fRad,
                  lengthM: fSegLen,
                  waterUptakeRate: uptake * 1.25,
                });
                totalLengthM += fSegLen;
                totalSurfaceAreaM2 += 2 * Math.PI * fRad * fSegLen;
                maxObservedDepthM = Math.max(maxObservedDepthM, -fy1);
              }
            }
          }

          x = nx;
          y = ny;
          z = nz;
        }
      }
    }
  }

  // Scale representative bay root surface area to OpenSimRoot per-m2 metrics
  const rootSurfaceAreaCm2 = totalSurfaceAreaM2 * 10000;
  const rootAreaPerM2 = rootSurfaceAreaCm2 / trayArea;
  // Functional equilibrium: root-to-shoot ratio increases in regolith or drought
  const rootShootRatio = Number(
    (
      (0.24 + impedance * 0.22 + (1 - params.waterAvailability) * 0.25) *
      (0.85 + 0.15 * maturity)
    ).toFixed(2)
  );

  // Coupled effective water availability from root surface area & substrate hydraulic conductivity
  const rootCapacity = Math.min(1.08, (rootAreaPerM2 / Math.max(220, leafCount * 0.85)) * (0.72 + 0.28 * hydraulicK));
  const effectiveWaterFactor = Math.max(
    0.35,
    Math.min(1.0, params.waterAvailability * (0.78 + 0.22 * rootCapacity))
  );
  const waterUptakeLDayM2 = Number((effectiveWaterFactor * (1.4 + params.targetLai * 0.85)).toFixed(2));

  return {
    roots,
    summary: {
      segmentCount: roots.length,
      totalRootLengthM: Number(totalLengthM.toFixed(2)),
      rootSurfaceAreaCm2: Math.round(rootSurfaceAreaCm2),
      maxRootDepthCm: Number((maxObservedDepthM * 100).toFixed(1)),
      rootShootRatio,
      waterUptakeLDayM2,
      gravitropismIndex: Number(gravitropismIndex.toFixed(2)),
      effectiveWaterFactor: Number(effectiveWaterFactor.toFixed(3)),
    },
  };
}
