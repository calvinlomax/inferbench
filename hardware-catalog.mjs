// Hardware catalog, 2026-12-09.
// Nominal vendor GB and GB/s, not free memory.
// Null means unknown. Rows expand only documented memory options.

const apple = [
  // Family, year, chip, CPU cores, GPU cores,
  // memory GB options, bandwidth GB/s, source

  // Mac Studio — M1 generation
  ['Mac Studio',2022,'M1 Max',10,24,[32,64],400,'111900'],
  ['Mac Studio',2022,'M1 Max',10,32,[32,64],400,'111900'],
  ['Mac Studio',2022,'M1 Ultra',20,48,[64,128],800,'111900'],
  ['Mac Studio',2022,'M1 Ultra',20,64,[64,128],800,'111900'],

  // Mac Studio — M2 generation
  ['Mac Studio',2023,'M2 Max',12,30,[32,64],400,'111835'],
  ['Mac Studio',2023,'M2 Max',12,38,[32,64,96],400,'111835'],
  ['Mac Studio',2023,'M2 Ultra',24,60,[64,128,192],800,'111835'],
  ['Mac Studio',2023,'M2 Ultra',24,76,[64,128,192],800,'111835'],

  // Mac Studio — M3 Ultra and M4 Max
  ['Mac Studio',2025,'M4 Max',14,32,[36],410,'122211'],
  ['Mac Studio',2025,'M4 Max',16,40,[48,64,128],546,'122211'],
  ['Mac Studio',2025,'M3 Ultra',28,60,[96,256],819,'122211'],
  ['Mac Studio',2025,'M3 Ultra',32,80,[96,256],819,'122211'],

  // Mac Studio — M5 generation
  ['Mac Studio',2026,'M5 Max',18,32,[36],460,'128107'],
  ['Mac Studio',2026,'M5 Max',18,40,[48,64,128],614,'128107'],
  ['Mac Studio',2026,'M5 Ultra',30,64,[96],1200,'128107'],
  ['Mac Studio',2026,'M5 Ultra',36,80,[96,256,512],1200,'128107'],

  // Mac Mini
  ['Mac mini',2020,'M1',8,8,[8,16],null,'111894'],
  ['Mac mini',2024,'M4',10,10,[16,24,32],120,'121555'],
  ['Mac mini',2024,'M4 Pro',12,16,[24,48,64],273,'121555'],
  ['Mac mini',2024,'M4 Pro',14,20,[24,48,64],273,'121555'],
];

// Catalog normalization

const slug = s => s
  .toLowerCase()
  .replace(/[^a-z0-9]+/g,'-')
  .replace(/-$/,'');

const make = r => ({
  hostMemoryGB: null,
  unifiedMemoryGB: null,
  gpuMemoryGB: null,
  gpuCount: null,
  gpuBandwidthGBs: null,
  hostBandwidthGBs: null,
  unifiedBandwidthGBs: null,
  compute: [],
  links: [],
  ...r,
  id: slug(r.name),
  sourceStatus: 'manufacturer-published'
});

// Apple Silicon systems

export const systems = apple.flatMap(
  ([family,year,chip,cpuCores,gpuCores,mem,bw,source]) =>
    mem.map(m => make({
      name: `Apple ${family} ${year} ${chip} ${cpuCores}C CPU ${gpuCores}C GPU ${m}GB`,
      vendor: 'Apple',
      family,
      year,
      chip,
      cpuCores,
      gpuCores,
      gpuCount: 1,
      unifiedMemoryGB: m,
      unifiedBandwidthGBs: bw,
      architecture: 'arm64',
      kind: 'system',
      sources: [
        `https://support.apple.com/en-us/${source}`
      ]
    }))
);

// NVIDIA DGX Spark and GB10 systems

const spark =
  'https://www.nvidia.com/en-us/products/workstations/dgx-spark/';

for (const m of [64,128]) {
  systems.push(make({
    name: m === 64
      ? 'NVIDIA GB10 OEM partner system 64GB'
      : 'NVIDIA DGX Spark 128GB',
    vendor: 'NVIDIA',
    family: 'DGX Spark / GB10',
    chip: 'GB10',
    architecture: 'arm64',
    kind: 'system',
    cpuCores: 20,
    gpuCount: 1,
    unifiedMemoryGB: m,
    unifiedBandwidthGBs: 273,
    compute: [
      {
        precision: 'FP4',
        sparsity: 'sparse',
        tflops: 1000
      }
    ],
    links: [
      {type: 'ConnectX-7', gbps: 200},
      {type: 'Ethernet', gbps: 10}
    ],
    sources: [spark],
    notes: '64GB is OEM-only; FP4 figure is sparse peak.'
  }));
}

// NVIDIA DGX Station

systems.push(make({
  name: 'NVIDIA DGX Station GB300 (documented Windows configuration)',
  vendor: 'NVIDIA',
  family: 'DGX Station',
  chip: 'GB300',
  kind: 'system',
  architecture: 'arm64',
  gpuCount: 1,
  hostMemoryGB: 496,
  gpuMemoryGB: 252,
  hostBandwidthGBs: 396,
  gpuBandwidthGBs: 7100,
  links: [
    {
      type: 'NVLink-C2C',
      aggregateBidirectionalGBs: 900
    }
  ],
  sources: [
    'https://docs.nvidia.com/dgx/dgx-station-windows-guide/latest/overview.html'
  ],
  notes: 'Coherent but physically distinct CPU and GPU memory; do not treat as one uniform bandwidth pool.'
}));

// NVIDIA Blackwell rack-scale systems
// Name, GPU memory GB, host memory GB,
// dense FP4 TFLOPS, sparse FP4 TFLOPS, source

const blackwellRacks = [
  [
    'GB200 NVL72',
    13400,
    17000,
    720000,
    1440000,
    'https://www.nvidia.com/en-us/data-center/gb200-nvl72/'
  ],
  [
    'GB300 NVL72',
    20000,
    17000,
    1080000,
    1440000,
    'https://www.nvidia.com/en-us/data-center/gb300-nvl72/'
  ]
];

for (const [name,mem,host,fp4,fp4s,source] of blackwellRacks) {
  systems.push(make({
    name: `NVIDIA ${name}`,
    vendor: 'NVIDIA',
    family: 'NVL72',
    kind: 'rack',
    architecture: 'arm64',
    gpuCount: 72,
    cpuCores: 2592,
    gpuMemoryGB: mem,
    hostMemoryGB: host,
    gpuBandwidthGBs: 576000,
    bandwidthScope: 'aggregate',
    memoryScope: 'aggregate-rounded',
    links: [
      {
        type: 'NVLink',
        aggregateBidirectionalGBs: 130000
      }
    ],
    compute: [
      {
        precision: 'FP4',
        sparsity: 'dense',
        tflops: fp4
      },
      {
        precision: 'FP4',
        sparsity: 'sparse',
        tflops: fp4s
      },
      {
        precision: 'FP16/BF16',
        sparsity: 'dense',
        tflops: 180000
      }
    ],
    sources: [source]
  }));
}

// NVIDIA GeForce GPUs
// Model, VRAM GB, bandwidth GB/s, memory type, CUDA cores

const geforce = [
  ['RTX 5090',32,1792,'GDDR7',21760],
  ['RTX 5080',16,960,'GDDR7',10752],
  ['RTX 5070 Ti',16,896,'GDDR7',8960],
  ['RTX 5070',12,672,'GDDR7',6144],
  ['RTX 5060 Ti',16,448,'GDDR7',4608],
  ['RTX 5060 Ti',8,448,'GDDR7',4608],
  ['RTX 5060',8,448,'GDDR7',3840],
  ['RTX 5050',8,320,'GDDR6',2560]
];

export const components = geforce.map(
  ([model,m,bw,memoryType,cudaCores]) => make({
    name: `NVIDIA GeForce ${model} ${m}GB`,
    vendor: 'NVIDIA',
    family: 'GeForce RTX 50',
    chip: model,
    kind: 'gpu',
    gpuCount: 1,
    gpuMemoryGB: m,
    gpuBandwidthGBs: bw,
    memoryType,
    cudaCores,
    sources: [
      'https://www.nvidia.com/en-us/geforce/graphics-cards/50-series/',
      'https://www.nvidia.com/en-us/geforce/graphics-cards/compare/'
    ]
  })
);

// AMD Instinct accelerators
// Model, VRAM GB, bandwidth GB/s, memory type

const instinct = [
  ['MI300X',192,5300,'HBM3'],
  ['MI325X',256,6000,'HBM3E'],
  ['MI350X',288,8000,'HBM3E'],
  ['MI355X',288,8000,'HBM3E']
];

for (const [model,m,bw,type] of instinct) {
  components.push(make({
    name: `AMD Instinct ${model}`,
    vendor: 'AMD',
    family: 'Instinct',
    chip: model,
    kind: 'gpu',
    gpuCount: 1,
    gpuMemoryGB: m,
    gpuBandwidthGBs: bw,
    memoryType: type,
    sources: [
      'https://rocm.docs.amd.com/projects/ai-ecosystem/en/latest/optimization/workload-optimization.html'
    ]
  }));
}

// AMD Radeon GPUs
// Model, VRAM GB, bandwidth GB/s

const radeon = [
  ['RX 7900 XTX',24,960],
  ['RX 9060',8,288],
  ['RX 9050',8,288],
  ['RX 9050',4,144]
];

for (const [model,m,bw] of radeon) {
  components.push(make({
    name: `AMD Radeon ${model} ${m}GB`,
    vendor: 'AMD',
    family: 'Radeon',
    chip: model,
    kind: 'gpu',
    gpuCount: 1,
    gpuMemoryGB: m,
    gpuBandwidthGBs: bw,
    memoryType: 'GDDR6',
    sources: [
      'https://www.amd.com/en/products/specifications/graphics.html'
    ]
  }));
}

// NVIDIA data center accelerators and HGX platforms
// Model, VRAM GB per GPU, bandwidth GB/s per GPU

const nvidiaDatacenter = [
  ['H200 SXM',141,4800],
  ['B200 SXM',180,8000],
  ['B300 SXM',288,8000]
];

for (const [model,m,bw] of nvidiaDatacenter) {
  const source =
    'https://docs.nvidia.com/reference-architectures/hgx-ai-factory/components';

  // Individual accelerator

  components.push(make({
    name: `NVIDIA ${model}`,
    vendor: 'NVIDIA',
    family: 'Data center GPU',
    kind: 'gpu',
    gpuCount: 1,
    gpuMemoryGB: m,
    gpuBandwidthGBs: bw,
    memoryType: 'HBM3E',
    sources: [source]
  }));

  // Eight-GPU HGX platform

  systems.push(make({
    name: `NVIDIA HGX ${model.split(' ')[0]} 8 GPU platform`,
    vendor: 'NVIDIA',
    family: 'HGX',
    kind: 'platform',
    gpuCount: 8,
    gpuMemoryGB: m * 8,
    gpuBandwidthGBs: bw * 8,
    memoryScope: 'aggregate',
    bandwidthScope: 'aggregate',
    sources: [source],
    notes: 'GPU baseboard platform, not complete host; host specifications required.'
  }));
}

// AMD Instinct MI300X eight-GPU platform

systems.push(make({
  name: 'AMD Instinct MI300X 8 GPU platform',
  vendor: 'AMD',
  family: 'Instinct',
  kind: 'platform',
  gpuCount: 8,
  gpuMemoryGB: 1536,
  gpuBandwidthGBs: 42400,
  memoryScope: 'aggregate',
  bandwidthScope: 'aggregate',
  compute: [
    {
      precision: 'FP16/BF16',
      sparsity: 'dense',
      tflops: 10500
    },
    {
      precision: 'FP8',
      sparsity: 'dense',
      tflops: 20900
    }
  ],
  sources: [
    'https://www.amd.com/en/products/accelerators/instinct/mi300/platform.html'
  ]
}));

// Combined hardware catalog

export const hardwareCatalog = [
  ...systems,
  ...components
];

// Catalog metadata

export const catalogMetadata = {
  version: '2026-12-09',
  coverage: 'partial verified seed',
  units: 'vendor nominal GB, GB/s, TFLOPS; network Gbps',
  unknown: null
};

export default hardwareCatalog;
