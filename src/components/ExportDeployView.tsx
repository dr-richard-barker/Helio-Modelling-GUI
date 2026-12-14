import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink } from 'lucide-react';
import {
  downloadTextFile,
  generateCoSEHabitatPayload,
  generateHeliosXML,
  generateLeafCsv,
  generatePyHeliosScript,
  GITHUB_PAGES_WORKFLOW,
} from '../engine/exporters';
import type { SimulationResult } from '../engine/types';

interface ExportDeployViewProps {
  result: SimulationResult;
}

type ExportTab = 'pyhelios' | 'xml' | 'csv' | 'cose_json' | 'gh_pages';

export const ExportDeployView: React.FC<ExportDeployViewProps> = ({ result }) => {
  const [activeTab, setActiveTab] = useState<ExportTab>('pyhelios');
  const [copied, setCopied] = useState(false);

  const artifacts = useMemo(() => {
    return {
      pyhelios: {
        title: 'PyHelios Core Engine Script',
        filename: 'helios_lunar_simulation.py',
        mime: 'text/x-python',
        description:
          'Runnable Python script for UC Davis PyHelios (pip install pyhelios3d) mirroring every active GUI parameter across CanopyGenerator, RadiationModel, EnergyBalance, StomatalConductance, and Photosynthesis.',
        content: generatePyHeliosScript(result),
      },
      xml: {
        title: 'Helios XML Context Scene',
        filename: 'helios_lunar_scene.xml',
        mime: 'application/xml',
        description:
          'Helios XML scene specification compatible with Context::loadXML(), containing global lunar microclimate parameters and 3D leaf primitive records.',
        content: generateHeliosXML(result),
      },
      csv: {
        title: 'Leaf-Level 3D Biophysical Dataset (CSV)',
        filename: 'helios_leaf_primitives.csv',
        mime: 'text/csv',
        description: `Complete table of all ${result.leaves.length} solved 3D leaf primitives (coordinates, absorbed PPFD, leaf temperature, boundary-layer gb, stomatal gs, An, transpiration, VPD, WUE).`,
        content: generateLeafCsv(result),
      },
      cose_json: {
        title: 'CoSE Habitat BLSS Bridge Payload (JSON)',
        filename: 'cose_helios_habitat_bridge.json',
        mime: 'application/json',
        description:
          'Standardized exchange payload linking Helios canopy gas exchange & thermal loads directly into Dr. Richard Barker’s CoSE lunar habitat simulators.',
        content: generateCoSEHabitatPayload(result),
      },
      gh_pages: {
        title: 'GitHub Pages Static Deployment Workflow',
        filename: 'deploy.yml',
        mime: 'text/yaml',
        description:
          'Drop this file into .github/workflows/deploy.yml. Vite is pre-configured with base: "./" so your static build runs cleanly on https://dr-richard-barker.github.io/<repo-name>/.',
        content: GITHUB_PAGES_WORKFLOW,
      },
    };
  }, [result]);

  const current = artifacts[activeTab];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(current.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard denied in sandbox
    }
  };

  const tabs: Array<{ id: ExportTab; label: string }> = [
    { id: 'pyhelios', label: 'PyHelios Script' },
    { id: 'xml', label: 'Helios XML' },
    { id: 'csv', label: 'Leaf CSV Data' },
    { id: 'cose_json', label: 'Habitat JSON' },
    { id: 'gh_pages', label: 'GitHub Pages' },
  ];

  return (
    <div className="h-full overflow-y-auto p-6 space-y-6 bg-slate-50 dark:bg-[#080B12]">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Helios Core Engine Export & GitHub Pages Deployment
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Export runnable PyHelios scripts, XML scenes, CSV datasets, and static GitHub Pages workflows
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <a
            href="https://plantsimulationlab.github.io/Helios/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-cyan-700 dark:text-cyan-400 hover:underline whitespace-nowrap"
          >
            <span>Helios Docs</span>
            <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href="https://www.frontiersin.org/journals/plant-science/articles/10.3389/fpls.2019.01185/full"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-cyan-700 dark:text-cyan-400 hover:underline whitespace-nowrap"
          >
            <span>Bailey (2019) Paper</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* Artifact Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 dark:bg-[#0F141F] p-1 border border-slate-300/80 dark:border-slate-800">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === t.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0F141F] px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-cyan-500/60 transition-colors whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-500" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy Code</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => downloadTextFile(current.filename, current.content, current.mime)}
            className="flex items-center gap-1.5 rounded-md bg-cyan-600 hover:bg-cyan-500 px-3.5 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download {current.filename}</span>
          </button>
        </div>
      </div>

      {/* Code / Data Preview Container */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] overflow-hidden">
        <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {current.title}
            </h3>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {current.filename}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {current.description}
          </p>
        </div>
        <pre className="max-h-[440px] overflow-auto bg-slate-950 p-4 font-mono text-[11.5px] leading-relaxed text-slate-200">
          <code>{current.content}</code>
        </pre>
      </section>

      {/* Static GitHub Pages Deployment Steps */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F141F] p-5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Deploying to GitHub Pages (Zero-Backend Static SPA)
        </h3>
        <div className="mt-3 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-600 dark:text-slate-300">
          <div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              01. Push to Repository
            </div>
            <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
              All biophysical models, Three.js 3D rendering, and exporters run 100% client-side with relative asset paths (<code className="font-mono text-slate-700 dark:text-slate-300">base: &apos;./&apos;</code>).
            </p>
          </div>
          <div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              02. Enable Pages Actions
            </div>
            <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
              Add the workflow above at <code className="font-mono text-slate-700 dark:text-slate-300">.github/workflows/deploy.yml</code> and select <em>GitHub Actions</em> under Repository Settings → Pages.
            </p>
          </div>
          <div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              03. Run Native C++ / PyHelios
            </div>
            <p className="mt-1 leading-relaxed text-slate-500 dark:text-slate-400">
              For GPU Vulkan/OptiX ray-traced canopies of 100,000+ triangles, export the PyHelios script above and execute locally with <code className="font-mono text-slate-700 dark:text-slate-300">pip install pyhelios3d</code>.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
