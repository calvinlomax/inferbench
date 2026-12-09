(() => {
  const $=id=>document.getElementById(id);
  const all=hardwareCatalog.map(HardwareEngine.normalize),byId=new Map(all.map(r=>[r.id,r]));
  const state={items:[],links:[]};
  const status=text=>$('hardwareModalStatus').textContent=text;
  const option=(text,value=text)=>new Option(text,value);
  const select=(id,values,current='')=>{const el=$(id);el.replaceChildren(option('All',''));for(const v of values)el.add(option(String(v)));el.value=values.includes(current)?current:'';};
  const memory=r=>r.unifiedMemoryGB??r.gpuMemoryGB??r.hostMemoryGB;
  const runtime=r=>r.vendor==='Apple'?'Metal':r.vendor==='NVIDIA'?'CUDA':r.vendor==='AMD'&&r.kind==='gpu'?'ROCm':'unknown';
  const cpu=r=>r.chip||r.name;
  const unique=values=>[...new Set(values.filter(v=>v!==null&&v!==undefined&&v!==''))].sort((a,b)=>String(a).localeCompare(String(b),undefined,{numeric:true}));
  const aliases={nvidia:'geforce cuda',apple:'mac macos metal',amd:'ryzen radeon',intel:'arc xeon core',qualcomm:'snapdragon arm',raspberry:'rpi pi'};
  const listText=r=>[r.name,r.vendor,r.family,r.year,r.chip,r.architecture,r.memoryArchitecture,memory(r),r.notes,aliases[r.vendor?.toLowerCase()]].join(' ').toLowerCase();
  function fuzzy(word,text){
    if(text.includes(word))return true;
    if(word.length<4)return false;
    for(const token of text.split(/[^a-z0-9]+/)){
      if(Math.abs(token.length-word.length)>1)continue;
      let i=0,j=0,edits=0;
      while(i<word.length&&j<token.length){if(word[i]===token[j]){i++;j++;continue;}
        if(++edits>1)break;
        if(word.length>token.length)i++;else if(token.length>word.length)j++;else{i++;j++;}}
      if(edits+Math.max(word.length-i,token.length-j)<=1)return true;
    }
    return false;
  }
  function filtered(skip=new Set()){
    const q=$('hardwareSearch').value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return all.filter(r=>q.every(word=>fuzzy(word,listText(r)))&&
      (!$('hardwareVendor').value||r.vendor===$('hardwareVendor').value)&&
      (!$('hardwareCategory').value||r.kind===$('hardwareCategory').value)&&
      (!$('hardwareYear').value||String(r.year)===$('hardwareYear').value)&&
      (!$('hardwareMinMemory').value||memory(r)>=Number($('hardwareMinMemory').value))&&
      (!$('hardwareMinBandwidth').value||(r.gpuBandwidthGBs??r.unifiedBandwidthGBs??0)>=Number($('hardwareMinBandwidth').value))&&
      (!$('hardwarePrecision').value||(r.compute||[]).some(c=>c.precision===$('hardwarePrecision').value))&&
      (!$('hardwareRuntime').value||runtime(r)===$('hardwareRuntime').value)&&
      (skip.has('hardwareFamily')||!$('hardwareFamily').value||r.family===$('hardwareFamily').value)&&
      (skip.has('hardwareGeneration')||!$('hardwareGeneration').value||String(r.year||'Unknown')===$('hardwareGeneration').value)&&
      (skip.has('hardwareProcessor')||!$('hardwareProcessor').value||cpu(r)===$('hardwareProcessor').value)&&
      (skip.has('hardwareMemory')||!$('hardwareMemory').value||String(memory(r)??'Unknown')===$('hardwareMemory').value));
  }
  function cascade(){
    const step=[['hardwareFamily',r=>r.family],['hardwareGeneration',r=>String(r.year||'Unknown')],['hardwareProcessor',cpu],['hardwareMemory',r=>String(memory(r)??'Unknown')]];
    for(let i=0;i<step.length;i++){
      const [id,fn]=step[i],current=$(id).value;
      const skip=new Set(step.slice(i).map(([key])=>key));
      select(id,unique(filtered(skip).map(fn)),current);
    }
    renderCatalog();
  }
  function spec(r){
    const pieces=[r.vendor,r.family,r.year,r.chip,r.architecture,r.memoryArchitecture];
    if(memory(r)!==null)pieces.push(memory(r)+' GB nominal memory');
    if(r.gpuBandwidthGBs!==null)pieces.push(r.gpuBandwidthGBs+' GB/s per device or published aggregate');
    if(r.unifiedBandwidthGBs!==null)pieces.push(r.unifiedBandwidthGBs+' GB/s unified');
    return pieces.filter(Boolean).join(' · ');
  }
  function renderCatalog(){
    const records=filtered();$('hardwareCount').textContent=records.length+' documented configurations match';
    const out=$('hardwareResults');out.replaceChildren();
    for(const r of records.slice(0,120)){
      const card=document.createElement('article');card.className='hardware-result';
      const head=document.createElement('div');head.className='head';
      const title=document.createElement('span');title.textContent=r.name;
      const add=document.createElement('button');add.type='button';add.className='button';add.textContent='Add';
      add.onclick=()=>{const qty=Number($('hardwareQuantity').value),node=$('hardwareNode').value.trim();
        if(!Number.isInteger(qty)||qty<1||qty>128||!node){status('Enter a quantity from 1 to 128 and a node ID.');return;}
        state.items.push(HardwareEngine.createItem(r,qty,node));window.resetBenchmarkForHardware?.();refresh();status('Added '+r.name+'.');$('hardwareDialog').close();};
      head.append(title,add);card.append(head);
      const line=document.createElement('p');line.textContent=spec(r);card.append(line);
      const detail=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Specifications and sources';detail.append(summary);
      const desc=document.createElement('p');desc.textContent='ID: '+r.id+' · compute: '+((r.compute||[]).map(c=>c.precision+' '+c.sparsity+' '+c.tflops+' TFLOPS').join(', ')||'unknown')+' · power: '+(r.powerW??'unknown')+' W · cost: '+(r.costUSD??'unknown')+' USD. '+(r.notes||'');detail.append(desc);
      for(const url of r.sources||[]){const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noreferrer';a.textContent='Manufacturer specification';detail.append(a,document.createElement('br'));}
      card.append(detail);out.append(card);
    }
    if(records.length>120)status('Showing the first 120 results. Narrow your search to see more.');
  }
  function setField(item,field,value){
    if(value==='')delete item.override[field];
    else {const n=Number(value);if(!Number.isFinite(n)||n<0){status('Enter a valid nonnegative value.');return;}item.override[field]=n;}
    refresh();
  }
  function renderCustom(){
    const out=$('customItems');out.replaceChildren();
    for(const item of state.items){const r=HardwareEngine.resolve(item,byId);if(!r)continue;
      const card=document.createElement('article');card.className='custom-item';
      const head=document.createElement('div');head.className='head';
      const name=document.createElement('span');name.textContent=r.name;
      const duplicate=document.createElement('button');duplicate.className='button';duplicate.textContent='Duplicate';duplicate.onclick=()=>{const copy=structuredClone(item);copy.instanceId=crypto.randomUUID();state.items.push(copy);window.resetBenchmarkForHardware?.();refresh();};
      const remove=document.createElement('button');remove.className='button';remove.textContent='Remove';remove.onclick=()=>{state.items.splice(state.items.indexOf(item),1);window.resetBenchmarkForHardware?.();refresh();};head.append(name,duplicate,remove);card.append(head);
      const controls=document.createElement('div');controls.className='controls';
      function field(label,value,change,type='text') {const wrap=document.createElement('label');wrap.textContent=label;const input=document.createElement('input');input.type=type;input.value=value??'';if(type==='number'){input.min='0';input.step='any';}input.onchange=()=>change(input.value);wrap.append(input);controls.append(wrap);}
      field('Node ID',item.node,value=>{item.node=value.trim()||'node-1';refresh();});
      field('Quantity',item.quantity,value=>{const n=Number(value);if(Number.isInteger(n)&&n>0&&n<=128){item.quantity=n;refresh();}else status('Quantity must be 1–128.');},'number');
      if(item.manual){
        field('Name',item.manual.name,value=>{item.manual.name=value;refresh();});
        field('Vendor',item.manual.vendor,value=>{item.manual.vendor=value;refresh();});
        const wrap=document.createElement('label');wrap.textContent='Kind';const sel=document.createElement('select');for(const k of ['system','cpu','gpu','npu','accelerator','motherboard','ram','storage','power supply','network adapter','switch','interconnect','component'])sel.add(option(k));sel.value=item.manual.kind;sel.onchange=()=>{item.manual.kind=sel.value;refresh();};wrap.append(sel);controls.append(wrap);
        const memoryKind=document.createElement('label');memoryKind.textContent='Memory architecture';const mode=document.createElement('select');for(const k of ['unknown','dedicated','shared','coherent separate','distributed'])mode.add(option(k));mode.value=item.manual.memoryArchitecture;mode.onchange=()=>{item.manual.memoryArchitecture=mode.value;refresh();};memoryKind.append(mode);controls.append(memoryKind);
      }
      for(const [key,label] of [['hostMemoryGB','Host RAM GB'],['unifiedMemoryGB','Unified GB'],['gpuMemoryGB','Device VRAM GB'],['gpuBandwidthGBs','Device bandwidth GB/s'],['powerW','Power W'],['psuW','Power supply W'],['pcieLanes','PCIe lanes'],['costUSD','Cost USD']])
        field(label,item.override[key]??r[key],value=>setField(item,key,value),'number');
      if(item.manual){field('Compute precision',item.manual.compute?.[0]?.precision??'',value=>{item.manual.compute=value?[{precision:value,sparsity:item.manual.compute?.[0]?.sparsity||'dense',tflops:item.manual.compute?.[0]?.tflops||0}]:[];refresh();});field('Compute sparsity (dense or sparse)',item.manual.compute?.[0]?.sparsity??'',value=>{if(item.manual.compute?.[0]&&['dense','sparse'].includes(value)){item.manual.compute[0].sparsity=value;refresh();}});field('Compute TFLOPS',item.manual.compute?.[0]?.tflops??'',value=>{if(item.manual.compute?.[0]){item.manual.compute[0].tflops=Number(value)||0;refresh();}},'number');field('Socket',item.override.socket??r.socket,value=>{item.override.socket=value||null;refresh();});field('Memory type',item.override.memoryType??r.memoryType,value=>{item.override.memoryType=value||null;refresh();});}
      card.append(controls);out.append(card);
    }
    const links=$('linkList');links.replaceChildren();for(const link of state.links){const row=document.createElement('p');row.textContent=(link.scope||'between-nodes')+' · '+link.from+' → '+link.to+' · '+link.type+' · '+(link.bandwidthGBs??'unknown')+' GB/s ';
      const remove=document.createElement('button');remove.className='button';remove.textContent='Remove';remove.onclick=()=>{state.links.splice(state.links.indexOf(link),1);refresh();};row.append(remove);links.append(row);}
  }
  function summary(){
    const agg=HardwareEngine.aggregate(state.items,byId,state.links),compat=HardwareEngine.compatibility(state.items,byId,state.links);
    const el=$('hardwareSummary');if(!state.items.length){el.textContent='';return;}
    const searched=$('query').value.trim().toLowerCase();const model=catalog.find(e=>e[0].toLowerCase().includes(searched))||catalog[0];
    const sequences=Number($('sequences').value)||1,tokens=Number($('context').value)||4096;
    const fit=HardwareEngine.modelFit(model,agg,sequences,tokens);
    const coverage=HardwareEngine.catalogReport(catalog,agg,sequences,tokens);
    const deviceMemory=agg.devices.map(d=>d.memoryGB===null?'unknown':d.memoryGB+' GB').join(', ')||'unknown';
    el.textContent=state.items.reduce((a,i)=>a+Number(i.quantity),0)+' units · '+agg.nodeCount+' nodes · '+agg.deviceCount+' accelerators · host '+(agg.physicalHostGB??'unknown')+' GB · unified '+(agg.physicalUnifiedGB??'unknown')+' GB · device memory ['+deviceMemory+'] · theoretical bandwidth '+(agg.bandwidthAggregateGBs??'unknown')+' GB/s · compute '+(agg.compute.map(c=>c.label+' '+c.tflops+' TFLOPS').join(', ')||'unknown')+' · '+compat.status+' · '+fit.status+' for '+model[0]+' ('+(fit.utilization===null?'unknown':Math.round(fit.utilization*100)+'%')+' of best single-device budget; max full-GPU context '+(fit.maxContext??'unknown')+' tokens; ideal decode bandwidth ceiling '+(fit.decodeUpper===null?'unknown':fit.decodeUpper.toFixed(1)+' tok/s')+'). '+coverage.fullFits+' catalog builds fit one device; largest '+(coverage.maxModel||'unknown')+'; quantizations '+(coverage.quantizations.join(', ')||'unknown')+'. Prompt throughput and distributed overhead unknown without verified dense compute and link/runtime data. '+agg.warnings.join(' ');
  }
  function applySingle(){
    if(state.items.length!==1||state.items[0].quantity!==1){
      let changed=false;for(const id of ['ram','vram'])if((memorySources[id]||'').startsWith('Hardware catalog')&&!editedCapacity.has(id)){$(id).value='';delete memorySources[id];changed=true;}
      if(changed)updateInputs();return;
    }
    const r=HardwareEngine.resolve(state.items[0],byId);if(!r)return;
    const mode=r.memoryArchitecture==='dedicated'?'dedicated':r.memoryArchitecture==='shared'?'unified':null;
    if(mode){$('topology').value=mode;$('topology').dispatchEvent(new Event('input'));}
    if(r.unifiedMemoryGB!==null){assignMemory('ram',HardwareEngine.gbToGiB(r.unifiedMemoryGB),'Hardware catalog: '+r.name);}
    if(r.hostMemoryGB!==null){assignMemory('ram',HardwareEngine.gbToGiB(r.hostMemoryGB),'Hardware catalog: '+r.name);}
    if(r.gpuMemoryGB!==null && r.gpuCount===1){assignMemory('vram',HardwareEngine.gbToGiB(r.gpuMemoryGB),'Hardware catalog: '+r.name);}
    updateInputs();
  }
  function refresh(){renderCustom();summary();$('hardwareSummaryOpen').hidden=!state.items.length;applySingle();try{localStorage.setItem('inferbench.hardware.v1',JSON.stringify({version:1,items:state.items,links:state.links}));}catch{}}
  for(const [id,values] of [['hardwareVendor',unique(all.map(r=>r.vendor))],['hardwareCategory',unique(all.map(r=>r.kind))],['hardwareYear',unique(all.map(r=>String(r.year||'Unknown')))],['hardwarePrecision',unique(all.flatMap(r=>(r.compute||[]).map(c=>c.precision)))]])select(id,values);
  for(const id of ['hardwareSearch','hardwareVendor','hardwareCategory','hardwareYear','hardwareMinMemory','hardwareMinBandwidth','hardwarePrecision','hardwareRuntime','hardwareFamily','hardwareGeneration','hardwareProcessor','hardwareMemory'])$(id).addEventListener('input',cascade);
  cascade();
  $('hardwareOpen').onclick=()=>$('hardwareDialog').showModal();
  $('hardwareSummaryOpen').onclick=()=>{$('hardwareSummaryDialog').showModal();summary();};
  $('filtersOpen').onclick=()=>{const filters=$('hardwareFilters');filters.hidden=!filters.hidden;$('filtersOpen').setAttribute('aria-expanded',String(!filters.hidden));};
  for(const [tab,panel,other,otherPanel] of [['tabCatalog','catalogPanel','tabCustom','customPanel'],['tabCustom','customPanel','tabCatalog','catalogPanel']])$(tab).onclick=()=>{$(panel).hidden=false;$(otherPanel).hidden=true;$(tab).setAttribute('aria-selected','true');$(other).setAttribute('aria-selected','false');};
  $('addManualHardware').onclick=()=>{state.items.push(HardwareEngine.createItem(null));window.resetBenchmarkForHardware?.();refresh();};
  $('duplicateHardware').onclick=()=>{const copies=state.items.map(i=>({...structuredClone(i),instanceId:crypto.randomUUID(),node:i.node+'-copy'}));state.items.push(...copies);refresh();};
  $('addLink').onclick=()=>{const from=$('linkFrom').value.trim(),to=$('linkTo').value.trim(),n=$('linkBandwidth').value;
    if(!from||!to||($('linkScope').value!=='within-node'&&from===to)){status('Select valid node IDs for this connection level.');return;}
    state.links.push({from,to,scope:$('linkScope').value,type:$('linkType').value,bandwidthGBs:n===''?null:Number(n)});refresh();};
  const storageKey='inferbench.hardware.saved.v1';
  function safePayload(){return {version:1,items:state.items,links:state.links};}
  function loadPayload(value){if(value?.version!==1||!Array.isArray(value.items)||!Array.isArray(value.links)||value.items.length>256||value.links.length>256)throw new Error('Invalid configuration format.');
    for(const i of value.items){
      if(!i.instanceId||!i.node||!Number.isInteger(Number(i.quantity))||Number(i.quantity)<1||Number(i.quantity)>128||(!i.manual&&!byId.has(i.catalogId)))throw new Error('Invalid or unavailable hardware item.');
      for(const v of Object.values(i.override||{}))if(typeof v==='number'&&(!Number.isFinite(v)||v<0))throw new Error('Invalid numeric override.');
    }
    for(const link of value.links)if(!link.from||!link.to||(link.bandwidthGBs!==null&&(!Number.isFinite(link.bandwidthGBs)||link.bandwidthGBs<0)))throw new Error('Invalid connection.');
    state.items=value.items;state.links=value.links;window.resetBenchmarkForHardware?.();refresh();}
  $('saveHardware').onclick=()=>{try{localStorage.setItem(storageKey,JSON.stringify(safePayload()));status('Saved in this browser.');}catch{status('Browser storage unavailable; export JSON instead.');}};
  $('loadHardware').onclick=()=>{try{loadPayload(JSON.parse(localStorage.getItem(storageKey)));status('Loaded saved configuration.');}catch(error){status('Load failed: '+error.message);}};
  $('exportHardware').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(safePayload(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='inferbench-hardware.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  $('importHardware').onchange=async()=>{try{const file=$('importHardware').files[0];if(!file||file.size>2e6)throw new Error('File missing or too large.');loadPayload(JSON.parse(await file.text()));status('Imported configuration.');}catch(error){status('Import rejected: '+error.message);}};
  for(const id of ['context','sequences','query'])$(id).addEventListener('input',summary);
  try{const saved=localStorage.getItem(storageKey);if(saved)loadPayload(JSON.parse(saved));}catch{status('Saved configuration could not be loaded.');}
  window.hardwareWorkspace={state,summary,all,byId};
})();
