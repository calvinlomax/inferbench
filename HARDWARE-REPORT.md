# Hardware implementation report

The app loads `hardware-catalog.mjs` through a repeatable classic-script
conversion for direct `file://` use. Its seed entries and source links are
preserved. Additional sourced rows live in `hardware-catalog-extra.js`.

The catalog currently contains **126 configurations** across **13 manufacturers**:
90 systems, 4 platforms, 2 racks, and 30 components. The browser validator found **0
missing/duplicate IDs, invalid numeric values, or missing source links**.
It does not establish that every source supports every individual number.
We checked representative Apple configuration dependencies and added rows from
published Apple, AMD, NVIDIA, Intel, Raspberry Pi, HP, Dell, Framework, ASUS,
Beelink, Lenovo, Minisforum, and Qualcomm documentation. Existing seed source claims still require
an entry-by-entry source audit.

The selection modal supports the requested hierarchy, search and filters,
source links, quantities, node IDs, custom items, links, manual entry, automatic
browser persistence, explicit save/load, and JSON import/export. The calculator
keeps per-device memories separate, separates dense and sparse rates, and
marks uncertain runtime and cluster support accordingly. The current model
summary reports one-device fit counts, largest fitted build, supported listed
quantizations, maximum estimated full-GPU context, utilization, and an ideal
bandwidth-only decode ceiling where a bandwidth figure exists.

**Data gaps:** 7 entries have no memory capacity, 40 have no published bandwidth
in the catalog, and all 126 have unknown price. Many requested historical
variants and vendors are absent. The catalog does not yet offer a complete
factory-option matrix for every workstation or server. Socket and known power
mismatches are checked; PCIe lane allocation, firmware, driver, runtime,
interconnect protocol compatibility, distributed memory sharding, communication
overhead, and native prompt/decode throughput need verified configuration and
runtime data. The UI reports these as unknown instead of fabricating a result.

Validation: `python3 scripts/validate-hardware-catalog.py` regenerated the
browser catalog and passed 18 hardware calculation cases plus Chrome modal,
search, add, duplicate, save, load, connection, and export checks. Chrome loaded
`index.html` directly with no page errors and no developer flags.
