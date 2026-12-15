export type CropSpeciesId =
  | 'dwarf_wheat'
  | 'red_lettuce'
  | 'dwarf_tomato'
  | 'arabidopsis'
  | 'soybean';

export type SubstrateId =
  | 'hydroponic_nft'
  | 'mare_regolith_lhs1'
  | 'highlands_regolith_biochar'
  | 'sintered_regolith';

export type LightModeId = 'led_array' | 'lunar_solar_collector';

export type ChamberTypeId =
  | 'lunar_bay'
  | 'artemis_leaf'
  | 'iss_veggie'
  | 'mars_dome';

export type OverlayMode =
  | 'albedo'
  | 'ppfd'
  | 'leaf_temp'
  | 'photosynthesis'
  | 'stomatal'
  | 'boundary_layer';

export type WorkspaceTab = 'viewport' | 'plots' | 'cfd' | 'habitat' | 'export';

export interface CropSpeciesSpec {
  id: CropSpeciesId;
  name: string;
  scientificName: string;
  architecture: string;
  vcmax25: number; // umol m-2 s-1
  jmax25: number; // umol m-2 s-1
  rd25: number; // umol m-2 s-1
  quantumYield: number; // mol CO2 / mol photons
  g0: number; // mol m-2 s-1
  bwbSlope: number; // Ball-Woodrow-Berry m
  leafWidthM: number; // characteristic leaf width (m)
  leafLengthM: number; // typical blade length (m)
  maxHeightCm: number;
  typicalLai: number;
  harvestIndex: number; // edible fraction of dry biomass
  dryToFreshRatio: number;
  kcalPerGramDry: number;
  baseAlbedoHex: string;
  stressedAlbedoHex: string;
  isFibrousRoot?: boolean;
  maxRootDepthCm?: number;
  rootElongationCmDay?: number;
  lateralBranchDensity?: number;
}

export interface SubstrateSpec {
  id: SubstrateId;
  name: string;
  shortLabel: string;
  waterStressFactor: number; // 1.0 = optimal hydroponics, lower = matric/regolith stress
  nutrientFactor: number; // scales Vcmax / chlorophyll
  surfaceAlbedo: number; // PAR reflectance of bed surface
  bedColorHex: string;
  sourceNote: string;
  mechanicalImpedance?: number; // 0 = hydroponic, 0.25..0.75 = regolith compaction
  hydraulicConductivity?: number; // relative 0..1
}

export interface SimulationParams {
  presetName: string;
  chamberType: ChamberTypeId;
  species: CropSpeciesId;
  growthDay: number; // Days after emergence (7 - 60)
  plantDensity: number; // plants / m2 (8 - 120)
  targetLai: number; // Leaf Area Index (0.6 - 5.5)

  // Radiation plugin
  lightMode: LightModeId;
  ppfd: number; // umol m-2 s-1 (100 - 1500)
  photoperiodHours: number; // h/day (8 - 24)
  redBlueRatio: number; // % Red 660nm (40 - 90; remainder Blue + Green/White)
  farRedFraction: number; // % Far-Red 730nm (0 - 20)
  lampHeightCm: number; // cm above tray (25 - 90)
  diurnalHour: number; // active inspection hour (0 - 23)

  // Energy Balance & LunarLeaf-CFD microclimate
  gravityG: number; // 0.0 (ISS), 0.165 (Moon), 0.38 (Mars), 1.0 (Earth)
  airflowMs: number; // forced fan velocity m/s (0.05 - 1.5)
  airTempC: number; // C (15 - 32)
  relativeHumidity: number; // % (35 - 90)
  cabinPressureKpa: number; // kPa (50 - 101.3)

  // Photosynthesis, Stomatal Conductance & AstroRegolith
  co2Ppm: number; // ppm (400 - 2500)
  substrate: SubstrateId;
  waterAvailability: number; // 0.35 - 1.0
  coupleRootUptake?: boolean; // OpenSimRoot root-to-shoot water coupling

  // CoSE Habitat BLSS Coupling
  growAreaM2: number; // m2 (1 - 200)
  crewSize: number; // astronauts (1 - 12)
  ledEfficacyUmolJ: number; // umol / J (1.8 - 3.6)
}

export interface LeafPrimitive {
  id: number;
  plantIndex: number;
  layerIndex: number;
  // Local bay coordinates in meters (centered on tray, y = height above tray)
  x: number;
  y: number;
  z: number;
  // Orientation (Euler radians) and surface normal
  rotX: number;
  rotY: number;
  rotZ: number;
  nx: number;
  ny: number;
  nz: number;
  // Physical blade scale in meters
  lengthM: number;
  widthM: number;
  areaM2: number;
  // Helios solved outputs
  absorbedPPFD: number; // umol m-2 s-1
  absorbedNIR: number; // W m-2
  netRadiationWm2: number; // W m-2
  leafTempC: number; // C
  boundaryLayerGb: number; // mol m-2 s-1
  stomatalGs: number; // mol m-2 s-1
  photosynthesisAn: number; // umol CO2 m-2 s-1
  transpirationE: number; // mmol H2O m-2 s-1
  vpdKpa: number; // kPa
  wue: number; // umol CO2 / mmol H2O
  chlorophyllHealth: number; // 0 - 1
}

export interface DiurnalPoint {
  hour: number;
  incidentPPFD: number;
  meanAn: number;
  meanTleaf: number;
  airTempC: number;
  transpirationMmHr: number;
  o2MolM2Hr: number;
  powerKw: number;
}

export interface VerticalProfileBin {
  heightCm: number;
  meanPPFD: number;
  meanAn: number;
  meanTleaf: number;
  leafCount: number;
}

export interface GravitySweepPoint {
  airflowMs: number;
  deltaT_0g: number;
  deltaT_lunar: number;
  deltaT_mars: number;
  deltaT_earth: number;
  an_0g: number;
  an_lunar: number;
  an_earth: number;
}

export interface HabitatBLSSSummary {
  crewSize: number;
  growAreaM2: number;
  o2ProducedKgDay: number;
  o2DemandKgDay: number;
  o2CoveragePct: number;
  co2ScrubbedKgDay: number;
  co2ExhaledKgDay: number;
  co2CoveragePct: number;
  waterRecoveredLDay: number;
  waterDemandLDay: number;
  waterCoveragePct: number;
  edibleDryBiomassGDay: number;
  edibleFreshBiomassKgDay: number;
  caloriesKcalDay: number;
  calorieCoveragePct: number;
  lightingPowerKw: number;
  hvacThermalKw: number;
  totalPowerKw: number;
  equivalentSystemMassKg: number;
  boundaryLayerStatus: 'nominal' | 'elevated' | 'stagnant';
  boundaryLayerMessage: string;
}

export interface CanopySummary {
  leafCount: number;
  totalLeafAreaM2: number;
  effectiveLai: number;
  meanPPFD: number;
  maxPPFD: number;
  meanLeafTempC: number;
  maxLeafTempC: number;
  meanDeltaTempC: number;
  meanPhotosynthesisAn: number;
  canopyNetAssimilation: number; // umol CO2 / m2 ground / s
  meanStomatalGs: number;
  meanBoundaryLayerGb: number;
  meanTranspirationE: number;
  canopyTranspirationLDayM2: number;
  dailyDryBiomassGM2: number;
  dliMolM2Day: number; // Daily Light Integral
  specificEnergyKwhKg: number;
  lightInterceptedPct: number;
}

export interface RootSegment {
  id: number;
  plantIndex: number;
  order: 0 | 1 | 2; // 0 = taproot/seminal, 1 = 1st-order lateral, 2 = 2nd-order fine root
  x0: number;
  y0: number; // depth <= 0 (meters below substrate surface)
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  radiusM: number;
  lengthM: number;
  waterUptakeRate: number; // relative 0..1
}

export interface RootSystemSummary {
  segmentCount: number;
  totalRootLengthM: number;
  rootSurfaceAreaCm2: number;
  maxRootDepthCm: number;
  rootShootRatio: number;
  waterUptakeLDayM2: number;
  gravitropismIndex: number; // 0..1 (1 = strong downward gravitropism)
  effectiveWaterFactor: number; // 0.35..1.0 coupled water supply factor
}

export interface SimulationResult {
  timestamp: string;
  params: SimulationParams;
  leaves: LeafPrimitive[];
  roots: RootSegment[];
  rootSummary: RootSystemSummary;
  summary: CanopySummary;
  diurnal: DiurnalPoint[];
  verticalProfile: VerticalProfileBin[];
  gravitySweep: GravitySweepPoint[];
  habitat: HabitatBLSSSummary;
  ranges: Record<Exclude<OverlayMode, 'albedo'>, { min: number; max: number; unit: string; label: string }>;
}

export interface ExperimentPreset {
  id: string;
  name: string;
  missionTag: string;
  description: string;
  linkedRepo?: string;
  params: SimulationParams;
}

export interface SavedRun {
  id: string;
  label: string;
  timestamp: string;
  params: SimulationParams;
  summary: CanopySummary;
  habitat: HabitatBLSSSummary;
}

export interface BarkerRepoRecord {
  name: string;
  description: string;
  url: string;
  category: 'BLSS & Habitats' | 'CFD & Microclimate' | 'Regolith & Substrates' | 'AstroBotany & Omics';
  couplingRole: string;
  presetId?: string;
  stars?: number;
  updatedAt?: string;
}
