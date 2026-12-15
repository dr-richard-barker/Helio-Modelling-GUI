import type { CropSpeciesId, SimulationParams } from './types';

export type CfdGeometryMode = 'rosette' | 'canopy' | 'isolated_leaf';
export type CfdFieldView = 'h2o' | 'co2' | 'o2' | 'velocity' | 'temp';

// D2Q9 lattice constants
const CX = [0, 1, 0, -1, 0, 1, -1, -1, 1];
const CY = [0, 0, 1, 0, -1, 1, 1, -1, -1];
const W = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];
const OPP = [0, 3, 4, 1, 2, 7, 8, 5, 6];

export interface LbmDiagnostics {
  step: number;
  meanVelocityMs: number;
  boundaryLayerThicknessMm: number;
  lbmGbMolM2S: number;
  meanScalarH2o: number;
  meanScalarCo2Ppm: number;
}

/**
 * 2D D2Q9 Lattice-Boltzmann CFD solver with Boussinesq gravity-dependent buoyancy
 * and passive scalar transport (H2O vapor, CO2 drawdown, O2 plume, Temperature).
 */
export class LbmAirSolver {
  readonly nx = 112;
  readonly ny = 56;
  readonly n: number;

  f: Float32Array;
  fNext: Float32Array;
  solid: Uint8Array;
  leafSource: Uint8Array;

  ux: Float32Array;
  uy: Float32Array;
  rho: Float32Array;
  temp: Float32Array; // 0..1 normalized above ambient
  h2o: Float32Array; // 0..1 normalized vapor excess
  co2: Float32Array; // 0..1 normalized (1 = ambient, <1 = depleted)
  o2: Float32Array; // 0..1 normalized O2 excess
  stepCount = 0;

  constructor(geometry: CfdGeometryMode, species: CropSpeciesId) {
    this.n = this.nx * this.ny;
    this.f = new Float32Array(this.n * 9);
    this.fNext = new Float32Array(this.n * 9);
    this.solid = new Uint8Array(this.n);
    this.leafSource = new Uint8Array(this.n);

    this.ux = new Float32Array(this.n);
    this.uy = new Float32Array(this.n);
    this.rho = new Float32Array(this.n);
    this.temp = new Float32Array(this.n);
    this.h2o = new Float32Array(this.n);
    this.co2 = new Float32Array(this.n);
    this.o2 = new Float32Array(this.n);

    this.setGeometry(geometry, species);
    this.reset(0.35);
  }

  setGeometry(geometry: CfdGeometryMode, species: CropSpeciesId) {
    this.solid.fill(0);
    this.leafSource.fill(0);

    // Bottom substrate floor & top luminaire plate
    for (let x = 0; x < this.nx; x++) {
      this.solid[x] = 1; // y = 0 floor
      this.solid[(this.ny - 1) * this.nx + x] = 1; // y = ny-1 ceiling
    }

    const markLeafSegment = (x0: number, y0: number, x1: number, y1: number, thickness = 1) => {
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2 + 1;
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const px = Math.round(x0 + (x1 - x0) * t);
        const py = Math.round(y0 + (y1 - y0) * t);
        for (let dy = -thickness; dy <= thickness; dy++) {
          const yy = py + dy;
          if (px > 2 && px < this.nx - 2 && yy > 1 && yy < this.ny - 2) {
            const idx = yy * this.nx + px;
            this.solid[idx] = 1;
            this.leafSource[idx] = 1;
          }
        }
      }
    };

    if (geometry === 'isolated_leaf') {
      markLeafSegment(34, 24, 62, 26, 1);
    } else if (geometry === 'rosette') {
      // Two low basal rosettes (Arabidopsis / Lettuce cross-section)
      const centers = [36, 72];
      const maxH = species === 'arabidopsis' ? 10 : 16;
      for (const cx of centers) {
        markLeafSegment(cx, 2, cx - 12, 4, 1);
        markLeafSegment(cx, 2, cx + 12, 4, 1);
        markLeafSegment(cx, 3, cx - 8, 2 + Math.round(maxH * 0.65), 1);
        markLeafSegment(cx, 3, cx + 8, 2 + Math.round(maxH * 0.65), 1);
        markLeafSegment(cx, 3, cx - 3, 2 + maxH, 1);
        markLeafSegment(cx, 3, cx + 3, 2 + maxH, 1);
      }
    } else {
      // Multi-plant canopy cross-section
      for (const cx of [26, 46, 66, 86]) {
        const h = species === 'dwarf_wheat' ? 32 : 24;
        markLeafSegment(cx, 2, cx - 6, 6 + Math.round(h * 0.45), 1);
        markLeafSegment(cx, 2, cx + 6, 6 + Math.round(h * 0.5), 1);
        markLeafSegment(cx, 8, cx - 4, 4 + h, 1);
        markLeafSegment(cx, 8, cx + 5, 3 + h, 1);
      }
    }
  }

  reset(airflowMs: number) {
    this.stepCount = 0;
    const u0 = Math.min(0.14, airflowMs * 0.085);
    this.ux.fill(u0);
    this.uy.fill(0);
    this.rho.fill(1);
    this.temp.fill(0);
    this.h2o.fill(0);
    this.co2.fill(1);
    this.o2.fill(0);

    for (let i = 0; i < this.n; i++) {
      const u2 = u0 * u0;
      for (let q = 0; q < 9; q++) {
        const cu = CX[q] * u0;
        this.f[i * 9 + q] = W[q] * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * u2);
      }
    }
  }

  step(params: SimulationParams, iterations = 4) {
    const uInlet = Math.min(0.14, Math.max(0.004, params.airflowMs * 0.085));
    // Buoyancy scales linearly with gravityG and radiative heat load
    const lightActive = params.ppfd > 10 ? 1 : 0.15;
    const buoyancy = params.gravityG * 0.0022 * lightActive * (params.ppfd / 500);
    const omega = 1.42; // relaxation parameter (nu ~ 0.068)

    const { nx, ny, f, fNext, solid, leafSource } = this;

    for (let it = 0; it < iterations; it++) {
      this.stepCount++;

      // 1. Macroscopic moments + collision
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const i = y * nx + x;
          if (solid[i]) {
            this.ux[i] = 0;
            this.uy[i] = 0;
            if (leafSource[i]) {
              this.temp[i] = 0.85 * lightActive;
              this.h2o[i] = 0.95;
              this.co2[i] = 0.25;
              this.o2[i] = 0.9 * lightActive;
            }
            continue;
          }

          const base = i * 9;
          let r = 0;
          let jx = 0;
          let jy = 0;
          for (let q = 0; q < 9; q++) {
            const fq = f[base + q];
            r += fq;
            jx += fq * CX[q];
            jy += fq * CY[q];
          }
          r = Math.max(0.5, Math.min(1.8, r));
          let vx = jx / r;
          let vy = jy / r + buoyancy * (this.temp[i] + 0.35 * this.h2o[i]);

          // Clamp velocity for unconditional LBM stability
          const speed = Math.hypot(vx, vy);
          if (speed > 0.22) {
            const s = 0.22 / speed;
            vx *= s;
            vy *= s;
          }

          this.rho[i] = r;
          this.ux[i] = vx;
          this.uy[i] = vy;

          const u2 = vx * vx + vy * vy;
          for (let q = 0; q < 9; q++) {
            const cu = CX[q] * vx + CY[q] * vy;
            const feq = W[q] * r * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * u2);
            f[base + q] = f[base + q] * (1 - omega) + feq * omega;
          }
        }
      }

      // 2. Streaming + bounce-back
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const i = y * nx + x;
          const base = i * 9;
          for (let q = 0; q < 9; q++) {
            const nxPos = x + CX[q];
            const nyPos = y + CY[q];
            if (nxPos < 0 || nxPos >= nx || nyPos < 0 || nyPos >= ny) {
              fNext[base + OPP[q]] = f[base + q];
              continue;
            }
            const ni = nyPos * nx + nxPos;
            if (solid[ni]) {
              fNext[base + OPP[q]] = f[base + q];
            } else {
              fNext[ni * 9 + q] = f[base + q];
            }
          }
        }
      }

      // 3. Inlet (x = 0) and Outlet (x = nx - 1) BCs
      for (let y = 1; y < ny - 1; y++) {
        const inIdx = y * nx;
        const u2 = uInlet * uInlet;
        for (let q = 0; q < 9; q++) {
          const cu = CX[q] * uInlet;
          fNext[inIdx * 9 + q] = W[q] * (1 + 3 * cu + 4.5 * cu * cu - 1.5 * u2);
        }
        this.temp[inIdx] = 0;
        this.h2o[inIdx] = 0;
        this.co2[inIdx] = 1;
        this.o2[inIdx] = 0;

        const outIdx = y * nx + (nx - 1);
        const prevIdx = outIdx - 1;
        for (let q = 0; q < 9; q++) {
          fNext[outIdx * 9 + q] = fNext[prevIdx * 9 + q];
        }
      }

      // Swap f & fNext
      this.f.set(fNext);

      // 4. Passive scalar advection-diffusion for Temp, H2O, CO2, O2
      const diff = 0.085;
      for (let y = 1; y < ny - 1; y++) {
        for (let x = 1; x < nx - 1; x++) {
          const i = y * nx + x;
          if (solid[i]) continue;
          const vx = this.ux[i];
          const vy = this.uy[i];
          const srcX = Math.max(0, Math.min(nx - 1.01, x - vx * 1.4));
          const srcY = Math.max(0, Math.min(ny - 1.01, y - vy * 1.4));
          const x0 = Math.floor(srcX);
          const y0 = Math.floor(srcY);
          const tx = srcX - x0;
          const ty = srcY - y0;

          const i00 = y0 * nx + x0;
          const i10 = i00 + 1;
          const i01 = i00 + nx;
          const i11 = i01 + 1;

          const sample = (arr: Float32Array) =>
            (arr[i00] * (1 - tx) + arr[i10] * tx) * (1 - ty) +
            (arr[i01] * (1 - tx) + arr[i11] * tx) * ty;

          const lap = (arr: Float32Array) =>
            (arr[i - 1] + arr[i + 1] + arr[i - nx] + arr[i + nx] - 4 * arr[i]) * diff;

          this.temp[i] = Math.max(0, Math.min(1, sample(this.temp) + lap(this.temp) * 0.6));
          this.h2o[i] = Math.max(0, Math.min(1, sample(this.h2o) + lap(this.h2o) * 0.7));
          this.co2[i] = Math.max(0.1, Math.min(1, sample(this.co2) + lap(this.co2) * 0.7 + 0.002));
          this.o2[i] = Math.max(0, Math.min(1, sample(this.o2) + lap(this.o2) * 0.7));
        }
      }
    }
  }

  getDiagnostics(params: SimulationParams): LbmDiagnostics {
    let velSum = 0;
    let h2oSum = 0;
    let co2Sum = 0;
    let fluidCount = 0;
    let blCount = 0;

    for (let i = 0; i < this.n; i++) {
      if (this.solid[i]) continue;
      fluidCount++;
      const spd = Math.hypot(this.ux[i], this.uy[i]);
      velSum += spd;
      h2oSum += this.h2o[i];
      co2Sum += this.co2[i];
      if (this.h2o[i] > 0.28) blCount++;
    }

    const meanLatVel = velSum / Math.max(1, fluidCount);
    const meanVelocityMs = Number((meanLatVel / 0.085).toFixed(2));
    const blRatio = blCount / Math.max(1, fluidCount);
    const boundaryLayerThicknessMm = Number((1.4 + blRatio * 24).toFixed(1));
    // Boundary layer conductance inversely proportional to thickness
    const lbmGbMolM2S = Number(
      Math.max(0.12, Math.min(3.5, 4.2 / Math.max(1.2, boundaryLayerThicknessMm))).toFixed(2)
    );
    const meanScalarH2o = Number(((h2oSum / Math.max(1, fluidCount)) * 100).toFixed(1));
    const meanScalarCo2Ppm = Math.round(
      params.co2Ppm * (0.72 + 0.28 * (co2Sum / Math.max(1, fluidCount)))
    );

    return {
      step: this.stepCount,
      meanVelocityMs,
      boundaryLayerThicknessMm,
      lbmGbMolM2S,
      meanScalarH2o,
      meanScalarCo2Ppm,
    };
  }
}

/**
 * 2D Substrate Moisture & Root-Uptake Watering Solver (56 x 22 grid = 1.6m x 0.30m root zone).
 */
export class WateringSoilSolver {
  readonly nx = 56;
  readonly ny = 22;
  theta: Float32Array;
  nextTheta: Float32Array;
  stepCount = 0;
  totalIrrigatedL = 0;

  constructor(initialMoisture = 0.65) {
    this.theta = new Float32Array(this.nx * this.ny).fill(initialMoisture);
    this.nextTheta = new Float32Array(this.nx * this.ny).fill(initialMoisture);
  }

  reset(initialMoisture = 0.65) {
    this.theta.fill(initialMoisture);
    this.nextTheta.fill(initialMoisture);
    this.stepCount = 0;
    this.totalIrrigatedL = 0;
  }

  applyPulse(intensity = 0.35) {
    // 4 drip/mist emitters across the top row (y = 0 is top surface)
    const emitters = [10, 22, 34, 46];
    for (const ex of emitters) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = ex + dx;
        if (x >= 0 && x < this.nx) {
          const idx = x; // y = 0
          this.theta[idx] = Math.min(1.0, this.theta[idx] + intensity * (1 - Math.abs(dx) * 0.22));
        }
      }
    }
    this.totalIrrigatedL += 0.18;
  }

  step(params: SimulationParams, rootWaterUptakeLDay: number) {
    this.stepCount++;
    const { nx, ny, theta, nextTheta } = this;
    const gravDrain = 0.015 + params.gravityG * 0.065; // 1g drains down, 0g relies on capillary diffusion
    const capDiff = 0.085;
    const rootSink = (rootWaterUptakeLDay / 20) * 0.0028;

    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const i = y * nx + x;
        const c = theta[i];
        const left = theta[y * nx + Math.max(0, x - 1)];
        const right = theta[y * nx + Math.min(nx - 1, x + 1)];
        const up = theta[Math.max(0, y - 1) * nx + x];
        const down = theta[Math.min(ny - 1, y + 1) * nx + x];

        const diff = (left + right + up + down - 4 * c) * capDiff;
        // Gravity advection from cell above (y-1) to y, drainage out bottom (y = ny-1)
        const fluxIn = y > 0 ? up * gravDrain * 0.55 : 0;
        const fluxOut = y < ny - 1 ? c * gravDrain * 0.55 : c * gravDrain * 0.25;
        // Root uptake strongest in upper 70% of root zone
        const depthWeight = y < ny * 0.75 ? 1.15 : 0.4;
        const evap = y === 0 ? 0.0018 * (1 + params.airflowMs * 0.5) : 0;

        nextTheta[i] = Math.max(0.08, Math.min(1.0, c + diff + fluxIn - fluxOut - rootSink * depthWeight - evap));
      }
    }
    theta.set(nextTheta);
  }

  getMeanMoisturePct(): number {
    let sum = 0;
    for (let i = 0; i < this.theta.length; i++) sum += this.theta[i];
    return Number(((sum / this.theta.length) * 100).toFixed(1));
  }
}

export interface CvAnalysisMetrics {
  greenCoverPct: number;
  stressPct: number;
  surfaceWetnessPct: number;
  recommendedAction: 'HOLD' | 'IRRIGATE_PULSE';
}
