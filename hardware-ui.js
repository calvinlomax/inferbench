(() => {
  const $=id=>document.getElementById(id);
  const all=hardwareCatalog.map(HardwareEngine.normalize),byId=new Map(all.map(r=>[r.id,r]));
  const activeState={items:[],links:[]};
  let state=activeState, building=false;
  const status=text=>$('hardwareModalStatus').textContent=text;
  const option=(text,value=text)=>new Option(text,value);
  const select=(id,values,current='')=>{const el=$(id);el.replaceChildren(option('All',''));for(const v of values)el.add(option(String(v)));el.value=values.includes(current)?current:'';};
  const memory=r=>r.unifiedMemoryGB??r.gpuMemoryGB??r.hostMemoryGB;
  const runtime=r=>r.vendor==='Apple'?'Metal':r.vendor==='NVIDIA'?'CUDA':r.vendor==='AMD'&&r.kind==='gpu'?'ROCm':'unknown';
  const cpu=r=>r.chip||r.name;
  const unique=values=>[...new Set(values.filter(v=>v!==null&&v!==undefined&&v!==''))].sort((a,b)=>String(a).localeCompare(String(b),undefined,{numeric:true}));
  const aliases={nvidia:'geforce cuda',apple:'mac macos metal',amd:'ryzen radeon',intel:'arc xeon core',qualcomm:'snapdragon arm',raspberry:'rpi pi'};
  const listText=r=>[r.name,r.shortName,r.vendor,r.family,r.year,r.chip,r.architecture,r.memoryArchitecture,memory(r),r.notes,aliases[r.vendor?.toLowerCase()]].join(' ').toLowerCase();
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
  function sortValue(record,key){
    if(key==='memory') return memory(record);
    if(key==='bandwidth') return record.gpuBandwidthGBs??record.unifiedBandwidthGBs;
    if(key==='precision') return (record.compute||[]).map(c=>c.precision).sort().join(', ');
    if(key==='memoryConfiguration') return record.memoryType||record.memoryArchitecture||'';
    if(key==='processor') return cpu(record);
    if(key==='runtime') return runtime(record);
    if(key==='manufacturer') return record.vendor;
    if(key==='category') return record.kind;
    if(key==='family') return record.family;
    if(key==='year'||key==='generation') return key==='year'?(record.year??null):(record.generation||String(record.year??''));
    return record.name;
  }
  function sortRecords(records){
    const key=$('hardwareSort').value;if(!key)return records;
    const direction=$('hardwareSortDirection').value==='desc'?-1:1;
    return records.slice().sort((a,b)=>{
      const av=sortValue(a,key),bv=sortValue(b,key);
      const missing=value=>value==null||value===''||String(value).toLowerCase()==='unknown';
      if(missing(av)||missing(bv))return Number(missing(av))-Number(missing(bv));
      if(typeof av==='number'&&typeof bv==='number')return (av-bv)*direction;
      return String(av).localeCompare(String(bv),undefined,{numeric:true,sensitivity:'base'})*direction;
    });
  }
  function renderCatalog(){
    let records=sortRecords(filtered());
    const family=r=>[r.vendor,r.family].filter(Boolean).join(' ')||r.kind;
    if(!$('hardwareSort').value){
      const groups=new Map();
      for(const record of records){
        const key=family(record);
        if(!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(record);
      }
      records=[...groups.values()].flat();
    }
    $('hardwareCount').textContent=records.length+' documented configurations match';
    const out=$('hardwareResults');out.replaceChildren();
    let previousFamily;
    for(const r of records){
      if(family(r)!==previousFamily){
        previousFamily=family(r);
        const heading=document.createElement('h3');heading.className='hardware-family';
        heading.textContent=previousFamily;out.append(heading);
      }
      const card=document.createElement('article');card.className='hardware-result';
      const head=document.createElement('div');head.className='head';
      const title=document.createElement('span');
      title.textContent=[r.shortName,r.chip!==r.shortName?r.chip:null,
        r.gpuCores?r.gpuCores+' GPU cores':null,memory(r)!=null?memory(r)+' GB':null]
        .filter(Boolean).join(' · ');
      const add=document.createElement('button');add.type='button';add.className='button';
      add.textContent=building?'Add component':'Use this hardware';
      add.setAttribute('aria-label',add.textContent+' · '+r.name);
      add.onclick=()=>{
        if(!building){
          state.items=[HardwareEngine.createItem(r)];state.links=[];applyConfiguration();return;
        }
        const qty=Number($('hardwareQuantity').value),node=$('hardwareNode').value.trim();
        if(!Number.isInteger(qty)||qty<1||qty>128||!node){status('Enter a quantity from 1 to 128 and a node ID.');return;}
        state.items.push(HardwareEngine.createItem(r,qty,node));refresh();status('Added '+r.name+' to the pending configuration.');
      };
      head.append(title,add);card.append(head);
      const line=document.createElement('p');line.textContent=r.name+' · '+spec(r);card.append(line);
      const detail=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Specifications and sources';detail.append(summary);
      const desc=document.createElement('p');desc.textContent='ID: '+r.id+' · compute: '+((r.compute||[]).map(c=>c.precision+' '+c.sparsity+' '+c.tflops+' TFLOPS').join(', ')||'unknown')+' · power: '+(r.powerW??'unknown')+' W · cost: '+(r.costUSD??'unknown')+' USD. '+(r.notes||'');detail.append(desc);
      for(const url of r.sources||[]){const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noreferrer';a.textContent='Manufacturer specification';detail.append(a,document.createElement('br'));}
      card.append(detail);out.append(card);
    }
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
      const duplicate=document.createElement('button');duplicate.className='button';duplicate.textContent='Duplicate';duplicate.onclick=()=>{const copy=structuredClone(item);copy.instanceId=crypto.randomUUID();state.items.push(copy);refresh();};
      const remove=document.createElement('button');remove.className='button';remove.textContent='Remove';remove.onclick=()=>{state.items.splice(state.items.indexOf(item),1);refresh();};head.append(name,duplicate,remove);card.append(head);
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
    const el=$('hardwareSummary');
    el.replaceChildren();
    if(!selectedHardware)return;
    const agg=HardwareEngine.aggregate(activeState.items,byId,activeState.links);
    const profile=selectedHardware;
    function group(title,description){
      const heading=document.createElement('h3'),paragraph=document.createElement('p');
      heading.textContent=title;paragraph.textContent=description;el.append(heading,paragraph);
    }
    group('Evaluated device and host',profile.gpu+' · '+profile.cpu+
      ' · RAM '+(profile.ram==null?'unknown':gib(profile.ram))+
      (profile.vram==null?'':' · VRAM '+gib(profile.vram)));
    group('Other hardware',agg.nodeCount+' nodes and '+agg.deviceCount+' accelerators in the configuration. '+
      activeState.items.map(item=>item.quantity+' × '+(HardwareEngine.resolve(item,byId)?.name||item.name)).join(' · '));
    group('Limits','Estimates use one GPU and its host where applicable. Rack totals describe inventory. '+
      agg.warnings.join(' '));
  }
  function selectedProfile(){
    const records=state.items.map(item=>HardwareEngine.resolve(item,byId)).filter(Boolean);
    if(!records.length) return null;
    const aggregate=HardwareEngine.aggregate(state.items,byId,state.links);
    const candidates=aggregate.nodes.flatMap(node=>{
      const placements=node.devices.map(device=>({
        node, device, mode:device.architecture==='shared'?'unified':'dedicated',
        total:device.memoryGB, bandwidth:device.bandwidthGBs
      }));
      if(node.unifiedGB>0&&!placements.some(p=>p.mode==='unified'))
        placements.push({node,device:null,mode:'unified',total:null,bandwidth:null});
      return placements;
    });
    for(const candidate of candidates){
      const {node,mode,total}=candidate;
      const isRack=state.items.some(item=>HardwareEngine.resolve(item,byId)?.kind==='rack'&&
        (node.id===item.node||node.id.startsWith(item.node+'-')));
      const ram=isRack?null:mode==='unified'&&node.unifiedGB>0
        ?(node.unifiedKnown?node.unifiedGB:null)
        :(node.hostKnown?node.hostGB:null);
      candidate.ram=ram>0?ram:null;
      candidate.budget=NativeMemory.budgets({mode,ram:HardwareEngine.gbToGiB(candidate.ram),total:HardwareEngine.gbToGiB(total)}).gpu;
    }
    const best=candidates.sort((a,b)=>(b.budget??-1)-(a.budget??-1))[0];
    const node=best?.node||aggregate.nodes[0];
    const nodeRecords=records.filter((_,i)=>node?.id===state.items[i].node||node?.id.startsWith(state.items[i].node+'-'));
    const gpu=records.find(r=>r.id===best?.device?.sourceId) || nodeRecords.find(r=>r.unifiedMemoryGB>0);
    const cpu=nodeRecords.find(r=>r.kind==='cpu') || nodeRecords.find(r=>r.chip&&r.kind==='system') || nodeRecords.find(r=>r.cpuCores||r.architecture&&['system','rack'].includes(r.kind));
    const name=records.length===1?records[0].shortName:'Custom hardware';
    const fp32=gpu?.compute?.find(c=>c.precision==='FP32'&&c.sparsity==='dense')?.tflops;
    const cpuFP32=cpu?.kind==='cpu'?cpu.compute?.find(c=>c.precision==='FP32'&&c.sparsity==='dense')?.tflops:null;
    const layout=nodeRecords.find(r=>r.memoryArchitecture!=='unknown')?.memoryArchitecture;
    const mode=best?.mode||(layout==='shared'?'unified':layout==='dedicated'?'dedicated':nodeRecords.some(r=>r.kind==='cpu')?'cpu':'unknown');
    const hostLinks=(gpu?.links||[]).filter(link=>/PCIe|NVLink-C2C/i.test(link.type));
    const hostItems=state.items.filter(item=>node?.id===item.node||node?.id.startsWith(item.node+'-'));
    const manualCapacity=(items,fields)=>items.some(item=>fields.some(key=>
      item.manual?.[key]!=null||Object.hasOwn(item.override||{},key)));
    return {name,mode,
      ram:HardwareEngine.gbToGiB(best?best.ram:node?.hostKnown&&node.hostGB>0?node.hostGB:null),
      ramSource:manualCapacity(hostItems,['unifiedMemoryGB','hostMemoryGB'])?'Manual':'Catalog spec',
      aggregateRam:nodeRecords.some(r=>r.kind==='rack')?HardwareEngine.gbToGiB(node?.hostGB):null,
      vram:best?.mode==='dedicated'?HardwareEngine.gbToGiB(best.total):null,
      vramSource:manualCapacity(hostItems.filter(item=>HardwareEngine.resolve(item,byId)?.id===gpu?.id),
        ['gpuMemoryGB'])?'Manual':'Catalog spec',
      cpu:cpu?[cpu.chip||(cpu.kind==='cpu'?cpu.shortName:cpu.architecture||'Unspecified CPU'),cpu.cpuCores?cpu.cpuCores+' cores':''].filter(Boolean).join(' · '):'Unknown',
      gpu:gpu?[gpu.kind==='system'?(gpu.chip||gpu.shortName)+' graphics':gpu.shortName,gpu.gpuCores?gpu.gpuCores+' GPU cores':gpu.cudaCores?gpu.cudaCores+' CUDA cores':'',gpu.memoryType].filter(Boolean).join(' · '):'Unknown',
      arch:/arm|aarch/i.test(cpu?.architecture||'')?'arm':/x86|amd64/i.test(cpu?.architecture||'')||cpu?.kind==='cpu'&&['AMD','Intel'].includes(cpu.vendor)?'x86':'',
      identity:[gpu?.vendor,gpu?.name].filter(Boolean).join(' '),
      cpuBandwidth:cpu?.hostBandwidthGBs??(best?.mode==='unified'?gpu?.unifiedBandwidthGBs:null),
      gpuBandwidth:best?.bandwidth??(best?.mode==='unified'?gpu?.unifiedBandwidthGBs:null),
      gpuChip:gpu?.chip,gpuVendor:gpu?.vendor,gpuCores:gpu?.gpuCores,
      linkBandwidth:hostLinks.find(link=>link.gbps>0)?.gbps/8||null,
      cpuFP32,gpuFP32:fp32==null?null:fp32/(gpu.gpuCount||1)};
  }
  function refresh(){
    renderCustom();
    $('applyHardware').disabled=!state.items.length;
    $('backToDraft').textContent='View pending configuration ('+state.items.length+')';
  }
  for(const [id,values] of [['hardwareVendor',unique(all.map(r=>r.vendor))],['hardwareCategory',unique(all.map(r=>r.kind))],['hardwareYear',unique(all.map(r=>String(r.year||'Unknown')))],['hardwarePrecision',unique(all.flatMap(r=>(r.compute||[]).map(c=>c.precision)))]])select(id,values);
  for(const id of ['hardwareSearch','hardwareVendor','hardwareCategory','hardwareYear','hardwareMinMemory','hardwareMinBandwidth','hardwarePrecision','hardwareRuntime','hardwareFamily','hardwareGeneration','hardwareProcessor','hardwareMemory'])$(id).addEventListener('input',cascade);
  for(const id of ['hardwareSort','hardwareSortDirection'])$(id).addEventListener('change',renderCatalog);
  cascade();
  function showPickerPanel(builder,catalogVisible){
    building=builder;
    $('tabCatalog').setAttribute('aria-pressed',String(!builder));
    $('tabCustom').setAttribute('aria-pressed',String(builder));
    $('catalogPanel').hidden=!catalogVisible;
    $('customPanel').hidden=catalogVisible;
    $('backToDraft').hidden=!builder;
    $('applyHardware').hidden=!builder;
    for(const id of ['hardwareQuantity','hardwareNode'])$(id).closest('label').hidden=!builder;
    refresh();
    if(catalogVisible)cascade();
  }
  const activeKey='inferbench.hardware.active.v1';
  function applyConfiguration(){
    Object.assign(activeState,structuredClone(state));
    state=activeState;
    setSelectedHardware(selectedProfile());
    summary();
    try{localStorage.setItem(activeKey,JSON.stringify(safePayload()));}catch{}
    $('hardwareDialog').close('apply');
  }
  function openPicker(edit){
    state=structuredClone(activeState);
    status('');
    showPickerPanel(edit,!edit);
    $('hardwareDialog').showModal();
    (edit?$('tabCustom'):$('hardwareSearch')).focus();
  }
  $('hardwareOpen').onclick=()=>openPicker(false);
  $('hardwareSelectNew').onclick=()=>openPicker(activeState.items.length>1);
  $('applyHardware').onclick=applyConfiguration;
  $('hardwareDialog').addEventListener('close',()=>{
    if(!$('hardwareDialog').open)state=activeState;
  });
  $('hardwareSummaryOpen').onclick=()=>{$('hardwareSummaryDialog').showModal();summary();};
  $('filtersOpen').onclick=()=>{const filters=$('hardwareFilters');filters.hidden=!filters.hidden;$('filtersOpen').setAttribute('aria-expanded',String(!filters.hidden));};
  $('tabCatalog').onclick=()=>showPickerPanel(false,true);
  $('tabCustom').onclick=()=>showPickerPanel(true,false);
  $('browseComponents').onclick=()=>{showPickerPanel(true,true);$('hardwareSearch').focus();};
  $('backToDraft').onclick=()=>{showPickerPanel(true,false);$('browseComponents').focus();};
  $('addManualHardware').onclick=()=>{state.items.push(HardwareEngine.createItem(null));refresh();};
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
    state.items=value.items;state.links=value.links;refresh();}
  $('saveHardware').onclick=()=>{try{localStorage.setItem(storageKey,JSON.stringify(safePayload()));status('Saved in this browser.');}catch{status('Browser storage unavailable; export JSON instead.');}};
  $('loadHardware').onclick=()=>{try{loadPayload(JSON.parse(localStorage.getItem(storageKey)));status('Loaded saved configuration.');}catch(error){status('Load failed: '+error.message);}};
  $('exportHardware').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(safePayload(),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='inferbench-hardware.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  $('chooseImport').onclick=()=>$('importHardware').click();
  $('importHardware').onchange=async()=>{
    const draft=state;
    try{
      const file=$('importHardware').files[0];if(!file||file.size>2e6)throw new Error('File missing or too large.');
      const contents=await file.text();
      if(state!==draft||!$('hardwareDialog').open)return;
      loadPayload(JSON.parse(contents));status('Imported pending configuration.');
    }catch(error){status('Import rejected: '+error.message);}
    finally{$('importHardware').value='';}
  };
  window.hardwareWorkspace={state:activeState,summary,all,byId,identify:d=>HardwareEngine.identify(all,{
    identity:d.runtimeIdentity,arch:d.arch,ram:knownRam,threads:logical,vram:d.modelVram
  })};
  try{
    const saved=localStorage.getItem(activeKey);
    if(saved){
      loadPayload(JSON.parse(saved));
      if(localStorage.getItem('inferbench.hardware.mode')==='selected')setSelectedHardware(selectedProfile());
    }
  }catch{status('Active configuration could not be restored.');}
  updateInputs();
})();
