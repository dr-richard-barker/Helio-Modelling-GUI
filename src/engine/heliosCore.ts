import { CROP_SPECIES, SUBSTRATES } from './presets';
import { generateRootSystem } from './rootModel';
import type {
  CanopySummary,
  DiurnalPoint,
  GravitySweepPoint,
  HabitatBLSSSummary,
  LeafPrimitive,
  SimulationParams,
  SimulationResult,
  VerticalProfileBin,
} from './types';

// Deterministic Mulberry32 PRNG so identical parameters generate identical 3D canopies
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Saturation vapor pressure (kPa) via Tetens equation
function satVaporPressureKpa(tempC: number): number {
  return 0.61078 * Math.exp((17.27 * tempC) / (tempC + 237.3));
}

// Derivative de_s/dT (kPa / K)
function slopeSatVaporKpa(tempC: number): number {
  const es = satVaporPressureKpa(tempC);
  return (4098 * es) / Math.pow(tempC + 237.3, 2);
}

// Gravity-coupled boundary layer conductance for heat/water vapor (mol m-2 s-1)
// Directly bridges Helios EnergyBalanceModel with Dr. Richard Barker's LunarLeaf-CFD physics!
export function computeBoundaryLayerGb(
  airflowMs: number,
  gravityG: number,
  leafWidthM: number,
  deltaTempC: number,
  cabinPressureKpa: number
): number {
  const pressureRatio = Math.max(0.45, cabinPressureKpa / 101.325);
  // Kinematic viscosity scales inversely with air density (~pressure)
  const nu = 1.52e-5 / pressureRatio;
  const d = Math.max(0.012, leafWidthM);
  const u = Math.max(0.015, airflowMs);

  // Forced convection (laminar flat plate): Nu_forced = 0.664 Re^0.5 Pr^(1/3)
  const re = (u * d) / nu;
  const pr = 0.71;
  const nuForced = 0.664 * Math.sqrt(re) * Math.cbrt(pr);

  // Free (buoyant) convection: Gr = g * beta * |dT| * d^3 / nu^2
  // Collapses to 0 in microgravity (0g) and drops ~6x on the Moon (0.165g)
  const gAccel = Math.max(0, gravityG) * 9.80665;
  const beta = 1 / 296.15;
  const absDt = Math.max(0.15, Math.abs(deltaTempC));
  const gr = (gAccel * beta * absDt * Math.pow(d, 3)) / (nu * nu);
  const nuFree = gr > 0 ? 0.54 * Math.pow(gr * pr, 0.25) : 0;

  // Combined mixed convection (Churchill-Usagi blend)
  const nuTotal = Math.pow(Math.pow(nuForced, 3) + Math.pow(nuFree, 3), 1 / 3);
  const thermalDiffusivity = 2.15e-5 / pressureRatio;
  const molarDensity = 40.9 * pressureRatio; // mol air / m3 at ~22 C

  // Two-sided leaf boundary layer conductance to H2O vapor (mol m-2 s-1)
  const gbHeat = (nuTotal * thermalDiffusivity * molarDensity) / d;
  const gbWater = gbHeat * 1.08;
  return Math.max(0.08, Math.min(8.5, gbWater));
}

// Single-leaf coupled Helios solver: Energy Balance + BWB Stomatal Conductance + FvCB Photosynthesis
export function solveSingleLeafBiophysics(input: {
  absorbedPPFD: number;
  absorbedNIR: number;
  airTempC: number;
  relativeHumidity: number;
  co2Ppm: number;
  airflowMs: number;
  gravityG: number;
  cabinPressureKpa: number;
  speciesId: SimulationParams['species'];
  substrateId: SimulationParams['substrate'];
  waterAvailability: number;
  redBlueRatio: number;
  farRedFraction: number;
}) {
  const sp = CROP_SPECIES[input.speciesId];
  const sub = SUBSTRATES[input.substrateId];
  const pressureKpa = Math.max(45, input.cabinPressureKpa);
  const pressureRatio = pressureKpa / 101.325;

  // Spectral enhancement: Red 660nm peak + modest Emerson far-red boost (up to +7%)
  const redOpt = 1 - Math.abs(input.redBlueRatio - 75) * 0.0022;
  const farRedBoost = 1 + Math.min(0.075, input.farRedFraction * 0.005);
  const spectralFactor = Math.max(0.86, Math.min(1.08, redOpt * farRedBoost));

  // Combined substrate & water stress modifiers (AstroRegolith coupling)
  const rootStress = Math.max(
    0.25,
    sub.waterStressFactor * input.waterAvailability
  );
  const nutrientScale = sub.nutrientFactor;

  const eaKpa = satVaporPressureKpa(input.airTempC) * (input.relativeHumidity / 100);
  const csPpm = Math.max(200, input.co2Ppm);
  const csBar = csPpm * 1e-6 * (pressureKpa / 100); // partial pressure in bar (~Pa/1e5)

  // Convert absorbed PPFD (umol m-2 s-1) to PAR W/m2 (~0.217 J/umol for red/blue LEDs)
  const parWm2 = input.absorbedPPFD * 0.217;
  const totalShortwaveWm2 = parWm2 + input.absorbedNIR;

  // Iterative fixed-point solver (5 iterations converges < 0.01 C)
  let tLeaf = input.airTempC + 0.5;
  let gs = 0.22;
  let gb = 1.0;
  let an = 8.0;
  let transE = 2.0;
  let netRad = totalShortwaveWm2;
  let vpdKpa = Math.max(0.15, satVaporPressureKpa(tLeaf) - eaKpa);

  const sigma = 5.670374419e-8;
  const emissivity = 0.96;
  const cpAir = 29.3; // J mol-1 K-1
  const lambdaLatent = 44000; // J mol-1

  for (let iter = 0; iter < 6; iter++) {
    const tK = tLeaf + 273.15;
    const tAirK = input.airTempC + 273.15;

    // 1. Gravity & airflow dependent boundary layer conductance (LunarLeaf-CFD bridge)
    gb = computeBoundaryLayerGb(
      input.airflowMs,
      input.gravityG,
      sp.leafWidthM,
      tLeaf - input.airTempC,
      pressureKpa
    );

    // 2. Arrhenius temperature responses for FvCB C3 Photosynthesis
    const invDiff = 1 / 298.15 - 1 / tK;
    const rGas = 0.008314; // kJ mol-1 K-1
    const vcmax =
      sp.vcmax25 *
      nutrientScale *
      Math.exp(65.33 / rGas * invDiff) /
      (1 + Math.exp((0.65 * tK - 202.0) / (rGas * tK)));
    const jmax =
      sp.jmax25 *
      nutrientScale *
      Math.exp(43.54 / rGas * invDiff) /
      (1 + Math.exp((0.65 * tK - 200.0) / (rGas * tK)));
    const rd = sp.rd25 * Math.exp(46.39 / rGas * invDiff);

    // CO2 compensation point Gamma* & Michaelis constants (ubar -> ppm equivalent at 100kPa)
    const gammaStar = 42.75 * Math.exp(37.83 / rGas * invDiff);
    const kc = 404.9 * Math.exp(79.43 / rGas * invDiff);
    const ko = 278400 * Math.exp(36.38 / rGas * invDiff); // ubar
    const o2Ubar = 210000 * pressureRatio;
    const kmEff = kc * (1 + o2Ubar / ko);

    // Electron transport J (non-rectangular hyperbola)
    const theta = 0.7;
    const iEff = input.absorbedPPFD * sp.quantumYield * 4.0 * spectralFactor;
    const jRate =
      (iEff + jmax - Math.sqrt(Math.max(0, Math.pow(iEff + jmax, 2) - 4 * theta * iEff * jmax))) /
      (2 * theta);

    // Total CO2 conductance from ambient air to intercellular space
    // Hypobaric pressure increases binary gas diffusivity D ~ 1/P
    const hypobaricDiffBoost = Math.pow(1 / pressureRatio, 0.25);
    const gTotalCO2 = Math.max(
      0.015,
      (1 / (1.6 / Math.max(0.01, gs) + 1.37 / Math.max(0.05, gb))) * hypobaricDiffBoost
    );

    // Intercellular CO2 concentration Ci (ubar)
    const caUbar = csBar * 1e6;
    const ci = Math.max(
      gammaStar + 8,
      caUbar - (Math.max(0, an) / Math.max(0.02, gTotalCO2)) * (pressureKpa / 100)
    );

    // Rubisco-limited (Wc) & RuBP-regeneration-limited (Wj) rates
    const wc = (vcmax * (ci - gammaStar)) / (ci + kmEff);
    const wj = (jRate * (ci - gammaStar)) / (4 * ci + 8 * gammaStar);

    // Smooth minimum (colimitation)
    const grossA = Math.min(wc, wj);
    an = grossA * (0.85 + 0.15 * rootStress) - rd;

    // 3. Ball-Woodrow-Berry Stomatal Conductance (mol H2O m-2 s-1)
    const esLeaf = satVaporPressureKpa(tLeaf);
    vpdKpa = Math.max(0.12, esLeaf - eaKpa);
    const rhSurface = Math.max(0.25, Math.min(0.98, eaKpa / Math.max(0.4, esLeaf)));
    const vpdPenalty = 1 / (1 + Math.max(0, vpdKpa - 1.4) * 0.35);
    const gsTarget =
      sp.g0 +
      sp.bwbSlope *
        (Math.max(0, an) * rhSurface / Math.max(180, caUbar)) *
        rootStress *
        vpdPenalty *
        1.15;
    gs = 0.55 * gs + 0.45 * Math.max(sp.g0, Math.min(1.4, gsTarget));

    // 4. Leaf Energy Balance: R_net = H + lambda * E
    const lwNet = 2 * emissivity * sigma * (Math.pow(tAirK, 4) - Math.pow(tK, 4));
    netRad = totalShortwaveWm2 + lwNet;

    const gWaterTotal = (gs * gb) / Math.max(0.01, gs + gb);
    const gHeat = gb / 1.08;
    const sSlope = slopeSatVaporKpa(tLeaf);
    const lwLinear = 8 * emissivity * sigma * Math.pow(tAirK, 3);

    // Linearized energy balance step for stability
    const latentAtAir =
      lambdaLatent * gWaterTotal * Math.max(0, satVaporPressureKpa(input.airTempC) - eaKpa) / pressureKpa;
    const denom =
      cpAir * gHeat + (lambdaLatent * gWaterTotal * sSlope) / pressureKpa + lwLinear;
    const tLeafNext = input.airTempC + (totalShortwaveWm2 - latentAtAir) / Math.max(1, denom);

    // Clamp & relax to prevent oscillation under extreme 0g low-airflow cases
    tLeaf = 0.55 * tLeaf + 0.45 * Math.max(input.airTempC - 6, Math.min(input.airTempC + 18, tLeafNext));
    transE = Math.max(
      0.02,
      (gWaterTotal * Math.max(0.05, satVaporPressureKpa(tLeaf) - eaKpa) / pressureKpa) * 1000
    ); // mmol H2O m-2 s-1
  }

  const wue = an > 0 ? an / Math.max(0.05, transE) : 0;
  const thermalStress = Math.max(0, (tLeaf - 28.5) / 10);
  const chlorophyllHealth = Math.max(
    0.22,
    Math.min(1, nutrientScale * (0.7 + 0.3 * rootStress) - thermalStress * 0.35)
  );

  return {
    netRadiationWm2: netRad,
    leafTempC: tLeaf,
    boundaryLayerGb: gb,
    stomatalGs: gs,
    photosynthesisAn: an,
    transpirationE: transE,
    vpdKpa,
    wue,
    chlorophyllHealth,
  };
}

// Generate 3D leaf-resolved canopy primitives matching each crop's morphology
// Tray footprint in 3D scene: 1.6m (X) x 1.0m (Z)
export function generateCanopyGeometry(params: SimulationParams): LeafPrimitive[] {
  const sp = CROP_SPECIES[params.species];
  const seed =
    params.species.length * 1009 +
    Math.round(params.growthDay * 13) +
    Math.round(params.plantDensity * 7) +
    Math.round(params.targetLai * 31);
  const rand = mulberry32(seed);

  const trayWidth = 1.6; // X (m)
  const trayDepth = 1.0; // Z (m)
  const trayArea = trayWidth * trayDepth;

  // Physical ceiling below the overhead luminaire LED bars (lampY - 0.033m LED bottom - 0.009m clearance - 0.02m bed top)
  const lampY = Math.max(0.32, Math.min(0.86, params.lampHeightCm / 100));
  const ceilingLeafY = Math.max(0.08, lampY - 0.062);

  // Scale canopy maturity by growthDay (7 to 60 DAE)
  const maturity = Math.min(1.0, Math.max(0.28, (params.growthDay - 3) / 36));
  const maxHeightM = Math.min(ceilingLeafY - 0.02, (sp.maxHeightCm / 100) * (0.4 + 0.65 * maturity));

  // Number of virtual plants fitted into the representative 1.6m x 1.0m bay section
  const rawPlants = Math.round(params.plantDensity * trayArea * 0.45);
  const numPlants = Math.max(6, Math.min(36, rawPlants));

  const cols = Math.max(2, Math.round(Math.sqrt(numPlants * (trayWidth / trayDepth))));
  const rows = Math.max(2, Math.ceil(numPlants / cols));

  // Target total leaves scaled by LAI (bounded 220..620 for crisp 60fps Three.js instancing)
  const targetLeavesTotal = Math.round(
    Math.max(200, Math.min(580, 150 + params.targetLai * 92 * maturity))
  );
  const leavesPerPlant = Math.max(6, Math.round(targetLeavesTotal / (rows * cols)));

  const leaves: LeafPrimitive[] = [];
  let leafId = 0;

  const cellW = (trayWidth - 0.18) / cols;
  const cellD = (trayDepth - 0.16) / rows;
  const goldenAngle = 2.399963229728653; // 137.508 deg phyllotaxis

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const plantIndex = r * cols + c;
      const baseX = -trayWidth / 2 + 0.09 + (c + 0.5) * cellW + (rand() - 0.5) * cellW * 0.16;
      const baseZ = -trayDepth / 2 + 0.08 + (r + 0.5) * cellD + (rand() - 0.5) * cellD * 0.16;
      const plantHeight = maxHeightM * (0.86 + rand() * 0.26);
      const phase = rand() * Math.PI * 2;

      for (let l = 0; l < leavesPerPlant; l++) {
        const frac = (l + 0.5) / leavesPerPlant; // 0 = bottom/inner, 1 = top/outer
        const az = phase + l * goldenAngle + (rand() - 0.5) * 0.18;

        let x = baseX;
        let y = 0.04;
        let z = baseZ;
        let pitch = 0.35; // elevation tilt from horizontal
        let roll = (rand() - 0.5) * 0.22;
        let len = sp.leafLengthM * (0.65 + 0.5 * maturity);
        let wid = sp.leafWidthM * (0.65 + 0.5 * maturity);

        if (params.species === 'dwarf_wheat') {
          // Erectophile vertical grass blades emerging from tightly clustered tillers
          const tillerR = (0.015 + rand() * 0.042) * Math.min(1, cellW / 0.18);
          x = baseX + Math.cos(az) * tillerR;
          z = baseZ + Math.sin(az) * tillerR;
          y = 0.06 + frac * plantHeight * 0.88;
          pitch = 0.72 + (1 - frac) * 0.45 + (rand() - 0.5) * 0.2;
          len *= 0.85 + frac * 0.45;
          wid *= 0.9 + rand() * 0.2;
        } else if (params.species === 'red_lettuce') {
          // Spiral rosette: inner young leaves upright, outer mature leaves spread wider
          const radius = (0.015 + (1 - frac * 0.72) * 0.125 * maturity) * (0.85 + rand() * 0.25);
          x = baseX + Math.cos(az) * radius;
          z = baseZ + Math.sin(az) * radius;
          y = 0.018 + frac * plantHeight * 0.76 + (1 - frac) * 0.012;
          pitch = 0.18 + frac * 0.62 + (rand() - 0.5) * 0.12;
          const sizeCurve = 0.55 + Math.sin((1 - frac * 0.65) * Math.PI * 0.85) * 0.65;
          len *= sizeCurve;
          wid *= sizeCurve;
        } else if (params.species === 'arabidopsis') {
          // True basal rosette: all petioles radiate from a tight central crown near the substrate
          const crownR = (0.003 + (1 - frac) * 0.008) * (0.8 + rand() * 0.4);
          x = baseX + Math.cos(az) * crownR;
          z = baseZ + Math.sin(az) * crownR;
          y = 0.006 + frac * 0.026 * maturity;
          // Outer mature leaves lie nearly flat; inner young leaves angle upward
          pitch = 0.07 + Math.pow(frac, 1.55) * 0.72 + (rand() - 0.5) * 0.08;
          // Juvenile cotyledons (low frac) & newest inner leaves (high frac) are smaller
          const rosetteCurve = 0.45 + Math.sin(Math.pow(1 - frac * 0.82, 0.75) * Math.PI) * 0.72;
          len *= rosetteCurve * 1.2;
          wid *= rosetteCurve;
        } else {
          // Bushy branching canopy (Dwarf Tomato / Soybean)
          const tierRadius = (0.025 + Math.sin(frac * Math.PI * 0.85) * 0.11 * maturity) * (0.85 + rand() * 0.3);
          x = baseX + Math.cos(az) * tierRadius;
          z = baseZ + Math.sin(az) * tierRadius;
          y = 0.06 + frac * plantHeight * 0.92;
          pitch = 0.12 + (1 - frac) * 0.38 + (rand() - 0.5) * 0.22;
          len *= 0.75 + (1 - Math.abs(frac - 0.55)) * 0.45;
          wid *= 0.75 + (1 - Math.abs(frac - 0.55)) * 0.45;
        }

        // Enforce hard physical clearance below the overhead light rack (prevent clipping through luminaire)
        y = Math.min(y, ceilingLeafY - 0.015);
        const bladeSpan = len * 1.15;
        const tipRise = Math.sin(Math.max(0, pitch)) * bladeSpan + 0.012;
        if (y + tipRise > ceilingLeafY) {
          const availableRise = Math.max(0.0, ceilingLeafY - y - 0.012);
          const maxPitch = Math.asin(Math.min(1, availableRise / Math.max(0.02, bladeSpan)));
          pitch = Math.min(pitch, maxPitch);
        }

        // Clamp within bay bounds
        x = Math.max(-trayWidth / 2 + 0.05, Math.min(trayWidth / 2 - 0.05, x));
        z = Math.max(-trayDepth / 2 + 0.05, Math.min(trayDepth / 2 - 0.05, z));

        // Compute leaf surface normal from pitch & azimuth (blade points outward along az, tilted up by pitch)
        const ny = Math.max(0.18, Math.cos(pitch));
        const horiz = Math.sin(pitch);
        const nx = Math.cos(az) * horiz;
        const nz = Math.sin(az) * horiz;

        const areaM2 = len * wid * 0.72; // elliptical blade fill factor
        const layerIndex = Math.min(5, Math.floor(frac * 6));

        leaves.push({
          id: leafId++,
          plantIndex,
          layerIndex,
          x,
          y,
          z,
          rotX: pitch,
          rotY: az,
          rotZ: roll,
          nx,
          ny,
          nz,
          lengthM: len,
          widthM: wid,
          areaM2,
          absorbedPPFD: 0,
          absorbedNIR: 0,
          netRadiationWm2: 0,
          leafTempC: params.airTempC,
          boundaryLayerGb: 1,
          stomatalGs: 0.2,
          photosynthesisAn: 0,
          transpirationE: 1,
          vpdKpa: 1,
          wue: 0,
          chlorophyllHealth: 0.9,
        });
      }
    }
  }

  return leaves;
}

// Compute light intensity factor at a given hour of the 24-hour cycle
export function getDiurnalLightFactor(params: SimulationParams, hour: number): number {
  const halfPhoto = params.photoperiodHours / 2;
  const startHr = 12 - halfPhoto;
  const endHr = 12 + halfPhoto;

  if (hour < startHr || hour >= endHr) {
    return 0;
  }

  if (params.lightMode === 'led_array') {
    // Smooth 30-min dawn/dusk LED ramp
    if (hour - startHr < 0.8) return 0.45 + 0.55 * ((hour - startHr) / 0.8);
    if (endHr - hour < 0.8) return 0.45 + 0.55 * ((endHr - hour) / 0.8);
    return 1.0;
  }

  // Solar collector / greenhouse dome follows sinusoidal solar elevation
  const phase = ((hour - startHr) / Math.max(1, params.photoperiodHours)) * Math.PI;
  return Math.max(0.08, Math.sin(phase));
}

// Main Helios coupled 3D biophysical simulation pass
export function runHeliosSimulation(params: SimulationParams): SimulationResult {
  const sp = CROP_SPECIES[params.species];
  const sub = SUBSTRATES[params.substrate];

  // 1. CanopyGenerator & OpenSimRoot plug-ins
  const leaves = generateCanopyGeometry(params);
  const rootResult = generateRootSystem(params, leaves.length);
  const effectiveWaterAvailability =
    params.coupleRootUptake !== false ? rootResult.summary.effectiveWaterFactor : params.waterAvailability;
  const lampHeightM = params.lampHeightCm / 100;
  const maxCanopyY = Math.max(0.12, ...leaves.map((l) => l.y));

  // Current hour light factor (so diurnal scrubber immediately lights/cools the 3D scene!)
  const hourFactor = getDiurnalLightFactor(params, params.diurnalHour);
  const incidentPPFD = params.ppfd * hourFactor;

  // Solar angle for solar collector mode
  const solarAz = ((params.diurnalHour - 12) / 12) * Math.PI * 0.7;
  const solarDirX = params.lightMode === 'lunar_solar_collector' ? Math.sin(solarAz) * 0.45 : 0;
  const solarDirY = params.lightMode === 'lunar_solar_collector' ? Math.sqrt(1 - solarDirX * solarDirX) : 1;
  const solarDirZ = 0;

  // Extinction coefficient depends on leaf angle distribution (erectophile wheat lets light deeper)
  const kExt = params.species === 'dwarf_wheat' ? 0.52 : params.species === 'soybean' ? 0.78 : 0.66;

  // Build spatial column density map (8x5 grid) for realistic 3D self-shading occlusion
  const gridCols = 8;
  const gridRows = 5;
  const cellHeightBuckets: number[][][] = Array.from({ length: gridCols }, () =>
    Array.from({ length: gridRows }, () => [])
  );

  for (const leaf of leaves) {
    const gx = Math.max(0, Math.min(gridCols - 1, Math.floor(((leaf.x + 0.8) / 1.6) * gridCols)));
    const gz = Math.max(0, Math.min(gridRows - 1, Math.floor(((leaf.z + 0.5) / 1.0) * gridRows)));
    cellHeightBuckets[gx][gz].push(leaf.y);
  }
  for (let gx = 0; gx < gridCols; gx++) {
    for (let gz = 0; gz < gridRows; gz++) {
      cellHeightBuckets[gx][gz].sort((a, b) => b - a);
    }
  }

  // 2. RadiationModel + Coupled EnergyBalance + StomatalConductance + Photosynthesis per 3D leaf
  let sumPPFD = 0;
  let maxPPFD = 0;
  let sumTleaf = 0;
  let maxTleaf = -99;
  let sumAn = 0;
  let sumGs = 0;
  let sumGb = 0;
  let sumTrans = 0;
  let totalLeafArea = 0;

  // Ranges for colormap normalization
  let minPPFD = Infinity;
  let minTleaf = Infinity;
  let minAn = Infinity;
  let maxAn = -Infinity;
  let minGs = Infinity;
  let maxGs = -Infinity;
  let minGb = Infinity;
  let maxGb = -Infinity;

  for (const leaf of leaves) {
    const gx = Math.max(0, Math.min(gridCols - 1, Math.floor(((leaf.x + 0.8) / 1.6) * gridCols)));
    const gz = Math.max(0, Math.min(gridRows - 1, Math.floor(((leaf.z + 0.5) / 1.0) * gridRows)));
    const heightsAbove = cellHeightBuckets[gx][gz].filter((h) => h > leaf.y + 0.015).length;

    // Cumulative LAI above this leaf primitive
    const relDepth = Math.max(0, (maxCanopyY - leaf.y) / Math.max(0.08, maxCanopyY));
    const localLaiAbove =
      params.targetLai * (0.58 * relDepth + 0.42 * Math.min(1, heightsAbove / 11));

    // LED panel spatial footprint falloff near bay edges & inverse-square distance
    const distFromLamp = Math.max(0.14, lampHeightM - leaf.y);
    const refDist = Math.max(0.22, lampHeightM - maxCanopyY * 0.5);
    const distanceFactor = Math.min(1.28, Math.max(0.68, Math.pow(refDist / distFromLamp, 0.72)));
    const edgeFalloff =
      1 - 0.14 * Math.pow(leaf.x / 0.85, 2) - 0.12 * Math.pow(leaf.z / 0.55, 2);

    // Cosine incidence with light source vector
    const cosInc = Math.max(
      0.22,
      Math.abs(leaf.nx * solarDirX + leaf.ny * solarDirY + leaf.nz * solarDirZ)
    );

    // Direct + scattered diffuse PAR + substrate upward reflection (Helios multi-bounce)
    const directTransmittance = Math.exp(-kExt * localLaiAbove);
    const directPar = incidentPPFD * distanceFactor * edgeFalloff * directTransmittance * (0.45 + 0.55 * cosInc);
    const diffusePar = incidentPPFD * 0.22 * Math.exp(-0.42 * localLaiAbove);
    const bedReflectPar =
      incidentPPFD * sub.surfaceAlbedo * 0.18 * Math.exp(-kExt * params.targetLai) * (1 - relDepth * 0.4);

    // Leaf PAR absorptance ~0.85
    const absorbedPPFD = Math.max(0, (directPar + diffusePar + bedReflectPar) * 0.85);

    // NIR + thermal load from LEDs vs broad-spectrum solar collector
    const nirRatio = params.lightMode === 'lunar_solar_collector' ? 0.52 : 0.14 + params.farRedFraction * 0.008;
    const absorbedNIR = absorbedPPFD * 0.217 * nirRatio;

    const solved = solveSingleLeafBiophysics({
      absorbedPPFD,
      absorbedNIR,
      airTempC: params.airTempC,
      relativeHumidity: params.relativeHumidity,
      co2Ppm: params.co2Ppm,
      airflowMs: params.airflowMs,
      gravityG: params.gravityG,
      cabinPressureKpa: params.cabinPressureKpa,
      speciesId: params.species,
      substrateId: params.substrate,
      waterAvailability: effectiveWaterAvailability,
      redBlueRatio: params.redBlueRatio,
      farRedFraction: params.farRedFraction,
    });

    leaf.absorbedPPFD = absorbedPPFD;
    leaf.absorbedNIR = absorbedNIR;
    leaf.netRadiationWm2 = solved.netRadiationWm2;
    leaf.leafTempC = solved.leafTempC;
    leaf.boundaryLayerGb = solved.boundaryLayerGb;
    leaf.stomatalGs = solved.stomatalGs;
    leaf.photosynthesisAn = solved.photosynthesisAn;
    leaf.transpirationE = solved.transpirationE;
    leaf.vpdKpa = solved.vpdKpa;
    leaf.wue = solved.wue;
    leaf.chlorophyllHealth = solved.chlorophyllHealth;

    sumPPFD += absorbedPPFD;
    maxPPFD = Math.max(maxPPFD, absorbedPPFD);
    minPPFD = Math.min(minPPFD, absorbedPPFD);

    sumTleaf += solved.leafTempC;
    maxTleaf = Math.max(maxTleaf, solved.leafTempC);
    minTleaf = Math.min(minTleaf, solved.leafTempC);

    sumAn += solved.photosynthesisAn;
    minAn = Math.min(minAn, solved.photosynthesisAn);
    maxAn = Math.max(maxAn, solved.photosynthesisAn);

    sumGs += solved.stomatalGs;
    minGs = Math.min(minGs, solved.stomatalGs);
    maxGs = Math.max(maxGs, solved.stomatalGs);

    sumGb += solved.boundaryLayerGb;
    minGb = Math.min(minGb, solved.boundaryLayerGb);
    maxGb = Math.max(maxGb, solved.boundaryLayerGb);

    sumTrans += solved.transpirationE;
    totalLeafArea += leaf.areaM2;
  }

  const n = Math.max(1, leaves.length);
  const meanPPFD = sumPPFD / n;
  const meanLeafTempC = sumTleaf / n;
  const meanPhotosynthesisAn = sumAn / n;
  const meanStomatalGs = sumGs / n;
  const meanBoundaryLayerGb = sumGb / n;
  const meanTranspirationE = sumTrans / n;

  // Canopy-integrated fluxes scaled by target LAI (effective leaf area per m2 ground)
  const effectiveLai = params.targetLai;
  const canopyNetAssimilation = meanPhotosynthesisAn * effectiveLai * 0.72; // accounting for sunlit/shaded integral
  const lightInterceptedPct = Math.min(98.5, (1 - Math.exp(-kExt * effectiveLai)) * 100);

  // 3. 24-Hour Diurnal Simulation Curve
  const diurnal: DiurnalPoint[] = [];
  let dailyCarbonMolM2 = 0;
  let dailyWaterLM2 = 0;
  let dailyDli = 0;
  let dailyLightKwhM2 = 0;

  for (let h = 0; h < 24; h++) {
    const lf = getDiurnalLightFactor(params, h);
    const hrPPFD = params.ppfd * lf;
    // Slight realistic chamber diurnal temperature drop during dark period (-2.5 C)
    const hrAirTemp = lf > 0 ? params.airTempC : params.airTempC - 2.5;
    // Sunlit + shaded two-big-leaf analytical integration consistent with 3D leaf mean
    const sunlitFrac = (1 - Math.exp(-kExt * effectiveLai)) / Math.max(0.25, kExt * effectiveLai);
    const sunlitPPFD = hrPPFD * 0.86;
    const shadedPPFD = hrPPFD * 0.24;
    const nirRatio = params.lightMode === 'lunar_solar_collector' ? 0.52 : 0.16;

    const sSun = solveSingleLeafBiophysics({
      absorbedPPFD: sunlitPPFD,
      absorbedNIR: sunlitPPFD * 0.217 * nirRatio,
      airTempC: hrAirTemp,
      relativeHumidity: params.relativeHumidity,
      co2Ppm: params.co2Ppm,
      airflowMs: params.airflowMs,
      gravityG: params.gravityG,
      cabinPressureKpa: params.cabinPressureKpa,
      speciesId: params.species,
      substrateId: params.substrate,
      waterAvailability: effectiveWaterAvailability,
      redBlueRatio: params.redBlueRatio,
      farRedFraction: params.farRedFraction,
    });
    const sShade = solveSingleLeafBiophysics({
      absorbedPPFD: shadedPPFD,
      absorbedNIR: shadedPPFD * 0.217 * nirRatio,
      airTempC: hrAirTemp,
      relativeHumidity: params.relativeHumidity,
      co2Ppm: params.co2Ppm,
      airflowMs: params.airflowMs,
      gravityG: params.gravityG,
      cabinPressureKpa: params.cabinPressureKpa,
      speciesId: params.species,
      substrateId: params.substrate,
      waterAvailability: effectiveWaterAvailability,
      redBlueRatio: params.redBlueRatio,
      farRedFraction: params.farRedFraction,
    });

    const hrMeanAn = sunlitFrac * sSun.photosynthesisAn + (1 - sunlitFrac) * sShade.photosynthesisAn;
    const hrCanopyAn = hrMeanAn * effectiveLai * 0.72; // umol CO2 m-2 ground s-1
    const hrMeanTleaf = sunlitFrac * sSun.leafTempC + (1 - sunlitFrac) * sShade.leafTempC;
    const hrMeanTrans =
      (sunlitFrac * sSun.transpirationE + (1 - sunlitFrac) * sShade.transpirationE) *
      effectiveLai *
      0.72; // mmol H2O m-2 ground s-1

    // Convert mmol H2O m-2 s-1 to L m-2 hr-1 (= mm/hr): * 18.015e-6 kg/mmol * 3600 s/hr
    const transMmHr = hrMeanTrans * 18.015e-6 * 3600;
    const o2MolM2Hr = (hrCanopyAn * 3600) / 1e6; // 1:1 photosynthetic quotient ~1.05 -> conservative 1.0

    // Electrical power for LED array across entire grow area (kW)
    // Solar collector mode uses 22% supplemental LED power
    const elecScale = params.lightMode === 'lunar_solar_collector' ? 0.22 : 1.0;
    const hrPowerKw =
      ((hrPPFD / Math.max(1.2, params.ledEfficacyUmolJ)) * params.growAreaM2 * elecScale) / 1000;

    dailyCarbonMolM2 += o2MolM2Hr;
    dailyWaterLM2 += transMmHr;
    dailyDli += (hrPPFD * 3600) / 1e6;
    dailyLightKwhM2 += ((hrPPFD / Math.max(1.2, params.ledEfficacyUmolJ)) * elecScale) / 1000;

    diurnal.push({
      hour: h,
      incidentPPFD: hrPPFD,
      meanAn: hrCanopyAn,
      meanTleaf: hrMeanTleaf,
      airTempC: hrAirTemp,
      transpirationMmHr: transMmHr,
      o2MolM2Hr,
      powerKw: hrPowerKw,
    });
  }

  // Dry biomass accumulation (g dry matter / m2 / day):
  // 1 mol net CO2 fixed -> ~30g CH2O * 0.68 carbon conversion efficiency (~20.4 g dry biomass / mol C)
  const dailyDryBiomassGM2 = Math.max(0, dailyCarbonMolM2 * 20.4);
  const edibleDryGM2 = dailyDryBiomassGM2 * sp.harvestIndex;
  const specificEnergyKwhKg =
    edibleDryGM2 > 0.1 ? (dailyLightKwhM2 / (edibleDryGM2 / 1000)) : 0;

  // 4. Vertical Canopy Profile (6 height bins from tray to top)
  const numBins = 6;
  const verticalProfile: VerticalProfileBin[] = [];
  for (let b = 0; b < numBins; b++) {
    const zMin = (b / numBins) * maxCanopyY;
    const zMax = ((b + 1) / numBins) * maxCanopyY + 0.001;
    const binLeaves = leaves.filter((l) => l.y >= zMin && l.y < zMax);
    const cnt = binLeaves.length;
    verticalProfile.push({
      heightCm: Math.round(((zMin + zMax) / 2) * 100),
      meanPPFD: cnt > 0 ? binLeaves.reduce((a, l) => a + l.absorbedPPFD, 0) / cnt : 0,
      meanAn: cnt > 0 ? binLeaves.reduce((a, l) => a + l.photosynthesisAn, 0) / cnt : 0,
      meanTleaf: cnt > 0 ? binLeaves.reduce((a, l) => a + l.leafTempC, 0) / cnt : params.airTempC,
      leafCount: cnt,
    });
  }

  // 5. Gravity x Airflow Sweep (LunarLeaf-CFD Comparison)
  const airflowSteps = [0.05, 0.1, 0.18, 0.3, 0.5, 0.8, 1.2];
  const gravitySweep: GravitySweepPoint[] = airflowSteps.map((u) => {
    const refPPFD = Math.max(250, params.ppfd * 0.72);
    const refNIR = refPPFD * 0.217 * 0.18;
    const solveG = (g: number) =>
      solveSingleLeafBiophysics({
        absorbedPPFD: refPPFD,
        absorbedNIR: refNIR,
        airTempC: params.airTempC,
        relativeHumidity: params.relativeHumidity,
        co2Ppm: params.co2Ppm,
        airflowMs: u,
        gravityG: g,
        cabinPressureKpa: params.cabinPressureKpa,
        speciesId: params.species,
        substrateId: params.substrate,
        waterAvailability: effectiveWaterAvailability,
        redBlueRatio: params.redBlueRatio,
        farRedFraction: params.farRedFraction,
      });

    const r0 = solveG(0.0);
    const rLunar = solveG(0.165);
    const rMars = solveG(0.38);
    const rEarth = solveG(1.0);

    return {
      airflowMs: u,
      deltaT_0g: r0.leafTempC - params.airTempC,
      deltaT_lunar: rLunar.leafTempC - params.airTempC,
      deltaT_mars: rMars.leafTempC - params.airTempC,
      deltaT_earth: rEarth.leafTempC - params.airTempC,
      an_0g: r0.photosynthesisAn,
      an_lunar: rLunar.photosynthesisAn,
      an_earth: rEarth.photosynthesisAn,
    };
  });

  // 6. CoSE Habitat Bioregenerative Life Support System (BLSS) Mass & Power Budget
  // NASA BVAD standard human metabolic rates per crew member:
  // O2 demand: 0.84 kg/crew/day; CO2 exhalation: 1.00 kg/crew/day; Potable H2O: 3.5 L/crew/day; Calories: 2800 kcal/crew/day
  const o2DemandKgDay = params.crewSize * 0.84;
  const co2ExhaledKgDay = params.crewSize * 1.0;
  const waterDemandLDay = params.crewSize * 3.5;

  // O2 molecular weight 32 g/mol, CO2 44.01 g/mol
  const o2ProducedKgDay = Math.max(0, dailyCarbonMolM2 * params.growAreaM2 * 0.032 * 1.05);
  const co2ScrubbedKgDay = Math.max(0, dailyCarbonMolM2 * params.growAreaM2 * 0.04401);
  const waterRecoveredLDay = Math.max(0, dailyWaterLM2 * params.growAreaM2 * 0.94); // 94% condenser recovery

  const edibleDryBiomassGDay = edibleDryGM2 * params.growAreaM2;
  const edibleFreshBiomassKgDay = (edibleDryBiomassGDay / Math.max(0.04, sp.dryToFreshRatio)) / 1000;
  const caloriesKcalDay = edibleDryBiomassGDay * sp.kcalPerGramDry;
  const calorieDemand = params.crewSize * 2800;

  const avgLightingPowerKw = (dailyLightKwhM2 * params.growAreaM2) / 24;
  const hvacThermalKw = avgLightingPowerKw * 0.82 + (waterRecoveredLDay * 2.26) / 86.4; // latent condensation + sensible rejection
  const totalPowerKw = avgLightingPowerKw + hvacThermalKw * 0.35 + params.growAreaM2 * 0.018; // fan & pump load

  // Equivalent System Mass (ESM) rough NASA lunar surface estimate:
  // Structure (~28 kg/m2) + Power (~85 kg/kW nuclear/solar+battery) + Thermal (~60 kg/kW_th)
  const equivalentSystemMassKg =
    params.growAreaM2 * 28 + totalPowerKw * 85 + hvacThermalKw * 48;

  const meanDeltaT = meanLeafTempC - params.airTempC;
  let boundaryLayerStatus: HabitatBLSSSummary['boundaryLayerStatus'] = 'nominal';
  let boundaryLayerMessage =
    'Forced convection maintains thin leaf boundary layers and stable gas exchange.';
  if (meanBoundaryLayerGb < 0.42 || meanDeltaT > 3.6) {
    boundaryLayerStatus = 'stagnant';
    boundaryLayerMessage =
      'Low gravity suppresses buoyant convection; increase forced fan velocity above 0.30 m/s to prevent leaf overheating and CO2 depletion.';
  } else if (meanBoundaryLayerGb < 0.72 || meanDeltaT > 2.2) {
    boundaryLayerStatus = 'elevated';
    boundaryLayerMessage =
      'Moderate boundary-layer resistance detected under reduced gravity; consider raising cabin airflow slightly for peak assimilation.';
  }

  const habitat: HabitatBLSSSummary = {
    crewSize: params.crewSize,
    growAreaM2: params.growAreaM2,
    o2ProducedKgDay,
    o2DemandKgDay,
    o2CoveragePct: Math.min(250, (o2ProducedKgDay / Math.max(0.1, o2DemandKgDay)) * 100),
    co2ScrubbedKgDay,
    co2ExhaledKgDay,
    co2CoveragePct: Math.min(250, (co2ScrubbedKgDay / Math.max(0.1, co2ExhaledKgDay)) * 100),
    waterRecoveredLDay,
    waterDemandLDay,
    waterCoveragePct: Math.min(250, (waterRecoveredLDay / Math.max(0.1, waterDemandLDay)) * 100),
    edibleDryBiomassGDay,
    edibleFreshBiomassKgDay,
    caloriesKcalDay,
    calorieCoveragePct: Math.min(200, (caloriesKcalDay / Math.max(100, calorieDemand)) * 100),
    lightingPowerKw: avgLightingPowerKw,
    hvacThermalKw,
    totalPowerKw,
    equivalentSystemMassKg,
    boundaryLayerStatus,
    boundaryLayerMessage,
  };

  const summary: CanopySummary = {
    leafCount: leaves.length,
    totalLeafAreaM2: totalLeafArea,
    effectiveLai,
    meanPPFD,
    maxPPFD,
    meanLeafTempC,
    maxLeafTempC: maxTleaf,
    meanDeltaTempC: meanDeltaT,
    meanPhotosynthesisAn,
    canopyNetAssimilation,
    meanStomatalGs,
    meanBoundaryLayerGb,
    meanTranspirationE,
    canopyTranspirationLDayM2: dailyWaterLM2,
    dailyDryBiomassGM2,
    dliMolM2Day: dailyDli,
    specificEnergyKwhKg,
    lightInterceptedPct,
  };

  return {
    timestamp: new Date().toISOString(),
    params,
    leaves,
    roots: rootResult.roots,
    rootSummary: rootResult.summary,
    summary,
    diurnal,
    verticalProfile,
    gravitySweep,
    habitat,
    ranges: {
      ppfd: {
        min: 0,
        max: Math.max(100, Math.round(maxPPFD * 1.05)),
        unit: 'µmol·m⁻²·s⁻¹',
        label: 'Absorbed PPFD',
      },
      leaf_temp: {
        min: Math.floor(Math.min(minTleaf, params.airTempC - 1.5)),
        max: Math.ceil(Math.max(maxTleaf, params.airTempC + 4.5)),
        unit: '°C',
        label: 'Leaf Surface Temperature',
      },
      photosynthesis: {
        min: Math.min(0, Math.floor(minAn)),
        max: Math.max(6, Math.ceil(maxAn * 1.05)),
        unit: 'µmol·m⁻²·s⁻¹',
        label: 'Net Photosynthesis An',
      },
      stomatal: {
        min: 0,
        max: Math.max(0.25, Number((maxGs * 1.08).toFixed(2))),
        unit: 'mol·m⁻²·s⁻¹',
        label: 'Stomatal Conductance gs',
      },
      boundary_layer: {
        min: Math.max(0, Number((minGb * 0.85).toFixed(2))),
        max: Math.max(0.8, Number((maxGb * 1.15).toFixed(2))),
        unit: 'mol·m⁻²·s⁻¹',
        label: 'Boundary Layer gb',
      },
    },
  };
}
