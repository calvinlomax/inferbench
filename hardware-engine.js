// All catalog capacities are nominal vendor GB; calculator inputs use GiB.
const HardwareEngine=(()=>{
  const gbToGiB=value=>value===null||value===undefined?null:value*1e9/2**30;
  // Group generated SKUs by product and chip generation. For components,
  // retain the model and meaningful suffixes (Ti, Laptop, XT, etc.).
  function shortName(record){
    const generation=record.chip?.match(/^M\d+\b/i)?.[0];
    if(record.vendor==='Apple'&&record.family&&generation) return record.family+' '+generation;
    if(['system','platform'].includes(record.kind)&&/^(?:Precision 7960|Z8 Fury G5|MS-S1 MAX)$/.test(record.family))
      return record.vendor+' '+record.family;
    return String(record.name||'Manual hardware')
      .replace(/^NVIDIA GeForce /i,'')
      .replace(/^AMD Radeon /i,'Radeon ')
      .replace(/^(?:AMD (?=Ryzen|EPYC|Threadripper)|Intel (?=Core|Xeon)|NVIDIA (?=DGX|HGX|GB|RTX|Jetson))/i,'')
      .replace(/\s*\([^)]*\)/g,'')
      .replace(/\s+\d+(?:\.\d+)?\s*(?:GB|TB)(?: host RAM)?$/i,'')
      .replace(/\s+(?:\d+ GPU platform|Developer Kit|Workstation Edition)$/i,'')
      .replace(new RegExp(' '+Number(record.year)+'$'),'')
      .replace(/\s+/g,' ').trim()||'Manual hardware';
  }
  const identityKey=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  function identify(records,{identity,arch,ram,threads,vram}){
    const observed=' '+identityKey(identity)+' ';
    const appleChip=observed.match(/\bapple (m\d+(?: pro| max| ultra)?)\b/)?.[1];
    if(appleChip){
      const systems=records.filter(r=>r.vendor==='Apple'&&identityKey(r.chip)===appleChip);
      const compatible=systems.filter(r=>(!r.cpuCores||!threads||r.cpuCores===threads)&&(!ram||r.unifiedMemoryGB>=ram));
      const names=new Set(compatible.map(shortName));
      return names.size===1?[...names][0]:'Apple '+appleChip.replace(/^m/,'M').replace(/ (\w)/g,(_,c)=>' '+c.toUpperCase());
    }
    const models=records.filter(r=>['gpu','accelerator'].includes(r.kind)).map(r=>{
      const name=identityKey(shortName(r)).replace(/^(nvidia|amd|intel) /,'');
      return {r,name};
    }).filter(({r,name})=>name.includes(' ')&&observed.includes(' '+name+' ')&&
      (!/\blaptop\b/.test(observed)||/\blaptop\b/.test(name))&&
      (!vram||r.gpuMemoryGB==null||Math.abs(r.gpuMemoryGB-vram)<.5));
    models.sort((a,b)=>b.name.length-a.name.length);
    if(models.length){
      const names=new Set(models.filter(m=>m.name.length===models[0].name.length).map(m=>shortName(m.r)));
      if(names.size===1) return [...names][0];
    }
    const systems=records.filter(r=>r.kind==='system'&&r.chip&&identityKey(r.chip).length>=5&&
      observed.includes(' '+identityKey(r.chip)+' '));
    const systemNames=new Set(systems.map(shortName));
    if(systemNames.size===1) return [...systemNames][0];
    return arch==='arm'?'Local ARM device':arch==='x86'?'Local x86 device':'Local device';
  }
  function normalize(raw){
    const architecture=raw.memoryArchitecture|| (raw.unifiedMemoryGB!==null?'shared':raw.gpuMemoryGB!==null?'dedicated':'unknown');
    return {...raw,shortName:shortName(raw),memoryArchitecture:architecture,category:raw.kind||'unknown',generation:raw.year?String(raw.year):'Unknown',
      sources:raw.sources||[],gpuDevices:raw.gpuCount||0};
  }
  function validateCatalog(entries){
    const ids=new Set(),errors=[];
    for(const e of entries){
      if(!e.id||ids.has(e.id))errors.push('Duplicate or missing ID: '+e.id);
      ids.add(e.id);
      for(const field of ['hostMemoryGB','unifiedMemoryGB','gpuMemoryGB','gpuBandwidthGBs','unifiedBandwidthGBs'])
        if(e[field]!==null&&e[field]!==undefined&&(!Number.isFinite(e[field])||e[field]<0))errors.push(e.id+': invalid '+field);
      if(!Array.isArray(e.sources)||!e.sources.length)errors.push(e.id+': no source');
      for(const c of e.compute||[])if(!['dense','sparse'].includes(c.sparsity)||!Number.isFinite(c.tflops))errors.push(e.id+': invalid compute');
    }
    return errors;
  }
  function createItem(record,quantity=1,node='node-1'){
    return {instanceId:crypto.randomUUID(),catalogId:record?.id||null,name:record?.name||'Manual hardware',node,
      quantity,override:{},manual:record?null:{name:'Manual hardware',vendor:'Manual',kind:'component',memoryArchitecture:'unknown',hostMemoryGB:null,unifiedMemoryGB:null,gpuMemoryGB:null,gpuBandwidthGBs:null,unifiedBandwidthGBs:null,compute:[],sources:[]}};
  }
  function resolve(item,byId){const base=item.manual||byId.get(item.catalogId);return base?normalize({...base,...item.override}):null;}
  function aggregate(items,byId,links=[]){
    const nodes=new Map(),warnings=[],devices=[],compute=new Map();
    let power=0,cost=0,powerKnown=true,costKnown=true;
    for(const item of items){
      const r=resolve(item,byId),q=Number(item.quantity);
      if(!r||!Number.isInteger(q)||q<1||q>128){warnings.push('Unresolved item or invalid quantity');continue;}
      for(let i=0;i<q;i++){
        const nodeId=q>1&&['system','platform','rack'].includes(r.kind)?item.node+'-'+(i+1):item.node;
        const node=nodes.get(nodeId)||{id:nodeId,hostGB:0,unifiedGB:0,hostKnown:true,unifiedKnown:true,devices:[]};
        const unified=r.unifiedMemoryGB??(r.memoryArchitecture==='shared'?r.hostMemoryGB:null);
        if(unified==null){
          if(r.memoryArchitecture==='shared'&&r.kind==='system')node.unifiedKnown=false;
          if(r.hostMemoryGB==null&&['system','platform','rack','ram'].includes(r.kind))node.hostKnown=false;
        } else node.unifiedGB+=unified;
        if(r.hostMemoryGB!=null&&r.memoryArchitecture!=='shared')node.hostGB+=r.hostMemoryGB;
        const gpuCount=r.gpuCount|| (r.gpuMemoryGB!==null?1:0);
        // Aggregate platform fields are disaggregated only when explicitly marked aggregate.
        for(let j=0;j<gpuCount;j++){
          const aggregateScope=r.memoryScope?.startsWith('aggregate');
          const mem=r.gpuMemoryGB===null?null:r.gpuMemoryGB/(aggregateScope?gpuCount:1);
          const bandwidth=r.gpuBandwidthGBs??(r.memoryArchitecture==='shared'?r.unifiedBandwidthGBs:null);
          const bw=bandwidth==null?null:bandwidth/(r.bandwidthScope?.startsWith('aggregate')?gpuCount:1);
          const d={name:r.name,node:nodeId,memoryGB:mem,bandwidthGBs:bw,architecture:r.memoryArchitecture,sourceId:r.id};
          node.devices.push(d);devices.push(d);
        }
        for(const c of r.compute||[]){const key=c.precision+' / '+c.sparsity;compute.set(key,(compute.get(key)||0)+c.tflops);}
        if(r.powerW===null||r.powerW===undefined)powerKnown=false;else power+=r.powerW;
        if(r.costUSD===null||r.costUSD===undefined)costKnown=false;else cost+=r.costUSD;
        nodes.set(nodeId,node);
      }
    }
    if(devices.length>1)warnings.push('Device memories and bandwidth are separate; aggregate rates are theoretical only. Sharding requires runtime and interconnect support.');
    if(links.some(l=>!l.bandwidthGBs))warnings.push('Unknown link bandwidth; distributed overhead cannot be estimated.');
    const perNode=[...nodes.values()];
    return {nodes:perNode,devices,deviceCount:devices.length,nodeCount:perNode.length,
      physicalHostGB:perNode.every(n=>n.hostKnown)?perNode.reduce((a,n)=>a+n.hostGB,0):null,
      physicalUnifiedGB:perNode.every(n=>n.unifiedKnown)?perNode.reduce((a,n)=>a+n.unifiedGB,0):null,
      dedicatedAggregateGB:devices.every(d=>d.memoryGB!==null)?devices.reduce((a,d)=>a+(d.architecture==='dedicated'?d.memoryGB:0),0):null,
      bandwidthAggregateGBs:devices.every(d=>d.bandwidthGBs!==null)?devices.reduce((a,d)=>a+d.bandwidthGBs,0):null,
      compute:[...compute].map(([label,tflops])=>({label,tflops})),powerW:powerKnown?power:null,costUSD:costKnown?cost:null,warnings};
  }
  function compatibility(items,byId,links=[]){
    const records=items.map(i=>resolve(i,byId)).filter(Boolean),vendors=new Set(records.map(r=>r.vendor));
    const sockets=new Set(records.filter(r=>r.kind==='cpu'&&r.socket).map(r=>r.socket));
    const boards=new Set(records.filter(r=>r.kind==='motherboard'&&r.socket).map(r=>r.socket));
    if(sockets.size&&boards.size&&![...sockets].some(socket=>boards.has(socket)))return {status:'unsupported',reason:'Documented CPU and motherboard sockets do not match.'};
    const demand=records.reduce((a,r)=>a+(r.powerW||0),0),supply=records.filter(r=>r.kind==='power supply').reduce((a,r)=>a+(r.psuW||0),0);
    if(supply>0&&demand>supply)return {status:'unsupported',reason:'Known component power exceeds the stated power supply capacity.'};
    if(records.some(r=>r.kind==='platform'&&r.hostMemoryGB===null))return {status:'conditionally supported',reason:'Platform requires a compatible host, operating system and runtime.'};
    if(vendors.size>1||links.length)return {status:'unknown',reason:'Heterogeneous or distributed runtime support needs verification.'};
    return {status:'conditionally supported',reason:'Driver, OS, inference runtime and connector compatibility require confirmation.'};
  }
  function modelFit(entry,summary,sequences=1,tokens=4096){
    const demand=NativeMemory.demand(entry,tokens,sequences),candidates=[];
    for(const node of summary.nodes){
      if(node.unifiedKnown&&node.unifiedGB>0){
        const budget=NativeMemory.budgets({mode:'unified',ram:gbToGiB(node.unifiedGB)}).gpu;
        const device=node.devices.find(d=>d.architecture==='shared');
        candidates.push({node:node.id,budget,type:'shared',bandwidthGBs:device?.bandwidthGBs??null});
      }
      for(const d of node.devices)if(d.architecture!=='shared'&&d.memoryGB!==null)
        candidates.push({node:node.id,budget:NativeMemory.budgets({mode:'dedicated',total:gbToGiB(d.memoryGB)}).gpu,type:'dedicated',bandwidthGBs:d.bandwidthGBs});
    }
    const best=candidates.sort((a,b)=>b.budget-a.budget)[0];
    if(!best)return {status:'Unknown without capacity data',demand,maxContext:null,decodeUpper:null,utilization:null};
    const fit=demand.workset<=best.budget;
    const upper=best.bandwidthGBs===null?null:best.bandwidthGBs*1e9/((demand.workingWeights+demand.kv)*2**30);
    let lo=0,hi=131072;while(lo<hi){const mid=Math.ceil((lo+hi)/2);if(NativeMemory.demand(entry,mid,sequences).workset<=best.budget)lo=mid;else hi=mid-1;}
    return {status:fit?'Likely full GPU fit on one device':'No full single-device fit; offload or verified sharding needed',demand,
      maxContext:lo,decodeUpper:upper,utilization:demand.workset/best.budget,device:best};
  }
  function catalogReport(models,summary,sequences=1,tokens=4096){
    const fits=models.map(entry=>({entry,fit:modelFit(entry,summary,sequences,tokens)})).filter(x=>x.fit.status.startsWith('Likely'));
    const biggest=fits.sort((a,b)=>b.entry[4]-a.entry[4])[0];
    return {fullFits:fits.length,maxModel:biggest?.entry[0]||null,quantizations:[...new Set(fits.map(x=>x.entry[2]))]};
  }
  return {gbToGiB,shortName,identify,normalize,validateCatalog,createItem,resolve,aggregate,compatibility,modelFit,catalogReport};
})();
