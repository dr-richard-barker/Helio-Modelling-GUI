import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  RefreshCw,
  Search,
  Upload,
  CheckCircle2,
  AlertTriangle,
  XCircle,
} from 'lucide-react';
import { CURATED_BARKER_REPOS, CROP_SPECIES, SUBSTRATES } from '../engine/presets';
import { downloadTextFile, generateCoSEHabitatPayload } from '../engine/exporters';
import type { SimulationParams, SimulationResult } from '../engine/types';

interface HabitatBLSSViewProps {
  result: SimulationResult;
  onSelectPreset: (presetId: string) => void;
  onImportParams: (params: SimulationParams) => void;
}

interface GithubRepoItem {
  id: number;
  name: string;
  description: string | null;
  html_url: string;
  language: string | null;
  stargazers_count: number;
  updated_at: string;
  homepage: string | null;
  topics?: string[];
}

export const HabitatBLSSView: React.FC<HabitatBLSSViewProps> = ({
  result,
  onSelectPreset,
  onImportParams,
}) => {
  const { habitat, params, summary } = result;
  const [liveRepos, setLiveRepos] = useState<GithubRepoItem[]>([]);
  const [repoFilter, setRepoFilter] = useState('');
  const [repoLoading, setRepoLoading] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const fetchBarkerRepos = async () => {
    setRepoLoading(true);
    setRepoError(null);
    try {
      const resp = await fetch(
        'https://api.github.com/users/dr-richard-barker/repos?sort=updated&per_page=100',
        { headers: { Accept: 'application/vnd.github+json' } }
      );
      if (!resp.ok) {
        throw new Error(`GitHub API responded with status ${resp.status}`);
      }
      const data: GithubRepoItem[] = await resp.json();
      // Prioritize habitat, lunar, mars, space, plant, astrobotany, regolith, CFD, BLSS repos
      const keywords =
        /habitat|lunar|moon|mars|blss|plant|astro|regolith|leaf|cfd|cose|space|crop|farm|greenhouse|settler|veggie|bio/i;
      const relevant = data
        .filter((r) => keywords.test(`${r.name} ${r.description ?? ''} ${(r.topics ?? []).join(' ')}`))
        .slice(0, 24);
      setLiveRepos(relevant.length > 0 ? relevant : data.slice(0, 16));
    } catch {
      setRepoError(
        'Live GitHub catalog unavailable (API rate limit or offline). Showing verified CoSE habitat couplings below.'
      );
    } finally {
      setRepoLoading(false);
    }
  };

  useEffect(() => {
    fetchBarkerRepos();
  }, []);

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const candidate = parsed.params ?? parsed;
        if (candidate && typeof candidate.ppfd === 'number' && typeof candidate.species === 'string') {
          onImportParams({ ...params, ...candidate });
          setImportNotice(`Loaded habitat scenario "${candidate.presetName || file.name}".`);
        } else {
          setImportNotice('Unrecognized JSON schema. Export a CoSE Habitat Bridge JSON first.');
        }
      } catch {
        setImportNotice('Could not parse JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const filteredLiveRepos = liveRepos.filter((r) => {
    if (!repoFilter.trim()) return true;
    const q = repoFilter.toLowerCase();
    return (
      r.name.toLowerCase().includes(q) || (r.description ?? '').toLowerCase().includes(q)
    );
  });

  const blssBars = [
    {
      label: 'Crew O₂ Generation',
      produced: `${habitat.o2ProducedKgDay.toFixed(2)} kg/d`,
      demand: `${habitat.o2DemandKgDay.toFixed(2)} kg/d`,
      pct: habitat.o2CoveragePct,
    },
    {
      label: 'Crew CO₂ Scrubbing',
      produced: `${habitat.co2ScrubbedKgDay.toFixed(2)} kg/d`,
      demand: `${habitat.co2ExhaledKgDay.toFixed(2)} kg/d`,
      pct: habitat.co2CoveragePct,
    },
    {
      label: 'Potable H₂O Recovery',
      produced: `${habitat.waterRecoveredLDay.toFixed(1)} L/d`,
      demand: `${habitat.waterDemandLDay.toFixed(1)} L/d`,
      pct: habitat.waterCoveragePct,
    },
    {
      label: 'Crew Caloric Supply',
      produced: `${Math.round(habitat.caloriesKcalDay).toLocaleString()} kcal/d`,
      demand: `${(habitat.crewSize * 2800).toLocaleString()} kcal/d`,
      pct: habitat.calorieCoveragePct,
    },
  ];

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6 bg-slate-50 dark:bg-[#080B12]">
      {/* Header & Bridge Export/Import */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Lunar Habitat Bioregenerative Life Support (BLSS)
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Coupled Helios canopy mass-energy balance and direct bridge to Dr. Richard Barker&apos;s CoSE habitat models
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadTextFile(
                'cose-helios-habitat-bridge.json',
                generateCoSEHabitatPayload(result),
                'application/json'
              )
            }
            className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F141F] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-cyan-500/60 transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Habitat JSON</span>
          </button>

          <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F141F] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-cyan-500/60 transition-colors whitespace-nowrap">
            <Upload className="h-3.5 w-3.5" />
            <span>Import JSON</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleImportJson}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {importNotice && (
        <div className="rounded-md border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-800 dark:text-cyan-200">
          {importNotice}
        </div>
      )}

      {/* Top BLSS KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Edible Fresh Harvest</div>
          <div className="mt-1.5 flex items-baseline">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {habitat.edibleFreshBiomassKgDay.toFixed(2)}
            </span>
            <span className="ml-1.5 font-mono text-xs text-slate-400">kg/day</span>
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            Dry: {habitat.edibleDryBiomassGDay.toFixed(0)} g/d · {habitat.growAreaM2} m²
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Electrical Power</div>
          <div className="mt-1.5 flex items-baseline">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {habitat.totalPowerKw.toFixed(2)}
            </span>
            <span className="ml-1.5 font-mono text-xs text-slate-400">kW</span>
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            LED {habitat.lightingPowerKw.toFixed(1)} kW · HVAC {habitat.hvacThermalKw.toFixed(1)} kWth
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Equivalent System Mass</div>
          <div className="mt-1.5 flex items-baseline">
            <span className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {Math.round(habitat.equivalentSystemMassKg).toLocaleString()}
            </span>
            <span className="ml-1.5 font-mono text-xs text-slate-400">kg ESM</span>
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {Math.round(habitat.equivalentSystemMassKg / Math.max(1, habitat.crewSize))} kg / crew
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Boundary-Layer Convection
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            {habitat.boundaryLayerStatus === 'nominal' && (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                  Nominal
                </span>
              </>
            )}
            {habitat.boundaryLayerStatus === 'elevated' && (
              <>
                <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                <span className="text-sm font-semibold text-amber-600 dark:text-amber-400">
                  Elevated ΔT
                </span>
              </>
            )}
            {habitat.boundaryLayerStatus === 'stagnant' && (
              <>
                <XCircle className="h-4 w-4 text-rose-500 shrink-0" />
                <span className="text-sm font-semibold text-rose-600 dark:text-rose-400">
                  Stagnant
                </span>
              </>
            )}
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            gb = {summary.meanBoundaryLayerGb.toFixed(2)} mol·m⁻²·s⁻¹ · ΔT{' '}
            {summary.meanDeltaTempC >= 0 ? '+' : ''}
            {summary.meanDeltaTempC.toFixed(1)} °C
          </div>
        </div>
      </div>

      {/* Closed-Loop Life Support Mass Balance + Schematic */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Crew Life-Support Closure ({habitat.crewSize} Astronauts · {habitat.growAreaM2} m² Bay)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {habitat.boundaryLayerMessage}
          </p>

          <div className="mt-5 space-y-4">
            {blssBars.map((item) => (
              <div key={item.label} className="space-y-1.5">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {item.label}
                  </span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                    {item.produced} / {item.demand}{' '}
                    <strong className="text-cyan-700 dark:text-cyan-400 ml-1">
                      ({item.pct.toFixed(0)}%)
                    </strong>
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-200 ${
                      item.pct >= 95
                        ? 'bg-emerald-500'
                        : item.pct >= 45
                        ? 'bg-cyan-500'
                        : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.min(100, item.pct)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Clean Closed-Loop BLSS Flow Diagram */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Closed-Loop Carbon, Water & Thermal Exchange
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {CROP_SPECIES[params.species].name} on {SUBSTRATES[params.substrate].shortLabel} at{' '}
              {params.cabinPressureKpa.toFixed(1)} kPa
            </p>
          </div>

          <svg viewBox="0 0 500 205" className="w-full h-auto mt-4">
            {/* Crew Module Node */}
            <rect
              x="16"
              y="44"
              width="136"
              height="104"
              rx="6"
              className="fill-slate-100 dark:fill-[#080B12] stroke-slate-300 dark:stroke-slate-700"
              strokeWidth="1.2"
            />
            <text
              x="84"
              y="72"
              textAnchor="middle"
              className="fill-slate-900 dark:fill-slate-100 text-[12px] font-semibold"
            >
              Habitat Crew
            </text>
            <text
              x="84"
              y="92"
              textAnchor="middle"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
            >
              {habitat.crewSize} Astronauts
            </text>
            <text
              x="84"
              y="112"
              textAnchor="middle"
              className="fill-slate-600 dark:fill-slate-300 text-[10px] font-mono"
            >
              O₂ need: {habitat.o2DemandKgDay.toFixed(2)} kg/d
            </text>
            <text
              x="84"
              y="130"
              textAnchor="middle"
              className="fill-slate-600 dark:fill-slate-300 text-[10px] font-mono"
            >
              CO₂ out: {habitat.co2ExhaledKgDay.toFixed(2)} kg/d
            </text>

            {/* Helios Plant Bay Node */}
            <rect
              x="338"
              y="44"
              width="146"
              height="104"
              rx="6"
              className="fill-slate-100 dark:fill-[#080B12] stroke-cyan-600/70 dark:stroke-cyan-500/70"
              strokeWidth="1.4"
            />
            <text
              x="411"
              y="72"
              textAnchor="middle"
              className="fill-slate-900 dark:fill-slate-100 text-[12px] font-semibold"
            >
              Helios Plant Bay
            </text>
            <text
              x="411"
              y="92"
              textAnchor="middle"
              className="fill-cyan-700 dark:fill-cyan-400 text-[10px] font-mono"
            >
              {habitat.growAreaM2} m² · {params.gravityG.toFixed(3)} g
            </text>
            <text
              x="411"
              y="112"
              textAnchor="middle"
              className="fill-slate-600 dark:fill-slate-300 text-[10px] font-mono"
            >
              Power: {habitat.totalPowerKw.toFixed(2)} kW
            </text>
            <text
              x="411"
              y="130"
              textAnchor="middle"
              className="fill-slate-600 dark:fill-slate-300 text-[10px] font-mono"
            >
              Heat rej: {habitat.hvacThermalKw.toFixed(1)} kWth
            </text>

            {/* Top Flow: CO2 Crew -> Plant Bay */}
            <line
              x1="152"
              y1="66"
              x2="332"
              y2="66"
              className="stroke-amber-500"
              strokeWidth="2"
            />
            <polygon points="338,66 328,61 328,71" className="fill-amber-500" />
            <text
              x="245"
              y="56"
              textAnchor="middle"
              className="fill-amber-600 dark:fill-amber-400 text-[10px] font-mono"
            >
              CO₂ Scrubbed: {habitat.co2ScrubbedKgDay.toFixed(2)} kg/d →
            </text>

            {/* Middle Flow: O2 Plant Bay -> Crew */}
            <line
              x1="338"
              y1="98"
              x2="158"
              y2="98"
              className="stroke-cyan-500"
              strokeWidth="2"
            />
            <polygon points="152,98 162,93 162,103" className="fill-cyan-500" />
            <text
              x="245"
              y="90"
              textAnchor="middle"
              className="fill-cyan-700 dark:fill-cyan-400 text-[10px] font-mono"
            >
              ← O₂ Generated: {habitat.o2ProducedKgDay.toFixed(2)} kg/d
            </text>

            {/* Bottom Flow: H2O + Food Plant Bay -> Crew */}
            <line
              x1="338"
              y1="132"
              x2="158"
              y2="132"
              className="stroke-emerald-500"
              strokeWidth="2"
            />
            <polygon points="152,132 162,127 162,137" className="fill-emerald-500" />
            <text
              x="245"
              y="150"
              textAnchor="middle"
              className="fill-emerald-600 dark:fill-emerald-400 text-[10px] font-mono"
            >
              ← H₂O {habitat.waterRecoveredLDay.toFixed(1)} L/d · Food{' '}
              {habitat.edibleFreshBiomassKgDay.toFixed(2)} kg/d
            </text>

            {/* Footer reference note */}
            <text
              x="250"
              y="190"
              textAnchor="middle"
              className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
            >
              NASA BVAD baseline metabolic demand · 94% dehumidifier condensate recovery
            </text>
          </svg>
        </section>
      </div>

      {/* Dr. Richard Barker GitHub Habitat Ecosystem Bridge */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Linked Habitat Models — github.com/dr-richard-barker
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Direct coupling between Helios biophysical plug-ins and your CoSE lunar habitat, CFD, and regolith repositories
            </p>
          </div>
          <a
            href="https://github.com/dr-richard-barker?tab=repositories"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:underline whitespace-nowrap"
          >
            <span>Open GitHub Profile</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>

        {/* Core Curated Couplings (always available, 1-click preset loading) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {CURATED_BARKER_REPOS.map((repo) => (
            <div
              key={repo.name}
              className="flex flex-col justify-between rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0A0E17] p-4"
            >
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <a
                    href={repo.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-cyan-600 dark:hover:text-cyan-400 inline-flex items-center gap-1"
                  >
                    <span>{repo.name}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </a>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {repo.category}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {repo.description}
                </p>
                <p className="mt-2 text-[11px] text-slate-700 dark:text-slate-300">
                  <span className="font-semibold">Helios Bridge:</span> {repo.couplingRole}
                </p>
              </div>

              {repo.presetId && (
                <div className="mt-3 pt-2.5 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => onSelectPreset(repo.presetId!)}
                    className="text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:underline"
                  >
                    Load Coupled Preset into 3D Model →
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Live GitHub Repository Explorer */}
        <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Live Repository Directory (dr-richard-barker)
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={repoFilter}
                  onChange={(e) => setRepoFilter(e.target.value)}
                  placeholder="Filter repositories..."
                  className="w-48 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#080B12] pl-8 pr-2.5 py-1 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={fetchBarkerRepos}
                disabled={repoLoading}
                className="flex items-center gap-1 rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
              >
                <RefreshCw className={`h-3 w-3 ${repoLoading ? 'animate-spin' : ''}`} />
                <span>Sync</span>
              </button>
            </div>
          </div>

          {repoError && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{repoError}</p>
          )}

          {!repoError && filteredLiveRepos.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredLiveRepos.slice(0, 12).map((r) => (
                <a
                  key={r.id}
                  href={r.html_url}
                  target="_blank"
                  rel="noreferrer"
                  className="group rounded-md border border-slate-200 dark:border-slate-800 px-3 py-2.5 hover:border-cyan-500/60 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-slate-900 dark:text-slate-100 group-hover:text-cyan-600 dark:group-hover:text-cyan-400">
                      {r.name}
                    </span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 text-slate-400 group-hover:text-cyan-400" />
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                    {r.description || 'Open-source space biology / CoSE repository'}
                  </p>
                  <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] text-slate-400">
                    {r.language && <span>{r.language}</span>}
                    {r.language && <span>·</span>}
                    <span>Updated {r.updated_at.slice(0, 10)}</span>
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
