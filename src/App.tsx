import React, { useEffect, useMemo, useState } from 'react';
import { Moon, SlidersHorizontal, Sun } from 'lucide-react';
import { DEFAULT_PARAMS, EXPERIMENT_PRESETS } from './engine/presets';
import { runHeliosSimulation } from './engine/heliosCore';
import type {
  OverlayMode,
  SavedRun,
  SimulationParams,
  WorkspaceTab,
} from './engine/types';
import { ParameterRack } from './components/ParameterRack';
import { HeliosViewport3D } from './components/HeliosViewport3D';
import { BiophysicsPlotsView } from './components/BiophysicsPlotsView';
import { HabitatBLSSView } from './components/HabitatBLSSView';
import { ExportDeployView } from './components/ExportDeployView';
import { LunarLeafCFDView } from './components/LunarLeafCFDView';

const STORAGE_PARAMS_KEY = 'helios_lunar_params_v1';
const STORAGE_RUNS_KEY = 'helios_lunar_saved_runs_v1';

function loadInitialParams(): SimulationParams {
  try {
    const raw = localStorage.getItem(STORAGE_PARAMS_KEY);
    if (raw) {
      return { ...DEFAULT_PARAMS, ...JSON.parse(raw) };
    }
  } catch {
    // fallback to defaults
  }
  return { ...DEFAULT_PARAMS };
}

function loadSavedRuns(): SavedRun[] {
  try {
    const raw = localStorage.getItem(STORAGE_RUNS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  // Seed two realistic benchmark comparisons on first launch
  const lunarBase = runHeliosSimulation(EXPERIMENT_PRESETS[0].params);
  const regolithTrial = runHeliosSimulation(EXPERIMENT_PRESETS[4].params);
  return [
    {
      id: 'seed-lunar-bay',
      label: lunarBase.params.presetName,
      timestamp: lunarBase.timestamp,
      params: lunarBase.params,
      summary: lunarBase.summary,
      habitat: lunarBase.habitat,
    },
    {
      id: 'seed-regolith',
      label: regolithTrial.params.presetName,
      timestamp: regolithTrial.timestamp,
      params: regolithTrial.params,
      summary: regolithTrial.summary,
      habitat: regolithTrial.habitat,
    },
  ];
}

export default function App() {
  const [params, setParams] = useState<SimulationParams>(loadInitialParams);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('viewport');
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('photosynthesis');
  const [savedRuns, setSavedRuns] = useState<SavedRun[]>(loadSavedRuns);
  const [isDark, setIsDark] = useState(true);
  const [mobileRackOpen, setMobileRackOpen] = useState(false);
  const [runPulseNonce, setRunPulseNonce] = useState(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Sync Tailwind v4 dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [isDark]);

  // Persist active parameters & saved runs locally (GitHub Pages zero-backend persistence)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PARAMS_KEY, JSON.stringify(params));
    } catch {
      // storage full or restricted
    }
  }, [params]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_RUNS_KEY, JSON.stringify(savedRuns));
    } catch {
      // ignore
    }
  }, [savedRuns]);

  const showNotice = (msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 2400);
  };

  // Run Helios biophysical solver whenever parameters change or Run Model is triggered
  const result = useMemo(() => {
    void runPulseNonce;
    return runHeliosSimulation(params);
  }, [params, runPulseNonce]);

  const handleSelectPreset = (presetId: string) => {
    const found = EXPERIMENT_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setParams({ ...found.params });
    showNotice(`Loaded preset: ${found.name}`);
  };

  const handleSaveSnapshot = () => {
    const newRun: SavedRun = {
      id: `run-${Date.now()}`,
      label: `${params.presetName} (${params.gravityG.toFixed(2)}g, ${params.ppfd} µmol)`,
      timestamp: result.timestamp,
      params: { ...params },
      summary: result.summary,
      habitat: result.habitat,
    };
    setSavedRuns((prev) => [newRun, ...prev].slice(0, 12));
    showNotice('Saved run snapshot to comparison table.');
  };

  const handleRunModel = () => {
    setRunPulseNonce((n) => n + 1);
    showNotice(
      `Solved ${result.summary.leafCount} leaf primitives · An ${result.summary.canopyNetAssimilation.toFixed(1)} µmol·m⁻²·s⁻¹`
    );
  };

  const navItems: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'viewport', label: '3D Canopy' },
    { id: 'plots', label: 'Biophysics Plots' },
    { id: 'cfd', label: 'LunarLeaf CFD' },
    { id: 'habitat', label: 'Habitat BLSS' },
    { id: 'export', label: 'Export & Deploy' },
  ];

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-50 dark:bg-[#080B12] text-slate-900 dark:text-slate-100">
      {/* Strict 3-Zone Top Bar Contract: Brand | 4 Nav Links | 1 Primary CTA */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A] px-5">
        {/* Zone 1: Single-line Brand Wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('viewport');
          }}
          className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
        >
          Helios Lunar
        </a>

        {/* Zone 2: Clean Typography Navigation Links */}
        <nav
          aria-label="Primary workspace views"
          className="flex items-center gap-6 overflow-x-auto text-sm font-medium"
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative py-4 text-xs sm:text-sm transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-cyan-700 dark:text-cyan-400 font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-cyan-600 dark:bg-cyan-400" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={handleRunModel}
            className="rounded-md bg-cyan-600 hover:bg-cyan-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
          >
            Run Model
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="relative flex flex-1 min-h-0 overflow-hidden">
        {/* Mobile Parameter Drawer Toggle */}
        <div className="lg:hidden fixed bottom-4 left-4 z-30">
          <button
            type="button"
            onClick={() => setMobileRackOpen((v) => !v)}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F141F] px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 shadow-sm"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{mobileRackOpen ? 'Close Controls' : 'Parameters'}</span>
          </button>
        </div>

        {/* Left Parameter & Experiment Rack */}
        <div
          className={`${
            mobileRackOpen
              ? 'fixed inset-y-14 left-0 z-30 w-[336px] max-w-[90vw] shadow-xl'
              : 'hidden'
          } lg:static lg:block lg:h-full`}
        >
          <ParameterRack
            params={params}
            onChange={setParams}
            onSelectPreset={(pid) => {
              handleSelectPreset(pid);
              setMobileRackOpen(false);
            }}
            onSaveSnapshot={handleSaveSnapshot}
            onReset={() => {
              setParams({ ...DEFAULT_PARAMS });
              showNotice('Parameters reset to Lunar South Pole BLSS baseline.');
            }}
          />
        </div>

        {/* Main Center Stage */}
        <main className="flex flex-1 min-w-0 flex-col overflow-hidden">
          {/* Compact Workspace Sub-bar (Theme Switch + Active Scenario Metadata) */}
          <div className="flex h-10 shrink-0 items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-[#0B0F18] px-4 text-xs">
            <div className="flex items-center gap-2 min-w-0 truncate text-slate-600 dark:text-slate-400">
              <span className="font-medium text-slate-900 dark:text-slate-200 truncate">
                {params.presetName}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums whitespace-nowrap">
                {params.ppfd} µmol
              </span>
              <span aria-hidden="true" className="hidden sm:inline">
                ·
              </span>
              <span className="font-mono tabular-nums whitespace-nowrap hidden sm:inline">
                {params.co2Ppm} ppm CO₂
              </span>
              <span aria-hidden="true" className="hidden md:inline">
                ·
              </span>
              <span className="font-mono tabular-nums whitespace-nowrap hidden md:inline">
                {params.cabinPressureKpa.toFixed(1)} kPa
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {toastMessage && (
                <span className="hidden xl:inline text-[11px] font-medium text-cyan-700 dark:text-cyan-400">
                  {toastMessage}
                </span>
              )}
              <button
                type="button"
                onClick={() => setIsDark((d) => !d)}
                className="flex items-center gap-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F141F] px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-cyan-500/60 transition-colors whitespace-nowrap"
                aria-label="Toggle light and dark theme"
              >
                {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                <span>{isDark ? 'Lab Light' : 'Space Dark'}</span>
              </button>
            </div>
          </div>

          {/* Active Workspace Content */}
          {activeTab === 'viewport' && (
            <div className="flex flex-1 min-h-0 flex-col">
              {/* Primary Hero: Interactive 3D Helios Biophysical Canopy */}
              <div className="flex-1 min-h-0">
                <HeliosViewport3D
                  result={result}
                  overlayMode={overlayMode}
                  onOverlayModeChange={setOverlayMode}
                  diurnalHour={params.diurnalHour}
                  onDiurnalHourChange={(h) => setParams({ ...params, diurnalHour: h })}
                  isDark={isDark}
                />
              </div>

              {/* Calibrated Quantitative Output Strip Below 3D Stage */}
              <div className="grid shrink-0 grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 divide-x divide-y sm:divide-y-0 divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D111A]">
                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Canopy Net An
                  </div>
                  <div className="mt-0.5 flex items-baseline">
                    <span className="font-mono text-lg font-semibold tabular-nums text-cyan-700 dark:text-cyan-400">
                      {result.summary.canopyNetAssimilation.toFixed(1)}
                    </span>
                    <span className="ml-1 font-mono text-[10px] text-slate-400">
                      µmol·m⁻²·s⁻¹
                    </span>
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Mean Leaf Temp
                  </div>
                  <div className="mt-0.5 flex items-baseline">
                    <span className="font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {result.summary.meanLeafTempC.toFixed(1)}
                    </span>
                    <span className="ml-1 font-mono text-[10px] text-slate-400">
                      °C ({result.summary.meanDeltaTempC >= 0 ? '+' : ''}
                      {result.summary.meanDeltaTempC.toFixed(1)}°)
                    </span>
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Boundary Layer gb
                  </div>
                  <div className="mt-0.5 flex items-baseline">
                    <span className="font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {result.summary.meanBoundaryLayerGb.toFixed(2)}
                    </span>
                    <span className="ml-1 font-mono text-[10px] text-slate-400">
                      mol·m⁻²·s⁻¹
                    </span>
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Daily Dry Biomass
                  </div>
                  <div className="mt-0.5 flex items-baseline">
                    <span className="font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {result.summary.dailyDryBiomassGM2.toFixed(1)}
                    </span>
                    <span className="ml-1 font-mono text-[10px] text-slate-400">
                      g·m⁻²·d⁻¹
                    </span>
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Crew O₂ Closure
                  </div>
                  <div className="mt-0.5 flex items-baseline">
                    <span className="font-mono text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                      {result.habitat.o2CoveragePct.toFixed(0)}%
                    </span>
                    <span className="ml-1 font-mono text-[10px] text-slate-400">
                      ({result.habitat.o2ProducedKgDay.toFixed(2)} kg/d)
                    </span>
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Bay Power Load
                  </div>
                  <div className="mt-0.5 flex items-baseline">
                    <span className="font-mono text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {result.habitat.totalPowerKw.toFixed(2)}
                    </span>
                    <span className="ml-1 font-mono text-[10px] text-slate-400">
                      kW ({params.growAreaM2} m²)
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'plots' && (
            <div className="flex-1 min-h-0">
              <BiophysicsPlotsView
                result={result}
                savedRuns={savedRuns}
                onSaveSnapshot={handleSaveSnapshot}
                onDeleteRun={(id) => setSavedRuns((prev) => prev.filter((r) => r.id !== id))}
                onLoadRun={(run) => {
                  setParams({ ...run.params });
                  setActiveTab('viewport');
                  showNotice(`Restored run: ${run.label}`);
                }}
              />
            </div>
          )}

          {activeTab === 'cfd' && (
            <div className="flex-1 min-h-0">
              <LunarLeafCFDView result={result} />
            </div>
          )}

          {activeTab === 'habitat' && (
            <div className="flex-1 min-h-0">
              <HabitatBLSSView
                result={result}
                onSelectPreset={(pid) => {
                  handleSelectPreset(pid);
                  setActiveTab('viewport');
                }}
                onImportParams={(imported) => {
                  setParams(imported);
                  showNotice('Imported habitat parameters into Helios model.');
                }}
              />
            </div>
          )}

          {activeTab === 'export' && (
            <div className="flex-1 min-h-0">
              <ExportDeployView result={result} />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
