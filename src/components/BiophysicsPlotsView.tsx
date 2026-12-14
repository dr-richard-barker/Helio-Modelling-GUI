import React, { useState } from 'react';
import { Trash2, BookmarkPlus } from 'lucide-react';
import { CROP_SPECIES } from '../engine/presets';
import type { SavedRun, SimulationResult } from '../engine/types';

interface BiophysicsPlotsViewProps {
  result: SimulationResult;
  savedRuns: SavedRun[];
  onSaveSnapshot: () => void;
  onDeleteRun: (id: string) => void;
  onLoadRun: (run: SavedRun) => void;
}

export const BiophysicsPlotsView: React.FC<BiophysicsPlotsViewProps> = ({
  result,
  savedRuns,
  onSaveSnapshot,
  onDeleteRun,
  onLoadRun,
}) => {
  const [hoveredHour, setHoveredHour] = useState<number | null>(null);
  const { diurnal, verticalProfile, gravitySweep, params } = result;

  // Chart 1 Geometry (Diurnal 24h Fluxes)
  const c1W = 680;
  const c1H = 240;
  const padL = 48;
  const padR = 48;
  const padT = 20;
  const padB = 34;
  const plotW = c1W - padL - padR;
  const plotH = c1H - padT - padB;

  const maxAn = Math.max(25, ...diurnal.map((d) => d.meanAn)) * 1.12;
  const minAn = Math.min(-4, ...diurnal.map((d) => d.meanAn));
  const maxPPFD = Math.max(300, params.ppfd * 1.1);
  const minTemp = Math.min(...diurnal.map((d) => Math.min(d.meanTleaf, d.airTempC))) - 2;
  const maxTemp = Math.max(...diurnal.map((d) => Math.max(d.meanTleaf, d.airTempC))) + 2;

  const xHour = (h: number) => padL + (h / 23) * plotW;
  const yAn = (v: number) => padT + plotH - ((v - minAn) / Math.max(1, maxAn - minAn)) * plotH;
  const yTemp = (t: number) =>
    padT + plotH - ((t - minTemp) / Math.max(1, maxTemp - minTemp)) * plotH;
  const yPpfd = (p: number) => padT + plotH - (p / maxPPFD) * plotH;

  const ppfdAreaPath =
    `M ${xHour(0)} ${padT + plotH} ` +
    diurnal.map((d) => `L ${xHour(d.hour)} ${yPpfd(d.incidentPPFD)}`).join(' ') +
    ` L ${xHour(23)} ${padT + plotH} Z`;

  const anLinePath = diurnal
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xHour(d.hour)} ${yAn(d.meanAn)}`)
    .join(' ');

  const tLeafLinePath = diurnal
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xHour(d.hour)} ${yTemp(d.meanTleaf)}`)
    .join(' ');

  const tAirLinePath = diurnal
    .map((d, i) => `${i === 0 ? 'M' : 'L'} ${xHour(d.hour)} ${yTemp(d.airTempC)}`)
    .join(' ');

  const activeDiurnal =
    diurnal[hoveredHour !== null ? hoveredHour : Math.floor(params.diurnalHour)] ?? diurnal[12];

  // Chart 3 Geometry (Gravity x Airflow Sweep — LunarLeaf-CFD Bridge)
  const gW = 540;
  const gH = 220;
  const gPadL = 46;
  const gPadR = 20;
  const gPadT = 18;
  const gPadB = 34;
  const gPlotW = gW - gPadL - gPadR;
  const gPlotH = gH - gPadT - gPadB;

  const maxDt = Math.max(
    4,
    ...gravitySweep.map((p) => Math.max(p.deltaT_0g, p.deltaT_lunar, p.deltaT_earth))
  ) * 1.12;
  const minDt = Math.min(-1, ...gravitySweep.map((p) => p.deltaT_earth)) - 0.5;
  const maxU = 1.2;
  const xU = (u: number) => gPadL + (Math.min(maxU, u) / maxU) * gPlotW;
  const yDt = (dt: number) =>
    gPadT + gPlotH - ((dt - minDt) / Math.max(1, maxDt - minDt)) * gPlotH;

  const buildGravityPath = (key: 'deltaT_0g' | 'deltaT_lunar' | 'deltaT_mars' | 'deltaT_earth') =>
    gravitySweep
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xU(pt.airflowMs)} ${yDt(pt[key])}`)
      .join(' ');

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6 bg-slate-50 dark:bg-[#080B12]">
      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Environmental & Biophysical Diagnostics
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Diurnal gas exchange, vertical PAR attenuation, and gravity-coupled boundary-layer convection
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          <span>DLI {result.summary.dliMolM2Day.toFixed(1)} mol·m⁻²·d⁻¹</span>
          <span>·</span>
          <span>Intercepted PAR {result.summary.lightInterceptedPct.toFixed(1)}%</span>
        </div>
      </div>

      {/* Chart 1: 24-Hour Diurnal Fluxes (Interactive Crosshair) */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              24-Hour Diurnal Canopy Assimilation & Thermal Response
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Hover across hours to probe coupled Helios FvCB photosynthesis and EnergyBalance leaf temperature
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono tabular-nums">
            <span className="text-cyan-600 dark:text-cyan-400">
              ― An: {activeDiurnal.meanAn.toFixed(1)} µmol·m⁻²·s⁻¹
            </span>
            <span className="text-amber-600 dark:text-amber-400">
              ― Tleaf: {activeDiurnal.meanTleaf.toFixed(1)} °C
            </span>
            <span className="text-slate-500 dark:text-slate-400">
              ┄ Tair: {activeDiurnal.airTempC.toFixed(1)} °C
            </span>
            <span className="text-slate-600 dark:text-slate-300">
              Hour {String(activeDiurnal.hour).padStart(2, '0')}:00
            </span>
          </div>
        </div>

        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${c1W} ${c1H}`}
            className="w-full h-auto min-w-[520px]"
            onMouseLeave={() => setHoveredHour(null)}
          >
            {/* Horizontal grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = padT + frac * plotH;
              const anVal = maxAn - frac * (maxAn - minAn);
              const tVal = maxTemp - frac * (maxTemp - minTemp);
              return (
                <g key={frac}>
                  <line
                    x1={padL}
                    x2={c1W - padR}
                    y1={y}
                    y2={y}
                    className="stroke-slate-200 dark:stroke-slate-800"
                    strokeWidth={1}
                  />
                  <text
                    x={padL - 8}
                    y={y + 3}
                    textAnchor="end"
                    className="fill-cyan-700 dark:fill-cyan-400 text-[10px] font-mono"
                  >
                    {anVal.toFixed(0)}
                  </text>
                  <text
                    x={c1W - padR + 8}
                    y={y + 3}
                    textAnchor="start"
                    className="fill-amber-600 dark:fill-amber-400 text-[10px] font-mono"
                  >
                    {tVal.toFixed(1)}°
                  </text>
                </g>
              );
            })}

            {/* Incident PPFD shaded backdrop */}
            <path d={ppfdAreaPath} className="fill-cyan-500/10" />

            {/* Air Temp dashed reference */}
            <path
              d={tAirLinePath}
              fill="none"
              className="stroke-slate-400 dark:stroke-slate-600"
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />

            {/* Leaf Temp solid amber curve */}
            <path
              d={tLeafLinePath}
              fill="none"
              className="stroke-amber-500"
              strokeWidth={2}
            />

            {/* Canopy Net Photosynthesis solid cyan curve */}
            <path
              d={anLinePath}
              fill="none"
              className="stroke-cyan-500"
              strokeWidth={2.25}
            />

            {/* Active / Hovered vertical crosshair */}
            <line
              x1={xHour(activeDiurnal.hour)}
              x2={xHour(activeDiurnal.hour)}
              y1={padT}
              y2={padT + plotH}
              className="stroke-slate-400 dark:stroke-slate-500"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <circle
              cx={xHour(activeDiurnal.hour)}
              cy={yAn(activeDiurnal.meanAn)}
              r={4}
              className="fill-cyan-500 stroke-white dark:stroke-[#0F141F]"
              strokeWidth={1.5}
            />
            <circle
              cx={xHour(activeDiurnal.hour)}
              cy={yTemp(activeDiurnal.meanTleaf)}
              r={3.5}
              className="fill-amber-500 stroke-white dark:stroke-[#0F141F]"
              strokeWidth={1.5}
            />

            {/* X-axis hour ticks */}
            {[0, 4, 8, 12, 16, 20, 23].map((h) => (
              <text
                key={h}
                x={xHour(h)}
                y={c1H - 10}
                textAnchor="middle"
                className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
              >
                {String(h).padStart(2, '0')}:00
              </text>
            ))}

            {/* Invisible interactive hover bands per hour */}
            {diurnal.map((d) => (
              <rect
                key={d.hour}
                x={xHour(d.hour) - plotW / 46}
                y={padT}
                width={plotW / 23}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoveredHour(d.hour)}
              />
            ))}
          </svg>
        </div>
      </section>

      {/* Two-Column Secondary Scientific Plots */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Chart 2: Vertical Canopy Height Profile */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Vertical Canopy Attenuation Profile
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            3D leaf-layer absorbed PPFD and photosynthesis from substrate (bottom) to crown (top)
          </p>

          <div className="mt-5 space-y-3">
            {[...verticalProfile].reverse().map((bin, idx) => {
              const ppfdPct = Math.min(100, (bin.meanPPFD / Math.max(100, params.ppfd)) * 100);
              const anPct = Math.min(100, Math.max(0, (bin.meanAn / 30) * 100));
              return (
                <div key={idx} className="grid grid-cols-[56px_1fr_118px] items-center gap-3 text-xs">
                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {bin.heightCm} cm
                  </span>
                  <div className="space-y-1">
                    <div className="h-2 w-full rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-amber-500/85 transition-all duration-200"
                        style={{ width: `${ppfdPct}%` }}
                      />
                    </div>
                    <div className="h-2 w-full rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-cyan-500 transition-all duration-200"
                        style={{ width: `${anPct}%` }}
                      />
                    </div>
                  </div>
                  <div className="text-right font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300">
                    <span>{bin.meanPPFD.toFixed(0)}</span>
                    <span className="text-slate-400 mx-1">/</span>
                    <span className="text-cyan-600 dark:text-cyan-400">{bin.meanAn.toFixed(1)}</span>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-slate-200 dark:border-slate-800 pt-3 text-[11px] text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-3 rounded-xs bg-amber-500/85" />
                Absorbed PPFD (µmol)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2 w-3 rounded-xs bg-cyan-500" />
                Leaf An (µmol)
              </span>
            </div>
            <span className="font-mono">PPFD / An</span>
          </div>
        </section>

        {/* Chart 3: LunarLeaf-CFD Gravity x Airflow Convection Sweep */}
        <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-5">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Gravity × Airflow Boundary-Layer Sweep
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Leaf thermal excess (Tleaf − Tair, °C) showing buoyancy loss in 0g and 0.165g
              </p>
            </div>
          </div>

          <div className="mt-3 w-full">
            <svg viewBox={`0 0 ${gW} ${gH}`} className="w-full h-auto">
              {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const y = gPadT + frac * gPlotH;
                const val = maxDt - frac * (maxDt - minDt);
                return (
                  <g key={frac}>
                    <line
                      x1={gPadL}
                      x2={gW - gPadR}
                      y1={y}
                      y2={y}
                      className="stroke-slate-200 dark:stroke-slate-800"
                      strokeWidth={1}
                    />
                    <text
                      x={gPadL - 6}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                    >
                      {val >= 0 ? `+${val.toFixed(1)}` : val.toFixed(1)}°
                    </text>
                  </g>
                );
              })}

              {/* Zero delta-T baseline */}
              <line
                x1={gPadL}
                x2={gW - gPadR}
                y1={yDt(0)}
                y2={yDt(0)}
                className="stroke-slate-400 dark:stroke-slate-600"
                strokeDasharray="3 3"
              />

              {/* Current chamber airflow marker */}
              <line
                x1={xU(params.airflowMs)}
                x2={xU(params.airflowMs)}
                y1={gPadT}
                y2={gPadT + gPlotH}
                className="stroke-cyan-500/70"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />

              {/* 0g ISS curve */}
              <path
                d={buildGravityPath('deltaT_0g')}
                fill="none"
                className="stroke-rose-500"
                strokeWidth={2}
              />
              {/* 0.165g Lunar curve */}
              <path
                d={buildGravityPath('deltaT_lunar')}
                fill="none"
                className="stroke-amber-500"
                strokeWidth={2}
              />
              {/* 0.38g Mars curve */}
              <path
                d={buildGravityPath('deltaT_mars')}
                fill="none"
                className="stroke-cyan-500"
                strokeWidth={1.75}
                strokeDasharray="5 3"
              />
              {/* 1g Earth curve */}
              <path
                d={buildGravityPath('deltaT_earth')}
                fill="none"
                className="stroke-emerald-500"
                strokeWidth={2}
              />

              {[0.1, 0.3, 0.6, 0.9, 1.2].map((u) => (
                <text
                  key={u}
                  x={xU(u)}
                  y={gH - 10}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                >
                  {u.toFixed(1)} m/s
                </text>
              ))}
            </svg>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 pt-3 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-rose-500">― 0.0g ISS</span>
              <span className="text-amber-500">― 0.165g Moon</span>
              <span className="text-cyan-500">┄ 0.38g Mars</span>
              <span className="text-emerald-500">― 1.0g Earth</span>
            </div>
            <span className="text-cyan-700 dark:text-cyan-400">
              Current u = {params.airflowMs.toFixed(2)} m/s
            </span>
          </div>
        </section>
      </div>

      {/* Saved Experimental Runs Comparison Table */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Saved Experimental Runs Comparison
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pin model runs to compare crop species, regolith substrates, and gravity ventilation regimes
            </p>
          </div>
          <button
            type="button"
            onClick={onSaveSnapshot}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-cyan-500/60 transition-colors whitespace-nowrap"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            <span>Pin Current Run</span>
          </button>
        </div>

        {savedRuns.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No pinned runs yet. Click &ldquo;Pin Current Run&rdquo; to benchmark scenarios side by side.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-4">Scenario</th>
                  <th className="py-2 px-3">Crop</th>
                  <th className="py-2 px-3 text-right">Gravity</th>
                  <th className="py-2 px-3 text-right">PPFD</th>
                  <th className="py-2 px-3 text-right">Tleaf</th>
                  <th className="py-2 px-3 text-right">Canopy An</th>
                  <th className="py-2 px-3 text-right">Biomass</th>
                  <th className="py-2 px-3 text-right">O₂ Cover</th>
                  <th className="py-2 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                {savedRuns.map((run) => (
                  <tr
                    key={run.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition-colors"
                  >
                    <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-slate-100">
                      {run.label}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                      {CROP_SPECIES[run.params.species].name}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {run.params.gravityG.toFixed(3)} g
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {run.params.ppfd}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {run.summary.meanLeafTempC.toFixed(1)} °C
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-cyan-700 dark:text-cyan-400 font-medium">
                      {run.summary.canopyNetAssimilation.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {run.summary.dailyDryBiomassGM2.toFixed(1)} g/m²
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                      {run.habitat.o2CoveragePct.toFixed(0)}%
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onLoadRun(run)}
                          className="text-cyan-700 dark:text-cyan-400 hover:underline font-medium"
                        >
                          Load
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRun(run.id)}
                          className="text-slate-400 hover:text-rose-500 transition-colors"
                          aria-label={`Remove ${run.label}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
