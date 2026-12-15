import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, BookmarkPlus } from 'lucide-react';
import { CROP_SPECIES, EXPERIMENT_PRESETS, SUBSTRATES } from '../engine/presets';
import type { CropSpeciesId, SimulationParams, SubstrateId } from '../engine/types';

interface ParameterRackProps {
  params: SimulationParams;
  onChange: (next: SimulationParams) => void;
  onSelectPreset: (presetId: string) => void;
  onSaveSnapshot: () => void;
  onReset: () => void;
}

interface SliderControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  decimals?: number;
  onChange: (v: number) => void;
}

const SliderControl: React.FC<SliderControlProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit,
  decimals = 0,
  onChange,
}) => (
  <div className="space-y-1.5">
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs text-slate-600 dark:text-slate-300">{label}</span>
      <span className="font-mono text-xs tabular-nums font-medium text-slate-900 dark:text-slate-100">
        {value.toFixed(decimals)}
        <span className="ml-1 text-[10px] font-normal text-slate-500 dark:text-slate-400">
          {unit}
        </span>
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full"
    />
  </div>
);

type SectionId = 'canopy' | 'radiation' | 'microclimate' | 'physiology' | 'habitat';

export const ParameterRack: React.FC<ParameterRackProps> = ({
  params,
  onChange,
  onSelectPreset,
  onSaveSnapshot,
  onReset,
}) => {
  const [openSections, setOpenSections] = useState<Record<SectionId, boolean>>({
    canopy: true,
    radiation: true,
    microclimate: true,
    physiology: false,
    habitat: false,
  });

  const toggle = (id: SectionId) =>
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));

  const patch = <K extends keyof SimulationParams>(key: K, value: SimulationParams[K]) => {
    onChange({ ...params, [key]: value });
  };

  const gravityPresets = [
    { label: '0g ISS', value: 0.0 },
    { label: '0.165g Moon', value: 0.165 },
    { label: '0.38g Mars', value: 0.38 },
    { label: '1.0g Earth', value: 1.0 },
  ];

  const activePreset = EXPERIMENT_PRESETS.find((p) => p.name === params.presetName);

  return (
    <aside className="flex h-full w-full lg:w-[336px] shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A]">
      {/* Experimental Preset Selector */}
      <div className="border-b border-slate-200 dark:border-slate-800 p-4">
        <label
          htmlFor="mission-preset"
          className="block text-xs font-medium text-slate-700 dark:text-slate-300"
        >
          Experimental Environment Preset
        </label>
        <select
          id="mission-preset"
          value={activePreset?.id ?? ''}
          onChange={(e) => {
            if (e.target.value) onSelectPreset(e.target.value);
          }}
          className="mt-1.5 w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B12] px-2.5 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
        >
          {EXPERIMENT_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.name} ({preset.missionTag})
            </option>
          ))}
        </select>
        {activePreset && (
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            {activePreset.description}
          </p>
        )}
      </div>

      {/* Scrollable Helios Plug-in Accordions */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
        {/* 1. CanopyGenerator Plug-in */}
        <div>
          <button
            type="button"
            onClick={() => toggle('canopy')}
            className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
          >
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                01. Canopy Architecture
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {CROP_SPECIES[params.species].name} · LAI {params.targetLai.toFixed(1)}
              </div>
            </div>
            {openSections.canopy ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {openSections.canopy && (
            <div className="space-y-3.5 px-4 pb-4 pt-1">
              <div>
                <label
                  htmlFor="crop-species"
                  className="block text-xs text-slate-600 dark:text-slate-300 mb-1"
                >
                  Crop Species
                </label>
                <select
                  id="crop-species"
                  value={params.species}
                  onChange={(e) => {
                    const spId = e.target.value as CropSpeciesId;
                    const sp = CROP_SPECIES[spId];
                    onChange({
                      ...params,
                      species: spId,
                      targetLai: sp.typicalLai,
                    });
                  }}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B12] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
                >
                  {Object.values(CROP_SPECIES).map((sp) => (
                    <option key={sp.id} value={sp.id}>
                      {sp.name}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] italic text-slate-500 dark:text-slate-400">
                  {CROP_SPECIES[params.species].scientificName}
                </p>
              </div>

              <SliderControl
                label="Growth Stage (DAE)"
                value={params.growthDay}
                min={7}
                max={60}
                step={1}
                unit="days"
                onChange={(v) => patch('growthDay', v)}
              />
              <SliderControl
                label="Target Leaf Area Index"
                value={params.targetLai}
                min={0.6}
                max={5.5}
                step={0.1}
                decimals={1}
                unit="m²/m²"
                onChange={(v) => patch('targetLai', v)}
              />
              <SliderControl
                label="Planting Density"
                value={params.plantDensity}
                min={8}
                max={120}
                step={2}
                unit="pl/m²"
                onChange={(v) => patch('plantDensity', v)}
              />
            </div>
          )}
        </div>

        {/* 2. RadiationModel Plug-in */}
        <div>
          <button
            type="button"
            onClick={() => toggle('radiation')}
            className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
          >
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                02. Radiation & Spectrum
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {params.ppfd} µmol · {params.photoperiodHours} h/d
              </div>
            </div>
            {openSections.radiation ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {openSections.radiation && (
            <div className="space-y-3.5 px-4 pb-4 pt-1">
              <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#080B12] p-0.5 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => patch('lightMode', 'led_array')}
                  className={`rounded py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    params.lightMode === 'led_array'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  LED Array
                </button>
                <button
                  type="button"
                  onClick={() => patch('lightMode', 'lunar_solar_collector')}
                  className={`rounded py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    params.lightMode === 'lunar_solar_collector'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Solar Collector
                </button>
              </div>

              <SliderControl
                label="Peak Incident PPFD"
                value={params.ppfd}
                min={100}
                max={1500}
                step={10}
                unit="µmol·m⁻²·s⁻¹"
                onChange={(v) => patch('ppfd', v)}
              />
              <SliderControl
                label="Photoperiod"
                value={params.photoperiodHours}
                min={8}
                max={24}
                step={1}
                unit="h/day"
                onChange={(v) => patch('photoperiodHours', v)}
              />
              <SliderControl
                label="Red 660 nm Fraction"
                value={params.redBlueRatio}
                min={40}
                max={90}
                step={1}
                unit="%"
                onChange={(v) => patch('redBlueRatio', v)}
              />
              <SliderControl
                label="Far-Red 730 nm Supplement"
                value={params.farRedFraction}
                min={0}
                max={20}
                step={1}
                unit="%"
                onChange={(v) => patch('farRedFraction', v)}
              />
              <SliderControl
                label="Luminaire Height"
                value={params.lampHeightCm}
                min={32}
                max={86}
                step={2}
                unit="cm"
                onChange={(v) => patch('lampHeightCm', v)}
              />
            </div>
          )}
        </div>

        {/* 3. EnergyBalance & LunarLeaf-CFD Microclimate */}
        <div>
          <button
            type="button"
            onClick={() => toggle('microclimate')}
            className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
          >
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                03. Gravity & Microclimate
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {params.gravityG.toFixed(3)} g · {params.airflowMs.toFixed(2)} m/s ·{' '}
                {params.airTempC.toFixed(1)} °C
              </div>
            </div>
            {openSections.microclimate ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {openSections.microclimate && (
            <div className="space-y-3.5 px-4 pb-4 pt-1">
              <div>
                <span className="block text-xs text-slate-600 dark:text-slate-300 mb-1.5">
                  Gravity Vector (Buoyancy Coupling)
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {gravityPresets.map((g) => {
                    const active = Math.abs(params.gravityG - g.value) < 0.01;
                    return (
                      <button
                        key={g.label}
                        type="button"
                        onClick={() => patch('gravityG', g.value)}
                        className={`rounded border px-2 py-1.5 font-mono text-[11px] transition-colors whitespace-nowrap ${
                          active
                            ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 font-medium'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-400 dark:hover:border-slate-600'
                        }`}
                      >
                        {g.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <SliderControl
                label="Forced Airflow Velocity"
                value={params.airflowMs}
                min={0.05}
                max={1.5}
                step={0.01}
                decimals={2}
                unit="m/s"
                onChange={(v) => patch('airflowMs', v)}
              />
              <SliderControl
                label="Chamber Air Temp"
                value={params.airTempC}
                min={15}
                max={32}
                step={0.5}
                decimals={1}
                unit="°C"
                onChange={(v) => patch('airTempC', v)}
              />
              <SliderControl
                label="Relative Humidity"
                value={params.relativeHumidity}
                min={35}
                max={90}
                step={1}
                unit="%"
                onChange={(v) => patch('relativeHumidity', v)}
              />
              <SliderControl
                label="Cabin Total Pressure"
                value={params.cabinPressureKpa}
                min={50}
                max={101.3}
                step={0.5}
                decimals={1}
                unit="kPa"
                onChange={(v) => patch('cabinPressureKpa', v)}
              />
            </div>
          )}
        </div>

        {/* 4. Photosynthesis, CO2 & AstroRegolith Substrate */}
        <div>
          <button
            type="button"
            onClick={() => toggle('physiology')}
            className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
          >
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                04. Gas Exchange & Regolith
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {params.co2Ppm} ppm CO₂ · {SUBSTRATES[params.substrate].shortLabel}
              </div>
            </div>
            {openSections.physiology ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {openSections.physiology && (
            <div className="space-y-3.5 px-4 pb-4 pt-1">
              <SliderControl
                label="Ambient CO₂ Concentration"
                value={params.co2Ppm}
                min={400}
                max={2500}
                step={25}
                unit="ppm"
                onChange={(v) => patch('co2Ppm', v)}
              />

              <div>
                <label
                  htmlFor="substrate-select"
                  className="block text-xs text-slate-600 dark:text-slate-300 mb-1"
                >
                  Rooting Substrate (AstroRegolith)
                </label>
                <select
                  id="substrate-select"
                  value={params.substrate}
                  onChange={(e) => patch('substrate', e.target.value as SubstrateId)}
                  className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B12] px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-cyan-500 focus:outline-none"
                >
                  {Object.values(SUBSTRATES).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                  {SUBSTRATES[params.substrate].sourceNote}
                </p>
              </div>

              <SliderControl
                label="Root-Zone Water Availability"
                value={params.waterAvailability * 100}
                min={40}
                max={100}
                step={1}
                unit="%"
                onChange={(v) => patch('waterAvailability', v / 100)}
              />

              <label className="flex items-center justify-between pt-1 text-xs text-slate-600 dark:text-slate-300">
                <span>Couple OpenSimRoot Water Uptake</span>
                <input
                  type="checkbox"
                  checked={params.coupleRootUptake !== false}
                  onChange={(e) => patch('coupleRootUptake', e.target.checked)}
                  className="h-4 w-4 accent-cyan-600"
                />
              </label>
            </div>
          )}
        </div>

        {/* 5. CoSE Habitat BLSS Sizing */}
        <div>
          <button
            type="button"
            onClick={() => toggle('habitat')}
            className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors"
          >
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                05. Habitat BLSS Scale
              </div>
              <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {params.growAreaM2} m² · {params.crewSize} crew
              </div>
            </div>
            {openSections.habitat ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-400" />
            )}
          </button>

          {openSections.habitat && (
            <div className="space-y-3.5 px-4 pb-4 pt-1">
              <SliderControl
                label="Total Cultivation Area"
                value={params.growAreaM2}
                min={2}
                max={200}
                step={2}
                unit="m²"
                onChange={(v) => patch('growAreaM2', v)}
              />
              <SliderControl
                label="Habitat Crew Size"
                value={params.crewSize}
                min={1}
                max={12}
                step={1}
                unit="crew"
                onChange={(v) => patch('crewSize', v)}
              />
              <SliderControl
                label="LED Photon Efficacy"
                value={params.ledEfficacyUmolJ}
                min={1.8}
                max={3.6}
                step={0.1}
                decimals={1}
                unit="µmol/J"
                onChange={(v) => patch('ledEfficacyUmolJ', v)}
              />
            </div>
          )}
        </div>
      </div>

      {/* Bottom Rack Utility Actions */}
      <div className="flex items-center gap-2 border-t border-slate-200 dark:border-slate-800 p-3">
        <button
          type="button"
          onClick={onSaveSnapshot}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-cyan-500/60 hover:text-cyan-700 dark:hover:text-cyan-300 transition-colors whitespace-nowrap"
        >
          <BookmarkPlus className="h-3.5 w-3.5" />
          <span>Save Run</span>
        </button>
        <button
          type="button"
          onClick={onReset}
          className="flex items-center justify-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
          title="Reset parameters to defaults"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset</span>
        </button>
      </div>
    </aside>
  );
};
