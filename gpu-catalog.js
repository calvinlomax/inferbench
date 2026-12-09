// Reference specifications (runtime lookup is entirely offline):
// https://www.nvidia.com/en-us/geforce/graphics-cards/30-series/rtx-3060-3060ti/
// https://www.nvidia.com/en-us/geforce/graphics-cards/40-series/
// https://www.nvidia.com/en-us/geforce/laptops/compare/
// https://www.amd.com/en/products/specifications/graphics.html
// https://www.intel.com/content/www/us/en/products/details/discrete-gpus/arc/desktop/a-series/products.html
// Conservative offline subset. Ambiguous names deliberately retain all known capacities.
const gpuCatalog = [
  ['nvidia geforce rtx 4090',[24]], ['nvidia geforce rtx 4080',[16]],
  ['nvidia geforce rtx 4080 super',[16]], ['nvidia geforce rtx 4070',[12]],
  ['nvidia geforce rtx 4070 ti',[12]], ['nvidia geforce rtx 4070 ti super',[16]],
  ['nvidia geforce rtx 3090',[24]], ['nvidia geforce rtx 3080',[10,12]],
  ['nvidia geforce rtx 3060',[8,12]], ['nvidia geforce rtx 4060 ti',[8,16]],
  ['nvidia geforce rtx 4060',[8]], ['nvidia geforce rtx 4090 laptop gpu',[16]],
  ['amd radeon rx 7900 xtx',[24]], ['amd radeon rx 7900 xt',[20]],
  ['amd radeon rx 7800 xt',[16]], ['amd radeon rx 6800 xt',[16]],
  ['intel arc a770',[8,16]], ['intel arc a750',[8]]
];
function lookupGpu(identity, device='', vendor='') {
  const normalize = value => String(value).toLowerCase().replace(/\(r\)|\(tm\)|®|™/g,'').replace(/\s+/g,' ').trim();
  // PCI IDs are vendor-qualified; do not infer capacity from an architecture ID.
  if (/^(?:0x0*10de|10de|nvidia)$/i.test(vendor) && /^(?:0x0*2684|2684)$/i.test(device)) return {model:'NVIDIA GeForce RTX 4090', capacities:[24]};
  let name = normalize(identity);
  if (/swiftshader|llvmpipe|software|masked|generic/.test(name)) return {capacities:[]};
  if (name.startsWith('angle (')) {
    name = name.replace(/^angle \((?:nvidia|amd|intel),\s*/,'').replace(/\s*\(0x[0-9a-f]+\).*$/,'').replace(/\s+(?:direct3d|d3d|opengl|vulkan).*$/,'').replace(/\)$/, '').trim();
  }
  const hit = gpuCatalog.find(([model]) => model === name);
  return hit ? {model:hit[0], capacities:hit[1].slice()} : {capacities:[]};
}
