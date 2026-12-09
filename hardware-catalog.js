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

const systems = apple.flatMap(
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

const components = geforce.map(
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

const hardwareCatalog = [
  ...systems,
  ...components
];

// Catalog metadata

const catalogMetadata = {
  version: '2026-12-09',
  coverage: 'partial verified seed',
  units: 'vendor nominal GB, GB/s, TFLOPS; network Gbps',
  unknown: null
};



// Normalized extension entries are kept separately from the provided seed.
// Manufacturer documentation, accessed 2026-12-09. Unknown fields remain null.
const additionalHardware = [];
function addHardware(record) {
  additionalHardware.push({hostMemoryGB:null,unifiedMemoryGB:null,gpuMemoryGB:null,gpuCount:null,
    gpuBandwidthGBs:null,hostBandwidthGBs:null,unifiedBandwidthGBs:null,compute:[],links:[],
    sourceStatus:'manufacturer-published',...record});
}
for(const memory of [1,2,4,8,16]) addHardware({
  id:`raspberry-pi-5-${memory}gb`,name:`Raspberry Pi 5 ${memory}GB`,vendor:'Raspberry Pi',family:'Raspberry Pi 5',year:2023,
  kind:'system',architecture:'arm64',memoryArchitecture:'shared',hostMemoryGB:memory,gpuCount:1,
  chip:'Broadcom BCM2712 / VideoCore VII',sources:['https://www.raspberrypi.com/documentation/computers/sbcs.html']});
for(const memory of [16,24,32]) addHardware({
  id:`apple-imac-2024-m4-10gpu-${memory}gb`,name:`Apple iMac 2024 M4 10C GPU ${memory}GB`,vendor:'Apple',family:'iMac',year:2024,
  kind:'system',architecture:'arm64',memoryArchitecture:'shared',chip:'M4',gpuCores:10,gpuCount:1,
  unifiedMemoryGB:memory,sources:['https://support.apple.com/en-us/121557']});
addHardware({id:'amd-ryzen-ai-halo-max-395-128gb',name:'AMD Ryzen AI Halo Max+ 395 128GB',vendor:'AMD',family:'Ryzen AI Halo',year:2025,
  kind:'system',architecture:'x86-64',memoryArchitecture:'shared',chip:'Ryzen AI Max+ 395',gpuCount:1,unifiedMemoryGB:128,
  unifiedBandwidthGBs:256,powerW:120,notes:'Integrated Radeon 8060S; NPU TOPS are not GPU TFLOPS.',
  sources:['https://www.amd.com/en/products/processors/desktops/ryzen/ryzen-ai-halo/ryzen-ai-max-plus-395.html']});
for(const [memory,bw,source] of [[8,512,'227955'],[16,560,'229151']]) addHardware({
  id:`intel-arc-a770-${memory}gb`,name:`Intel Arc A770 ${memory}GB`,vendor:'Intel',family:'Arc A-Series',year:2022,
  kind:'gpu',memoryArchitecture:'dedicated',gpuCount:1,gpuMemoryGB:memory,gpuBandwidthGBs:bw,
  sources:[`https://www.intel.com/content/www/us/en/products/sku/${source}/specifications.html`]});
for(const [memory,bw] of [[16,624]]) addHardware({
  id:`amd-radeon-rx-${memory===24?'7900-xtx':'7800-xt'}-${memory}gb`,
  name:`AMD Radeon RX ${memory===24?'7900 XTX':'7800 XT'} ${memory}GB`,vendor:'AMD',family:'Radeon RX',
  year:memory===24?2022:2023,kind:'gpu',memoryArchitecture:'dedicated',gpuCount:1,gpuMemoryGB:memory,gpuBandwidthGBs:bw,
  sources:['https://www.amd.com/en/products/specifications/graphics.html']});

for(const gpuCores of [60,76])for(const memory of [64,128,192])addHardware({
  id:`apple-mac-pro-2023-m2-ultra-${gpuCores}gpu-${memory}gb`,
  name:`Apple Mac Pro 2023 M2 Ultra ${gpuCores}C GPU ${memory}GB`,vendor:'Apple',family:'Mac Pro',year:2023,
  chip:'M2 Ultra',kind:'system',architecture:'arm64',memoryArchitecture:'shared',gpuCount:1,gpuCores,
  unifiedMemoryGB:memory,unifiedBandwidthGBs:800,sources:['https://support.apple.com/en-us/111343']});
for(const memory of [16,24,32])addHardware({
  id:`apple-macbook-air-2025-m4-${memory}gb`,name:`Apple MacBook Air 2025 M4 ${memory}GB`,vendor:'Apple',family:'MacBook Air',year:2025,
  chip:'M4',kind:'system',architecture:'arm64',memoryArchitecture:'shared',gpuCount:1,unifiedMemoryGB:memory,
  sources:['https://support.apple.com/en-us/122209']});
for(const memory of [36,48,64,128])addHardware({
  id:`apple-macbook-pro-2024-m4-max-${memory}gb`,name:`Apple MacBook Pro 2024 M4 Max ${memory}GB`,vendor:'Apple',family:'MacBook Pro',year:2024,
  chip:'M4 Max',kind:'system',architecture:'arm64',memoryArchitecture:'shared',gpuCount:1,unifiedMemoryGB:memory,
  notes:'GPU core configuration varies by memory option; consult source before choosing a core count.',
  sources:['https://support.apple.com/en-us/121553']});
for(const memory of [16,32,64,128,256,512,1024])addHardware({
  id:`hp-z8-fury-g5-${memory}gb`,name:`HP Z8 Fury G5 ${memory}GB host RAM`,vendor:'HP',family:'Z8 Fury G5',year:2023,
  kind:'system',memoryArchitecture:'dedicated',hostMemoryGB:memory,
  notes:'GPU, CPU and power supply vary by order and remain unspecified.',
  sources:['https://support.hp.com/us-en/document/ish_7913291-7913335-16']});
for(const memory of [16,32,64,96,128])addHardware({
  id:`dell-precision-7960-${memory}gb`,name:`Dell Precision 7960 Tower ${memory}GB host RAM`,vendor:'Dell',family:'Precision 7960',
  year:2023,kind:'system',memoryArchitecture:'dedicated',hostMemoryGB:memory,
  notes:'GPU and processor options depend on the order; this row specifies host RAM only.',
  sources:['https://www.dell.com/en-us/shop/dell-desktop-computers/spd/precision7960tower']});
addHardware({id:'framework-desktop-ryzen-ai-max-395-128gb',name:'Framework Desktop Ryzen AI Max+ 395 128GB',vendor:'Framework',family:'Desktop',year:2025,
  kind:'system',chip:'Ryzen AI Max+ 395',architecture:'x86-64',memoryArchitecture:'shared',unifiedMemoryGB:128,gpuCount:1,
  sources:['https://frame.work/products/refurbished-framework-desktop-diy-edition-amd-ryzen-ai-max-300-series']});
addHardware({id:'nvidia-jetson-orin-nano-super-8gb',name:'NVIDIA Jetson Orin Nano Super Developer Kit 8GB',vendor:'NVIDIA',family:'Jetson',year:2024,
  kind:'system',architecture:'arm64',memoryArchitecture:'shared',unifiedMemoryGB:8,unifiedBandwidthGBs:102,gpuCount:1,
  notes:'67 TOPS is sparse INT8; not dense floating-point throughput.',sources:['https://developer.nvidia.com/blog/nvidia-jetson-orin-nano-developer-kit-gets-a-super-boost/']});
addHardware({id:'intel-gaudi-3-pcie-128gb',name:'Intel Gaudi 3 PCIe 128GB',vendor:'Intel',family:'Gaudi',year:2025,
  kind:'accelerator',memoryArchitecture:'dedicated',gpuCount:1,gpuMemoryGB:128,gpuBandwidthGBs:3700,
  sources:['https://cdrdv2-public.intel.com/817488/Gaudi%203%20PCIe%20Product%20Brief_RB_1_V6.pdf']});
addHardware({id:'beelink-ser9-pro-ai-9-hx370-32gb',name:'Beelink SER9 Pro Ryzen AI 9 HX 370 32GB',vendor:'Beelink',family:'SER9',year:2024,
  kind:'system',chip:'Ryzen AI 9 HX 370',architecture:'x86-64',memoryArchitecture:'shared',unifiedMemoryGB:32,gpuCount:1,
  sources:['https://www.bee-link.com/products/beelink-ser9-ai-9-hx-370']});
addHardware({id:'asus-nuc-14-pro-kit',name:'ASUS NUC 14 Pro Kit (RAM unconfigured)',vendor:'ASUS',family:'NUC 14 Pro',year:2024,
  kind:'system',memoryArchitecture:'shared',unifiedMemoryGB:null,gpuCount:1,
  notes:'Kit memory depends on installed SO-DIMMs; supports up to 96GB, but none is assumed.',
  sources:['https://www.asus.com/us/displays-desktops/nucs/nuc-mini-pcs/asus-nuc-14-pro/techspec/']});
addHardware({id:'lenovo-thinkstation-px-barebone',name:'Lenovo ThinkStation PX (memory unconfigured)',vendor:'Lenovo',family:'ThinkStation PX',year:2023,
  kind:'system',memoryArchitecture:'dedicated',hostMemoryGB:null,
  notes:'Host RAM and GPUs depend on the order; up to 2TB with qualifying dual-processor configuration.',
  sources:['https://psref.lenovo.com/syspool/Sys/PDF/ThinkStation/ThinkStation_PX/ThinkStation_PX_Spec.pdf']});
for(const [name,vendor,year,socket,source] of [
  ['Ryzen 9 9950X','AMD',2024,'AM5','https://www.amd.com/en/products/processors/desktops/ryzen/9000-series/amd-ryzen-9-9950x.html'],
  ['EPYC 9654','AMD',2022,'SP5','https://www.amd.com/en/products/processors/server/epyc/4th-generation-9004-and-8004-series/amd-epyc-9654.html'],
  ['Threadripper PRO 7995WX','AMD',2023,'sTR5','https://www.amd.com/en/partner/articles/unchained-creativity-threadripper-7000-series.html'],
  ['Core Ultra 9 285K','Intel',2024,'LGA1851','https://www.intel.com/content/www/us/en/products/sku/241060/intel-core-ultra-9-processor-285k-36m-cache-up-to-5-70-ghz/specifications.html'],
  ['Xeon w9-3495X','Intel',2023,'FCLGA4677','https://www.intel.com/content/www/us/en/products/sku/233483/intel-xeon-w93495x-processor-105m-cache-1-90-ghz/specifications.html']
])addHardware({id:`${vendor}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g,'-'),name:`${vendor} ${name}`,vendor,family:name.split(' ').slice(0,-1).join(' '),year,
  kind:'cpu',socket,memoryArchitecture:'unknown',notes:'Processor only; installed system RAM is unspecified.',sources:[source]});



addHardware({id:'nvidia-rtx-pro-6000-blackwell-workstation-96gb',name:'NVIDIA RTX PRO 6000 Blackwell Workstation Edition 96GB',vendor:'NVIDIA',family:'RTX Professional',year:2025,
  kind:'gpu',memoryArchitecture:'dedicated',gpuCount:1,gpuMemoryGB:96,gpuBandwidthGBs:1792,powerW:600,
  compute:[{precision:'FP32',sparsity:'dense',tflops:126}],
  notes:'Published AI TOPS are distinct from the dense FP32 figure.',sources:['https://www.nvidia.com/en-us/products/workstations/professional-desktop-gpus/rtx-pro-6000/']});
addHardware({id:'amd-radeon-pro-w7900-48gb',name:'AMD Radeon PRO W7900 48GB',vendor:'AMD',family:'Radeon Pro',year:2023,
  kind:'gpu',memoryArchitecture:'dedicated',gpuCount:1,gpuMemoryGB:48,gpuBandwidthGBs:864,powerW:295,
  sources:['https://www.amd.com/en/products/graphics/workstations/radeon-pro/w7900.html']});
addHardware({id:'minisforum-ms-s1-max-ryzen-ai-max-395-128gb',name:'Minisforum MS-S1 MAX Ryzen AI Max+ 395 128GB',vendor:'Minisforum',family:'MS-S1 MAX',year:2025,
  kind:'system',chip:'Ryzen AI Max+ 395',architecture:'x86-64',memoryArchitecture:'shared',gpuCount:1,unifiedMemoryGB:128,
  notes:'Max advertised memory capacity; CPU/GPU share the same physical RAM pool.',
  sources:['https://store.minisforum.com/products/minisforum-ms-s1-max-mini-pc']});
addHardware({id:'qualcomm-snapdragon-dev-kit-2021-4gb',name:'Qualcomm Snapdragon Developer Kit 2021 4GB',vendor:'Qualcomm',family:'Snapdragon Developer Kit',year:2021,
  kind:'system',architecture:'arm64',memoryArchitecture:'shared',unifiedMemoryGB:4,gpuCount:1,
  sources:['https://www.qualcomm.com/news/onq/2021/12/snapdragon-developer-kit-now-available-testing-windows-apps-arm']});
for(const entry of additionalHardware) hardwareCatalog.push(entry);
