# InferBench

Browser benchmark for CPU and WebGPU transformer workloads.

## Open

Open `index.html` directly in your browser. Keep `index.html`, `index.js`,
`model-catalog.js`, `cpu-worker.js` and `style.css` together in the same folder. No installation,
build step, server or internet connection is required.

`index.html` loads `style.css`, then loads `model-catalog.js`, `cpu-worker.js` and `index.js` as
ordered, deferred classic scripts. The app creates CPU workers from the worker
function using a Blob URL and releases the URL after each benchmark run.
This allows CPU workers to run when the page is opened through `file://`.

WebGPU depends on browser and hardware support; the CPU benchmark is available
when WebGPU is unavailable.

## Publish with GitHub Pages

The site is a static root application. It has no build command, package install,
server, database, or runtime configuration. `hardware-catalog.js` is the browser
ready catalog generated from `hardware-catalog.mjs` and
`hardware-catalog-extra.js`; commit both the source and generated files.

From this directory, after creating an empty GitHub repository, run:

```sh
git init
git add .
git commit -m "Initial InferBench site"
git branch -M main
git remote add origin https://github.com/YOUR-USER/YOUR-REPO.git
git push -u origin main
```

Replace `YOUR-USER/YOUR-REPO` with the repository you created. Before pushing,
run the static check:

```sh
python3 scripts/validate-pages.py
```

On GitHub, open the repository’s **Settings → Pages**. Under **Build and
deployment**, choose **Deploy from a branch**, select `main` and the `/ (root)`
folder, then press **Save**. GitHub will show the published URL in the Pages
panel. A project site is usually:
`https://YOUR-USER.github.io/YOUR-REPO/`; a repository named
`YOUR-USER.github.io` is published at the domain root.

After later changes, use:

```sh
python3 scripts/build-hardware-catalog.py
python3 scripts/validate-pages.py
git add .
git commit -m "Update InferBench"
git push
```

Keep the trailing slash when sharing a project-site URL. The app uses relative
asset paths, so it works under that subdirectory. `.nojekyll` is included so
GitHub Pages serves every generated browser asset as-is.

## Native memory estimates

### Selected hardware simulation

The model table lists memory fit before a run. A simulation adds separate estimates for every catalog build at the selected context and sequence count. Choose an exact build in **Chart model / build** to see its context sweep in diagnostics. Use **Chart data by context** for the numeric intervals. **Show live draws** draws fresh samples across all contexts over ten seconds. Median curves, prediction bands, and axis limits stay fixed during playback.

The simulation runs from local assets in a Blob Web Worker. Browsers that cannot start the worker run the same sampler in short asynchronous chunks. Each run draws a seed from the browser's cryptographic RNG. To replay, enter the displayed seed with the same hardware, workload, and simulation version.

The model follows [Vidur's profiling approach](https://arxiv.org/abs/2405.05465) by estimating operator performance from measured reference workloads and applying analytical bounds for unprofiled cases. Effective decode bandwidth and prompt compute are calibrated on M1–M3 observations from the [llama.cpp Metal Llama 7B profiling set](https://github.com/ggml-org/llama.cpp/discussions/4167), build `8e672ef`. Normal updates on logit bandwidth fractions and log prompt compute partially pool evidence across the Apple GPU family, generation, and exact SKU. Independent M4 rows from the same build are held out. Other hardware uses wider specification-based priors. The catalog provides nominal ceilings. Runtime load, free memory, thermal behavior, allocator efficiency, and format transfer are scenario assumptions with explicit priors. The validation set does not measure those variables or establish accuracy across vendors, model families, or native runtimes.

Each draw couples memory pressure and thermal load to throughput and allocation behavior. A roofline model estimates prompt and decode speed for successful placements. Fit checks include weights, FP16 KV, runtime overhead, and allocator efficiency. The split model keeps KV on the GPU and uses a separate host budget on discrete systems or one shared pool on unified systems. Choose CPU only in the builder to evaluate the host directly. The simulation labels conservative throughput and link assumptions where figures are missing. Memory fit remains undetermined when a capacity needed to reach a verdict is unknown.

Use **Selected hardware** for a quick catalog pick or **Build a configuration** for multiple nodes. The builder evaluates one named node and one accelerator or its CPU using the same target for theoretical fit and simulation. Apply commits the draft. Cancel restores the editor to the active build on the next open. Version 1 JSON exports include optional node and target fields, and older version 1 files can still be loaded.

The simulation uses 256–2,048 draws and checks for stable throughput quantiles and narrow Wilson intervals. Speed intervals show the central 90% of estimable successful draws. Fit intervals measure Monte Carlo sampling uncertainty under the scenario assumptions. Full GPU Fit requires a 95% Wilson lower bound of 90% for full placement. Partial GPU Fit requires a 90% lower bound for either placement and a 50% lower bound for partial placement. Insufficient Memory requires an upper bound of 10% for fit even if unresolved draws could fit. Intermediate cases are Undetermined.

Keep gpu-catalog.js, report-parsers.js and memory-estimator.js beside the other
app files. GPU model lookup is an intentionally limited offline catalog; unmatched
or ambiguous names require a report or manual input. No allocation probes are
used for native capacity. Imports support the exact NVIDIA CSV command shown in
the app. Free memory is a dated snapshot. Manual fields survive detection reruns.

Memory fit uses the selected build's rounded published weight size; it is not a
byte-exact artifact manifest. KV is FP16 per sequence, including catalog window,
fixed-state and full-attention width overrides. Overhead is explicit and editable.
Native allocations remain estimates. Benchmark throughput is separate.

Run verification with Python 3 and Google Chrome on macOS:
`python3 tests/browser-check.py index.html`. No Node.js or local server is used.
The temporary Chrome profile has no WebGPU developer feature flags enabled.

Catalog reference specifications: NVIDIA GeForce 30/40 series and laptop compare
pages, AMD graphics specifications, and Intel Arc specifications. Nominal marketed
VRAM capacities are treated as GiB planning values. Catalog coverage is intentionally
conservative rather than inferring memory from a GPU family.

## Interface

The main panel holds hardware inputs and a detector button. Advanced opens the
local report and native memory settings. Every catalog build has a details dialog
with catalog notes and the current fit calculation. The benchmark keeps executing
tensor workloads for at least 30 seconds; its activity chart supports pause,
reset, series toggles, time windows, and activity/memory axis units. Browser
throughput remains separate from native memory fit.

## Hardware catalog workflow

The supplied `hardware-catalog.mjs` is preserved. Add verified catalog rows to
`hardware-catalog-extra.js`, with a stable ID, a source URL, nominal GB units,
and `null` for unknown specifications. Keep processor-specific memory options as
separate rows; do not form a Cartesian product of CPU, GPU, and memory options.
Run `python3 scripts/validate-hardware-catalog.py` after edits. It regenerates
`hardware-catalog.js`, checks IDs and numeric fields, and exercises the catalog
and calculator in Chrome directly from `index.html` without a server.

**Select hardware** opens the catalog and custom builder. A single selected
system/device can prefill the memory inputs. For multiple devices, the summary
keeps node and device memory separate and evaluates full GPU fit on one device.
The builder saves automatically in browser storage. Save/Load uses a separate
snapshot; JSON import/export moves configurations between browsers. Browser
storage for `file://` may vary by browser, so export JSON for durable sharing.

Catalog GB values use vendor decimal units and are converted to GiB at the
calculator boundary. Theoretical bandwidth ceilings are upper bounds, not
measured native inference rates. The summary leaves prompt throughput,
distributed overhead, cost, and compatibility unknown when required facts are
missing. See `HARDWARE-REPORT.md` for current coverage and gaps.
