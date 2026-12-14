# Helios Lunar — 3D Plant Biophysics & Lunar Habitat Modeling

[![Deploy Helios Lunar to GitHub Pages](https://github.com/dr-richard-barker/Helio-Modelling-GUI/actions/workflows/deploy.yml/badge.svg)](https://github.com/dr-richard-barker/Helio-Modelling-GUI/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Interactive 3D plant biophysical modeling workbench inspired by the [Helios 3D Plant & Environmental Modeling Framework](https://plantsimulationlab.github.io/Helios/), tailored for lunar agriculture, spaceflight growth chambers, and closed-loop Bioregenerative Life Support System (BLSS) habitat simulations.

**Live Browser App (GitHub Pages):**  
https://dr-richard-barker.github.io/Helio-Modelling-GUI/

---

## Key Capabilities

- **3D Canopy & Leaf-Level Viewport (`HeliosViewport3D`)**: Real-time Three.js visualization of 3D leaf primitives colored by biophysical state (absorbed PPFD, leaf temperature, stomatal conductance, net assimilation, transpiration, WUE).
- **Biophysical Parameter Rack (`ParameterRack`)**: Interactive controls for lunar/microgravity boundary-layer physics, PPFD, photoperiod, $\text{CO}_2$ concentration, VPD, substrate, and crop presets.
- **Biophysics Plots (`BiophysicsPlotsView`)**: Quantitative canopy and leaf-level response diagnostics.
- **Habitat BLSS Coupling (`HabitatBLSSView`)**: Closed-loop crew $\text{O}_2$ production, $\text{CO}_2$ scrubbing, water recovery, edible biomass, caloric yield, power, and Equivalent System Mass (ESM) estimates integrated with the CoSE habitat ecosystem.
- **Reproducible Exports (`ExportDeployView`)**: One-click export for:
  - Runnable **PyHelios** Python scripts (`pyhelios3d`)
  - **Helios XML** context scenes
  - **Leaf-level CSV** primitive datasets
  - **CoSE BLSS** JSON exchange payloads

---

## Running Locally

This application runs 100% client-side in the browser (no backend server or API keys required).

```bash
# 1. Install dependencies
npm install

# 2. Start local development server
npm run dev

# 3. Type-check and build production static bundle (outputs to dist/)
npm run lint
npm run build

# 4. Preview production build locally
npm run preview
```

---

## GitHub Pages Deployment

The repository includes [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which automatically builds the Vite static bundle (`base: "./"`) and deploys `./dist` to GitHub Pages on every push to `main`.

To enable GitHub Pages on a fork or new repository:
1. Open **Settings → Pages** in your GitHub repository.
2. Under **Build and deployment → Source**, select **GitHub Actions**.

---

## Zenodo Deposition & Citation

This repository is prepared for archival on [Zenodo](https://zenodo.org/) via GitHub Releases, with [`CITATION.cff`](CITATION.cff), [`.zenodo.json`](.zenodo.json), and [`LICENSE`](LICENSE) included at the repository root.

To cite this software, use the **Cite this repository** button on GitHub or refer to [`CITATION.cff`](CITATION.cff).

---

## Architecture

```text
src/
├── App.tsx                       # Main workbench layout and view switching
├── main.tsx                      # React entry point
├── index.css                     # Tailwind CSS v4 styles
├── engine/
│   ├── types.ts                  # Simulation parameters & BLSS data types
│   ├── presets.ts                # Crop, chamber, and lunar habitat presets
│   ├── heliosCore.ts             # 3D canopy & leaf-level biophysical solver
│   └── exporters.ts              # PyHelios, XML, CSV, CoSE JSON & workflow generators
└── components/
    ├── HeliosViewport3D.tsx      # Three.js interactive 3D canopy renderer
    ├── ParameterRack.tsx         # Environmental & crop parameter controls
    ├── BiophysicsPlotsView.tsx   # Leaf & canopy biophysical charts
    ├── HabitatBLSSView.tsx       # Closed-loop BLSS habitat coupling view
    └── ExportDeployView.tsx      # Script, data, and deployment exporter
```
