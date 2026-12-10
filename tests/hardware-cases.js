(() => {
  let count=0;const check=(ok,label)=>{count++;if(!ok)throw new Error(label);};
  const E=HardwareEngine,all=hardwareWorkspace.all,byId=hardwareWorkspace.byId;
  check(!E.validateCatalog(hardwareCatalog).length,'unique IDs and source links');
  check(all.length>=120,'catalog coverage');
  const studio=all.filter(r=>r.family==='Mac Studio'&&r.year===2025&&r.chip==='M4 Max');
  check(studio.some(r=>r.gpuCores===32&&r.unifiedMemoryGB===36),'M4 Max 32 GPU/36GB valid');
  check(!studio.some(r=>r.gpuCores===32&&r.unifiedMemoryGB===128),'M4 Max invalid combination excluded');
  check(all.some(r=>r.vendor==='ASUS'&&r.hostMemoryGB===null),'missing specs remain null');
  check(Math.abs(E.gbToGiB(24)-24*1e9/2**30)<1e-12,'GB to GiB conversion');
  const gpu=all.find(r=>r.kind==='gpu'&&r.gpuMemoryGB>0);
  const one=E.aggregate([E.createItem(gpu,1,'n1')],byId);
  const two=E.aggregate([E.createItem(gpu,2,'n1')],byId);
  const appleCluster=E.aggregate([E.createItem(all.find(r=>r.vendor==='Apple'&&r.unifiedMemoryGB>0),2,'mac')],byId);
  check(appleCluster.nodeCount===2,'system quantity becomes distinct nodes');
  check(two.deviceCount===2&&two.devices.every(d=>d.memoryGB===gpu.gpuMemoryGB),'VRAM separate per GPU');
  check(two.dedicatedAggregateGB===2*gpu.gpuMemoryGB,'aggregate label distinct');
  const deviceTargets=E.targets(two).filter(target=>target.device);
  check(deviceTargets.length===2&&deviceTargets[0].id!==deviceTargets[1].id&&
    deviceTargets.every(target=>target.device.memoryGB===gpu.gpuMemoryGB),'each physical accelerator has its own target and VRAM');
  const apple=all.find(r=>r.vendor==='Apple'&&r.unifiedMemoryGB>0);
  const mixed=E.aggregate([E.createItem(apple,1,'n1'),E.createItem(gpu,1,'n1')],byId);
  const discrete=E.targets(mixed).find(target=>target.device?.architecture==='dedicated');
  check(E.hostPool(discrete.node,discrete.device).gb===apple.unifiedMemoryGB&&
    discrete.device.memoryGB===gpu.gpuMemoryGB,'unified host RAM stays distinct from discrete VRAM');
  const twoSystems=E.aggregate([E.createItem(apple,1,'n1'),E.createItem(apple,1,'n1')],byId);
  check(E.targets(twoSystems).filter(target=>target.device).every(target=>
    E.hostPool(target.node,target.device).gb===apple.unifiedMemoryGB),'shared targets use their owning pool');
  check(all.every(record=>E.targets(E.aggregate([E.createItem(record)],byId)).length>0),
    'every catalog record resolves an evaluation target even when specifications are unknown');
  const hetero=E.aggregate([E.createItem(gpu,1,'n1'),E.createItem(all.find(r=>r.vendor==='Apple'&&r.unifiedMemoryGB>0),1,'n2')],byId);
  check(hetero.nodeCount===2&&hetero.warnings.length>0,'heterogeneous nodes and warning');
  check(E.compatibility([E.createItem(gpu,1,'n1'),E.createItem(all.find(r=>r.vendor==='Apple'),1,'n2')],byId).status==='unknown','heterogeneous compatibility unknown');
  const linked=E.aggregate([E.createItem(gpu,1,'n1'),E.createItem(gpu,1,'n2')],byId,[{from:'n1',to:'n2',type:'Ethernet',bandwidthGBs:null}]);
  check(linked.warnings.some(w=>w.includes('Unknown link')),'interconnect limit unknown');
  const sparse=all.find(r=>(r.compute||[]).some(c=>c.sparsity==='sparse'));
  check(Boolean(sparse),'sparse catalog entry');
  const agg=E.aggregate([E.createItem(sparse,1,'n1')],byId);
  check(agg.compute.some(c=>c.label.includes('sparse')),'sparse compute kept distinct');
  check(!agg.compute.some(c=>c.label==='FP4 / dense')||agg.compute.find(c=>c.label==='FP4 / dense').tflops!==agg.compute.find(c=>c.label==='FP4 / sparse')?.tflops,'dense not inferred from sparse');
  const cpu=E.createItem(null),board=E.createItem(null);cpu.manual.kind='cpu';cpu.manual.socket='AM5';board.manual.kind='motherboard';board.manual.socket='LGA1851';
  check(E.compatibility([cpu,board],byId).status==='unsupported','socket mismatch');
  const fit=E.modelFit(catalog[0],two);
  check(fit.demand.weights>0&&typeof fit.status==='string','model integration');
  const manual=E.createItem(null);manual.manual.name='Unknown accelerator';manual.manual.kind='accelerator';manual.manual.gpuMemoryGB=null;
  check(E.aggregate([manual],byId).devices.length===0,'unknown manual memory not fabricated');
  return {count,catalog:all.length,vendors:[...new Set(all.map(r=>r.vendor))].sort()};
})();
