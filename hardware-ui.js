(() => {
  const $=id=>document.getElementById(id);
  const all=hardwareCatalog.map(HardwareEngine.normalize),byId=new Map(all.map(r=>[r.id,r]));
  const activeState={items:[],links:[],nodes:[],target:null};
  let state=activeState, building=false;
  let browseDestination=null;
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
          state.items=[HardwareEngine.createItem(r)];state.links=[];state.nodes=['node-1'];state.target=null;
          fieldErrors.clear();applyConfiguration();return;
        }
        const quantity=$('hardwareQuantity');
        if(!quantity.value||!quantity.validity.valid){quantity.reportValidity();return;}
        if(state.items.length>=256){status('A configuration can contain up to 256 component entries.');return;}
        state.items.push(HardwareEngine.createItem(r,Number(quantity.value),browseDestination));
        refresh();status('Added '+r.name+' to '+browseDestination+'.');
      };
      head.append(title,add);card.append(head);
      const line=document.createElement('p');line.textContent=r.name+' · '+spec(r);card.append(line);
      const detail=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Specifications and sources';detail.append(summary);
      const desc=document.createElement('p');desc.textContent='ID: '+r.id+' · compute: '+((r.compute||[]).map(c=>c.precision+' '+c.sparsity+' '+c.tflops+' TFLOPS').join(', ')||'unknown')+' · power: '+(r.powerW??'unknown')+' W · cost: '+(r.costUSD??'unknown')+' USD. '+(r.notes||'');detail.append(desc);
      for(const url of r.sources||[]){const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noreferrer';a.textContent='Manufacturer specification';detail.append(a,document.createElement('br'));}
      card.append(detail);out.append(card);
    }
  }
  const componentKinds=['system','cpu','gpu','npu','accelerator','motherboard','ram','storage',
    'power supply','network adapter','switch','interconnect','component'];
  const memoryKinds=['unknown','dedicated','shared','coherent separate','distributed'];
  const numericFields=[
    ['hostMemoryGB','Host RAM (GB)'],['unifiedMemoryGB','Unified memory (GB)'],
    ['gpuMemoryGB','Device memory (GB)'],['hostBandwidthGBs','Host bandwidth (GB/s)'],
    ['unifiedBandwidthGBs','Unified bandwidth (GB/s)'],['gpuBandwidthGBs','Device bandwidth (GB/s)'],
    ['cpuCores','CPU cores',1],['gpuCores','GPU cores',1],['gpuCount','Accelerator count',1,128],
    ['cpuGHz','CPU clock (GHz)'],['cpuFP32','CPU FP32 peak (TFLOP/s)'],
    ['gpuFP32','Accelerator FP32 peak (TFLOP/s)'],['hostLinkGBs','Host link (GB/s)'],
    ['powerW','Power (W)'],['psuW','Power supply (W)'],['pcieLanes','PCIe lanes',1],['costUSD','Cost (USD)']
  ];
  const fieldErrors=new Map();
  const inventory=config=>HardwareEngine.aggregate(config.items,byId,config.links,config.nodes);
  const nodeIds=()=>[...new Set([...state.nodes,...state.items.map(item=>item.node),...inventory(state).nodes.map(node=>node.id)])];
  const nominal=value=>value==null?'Unknown':number(value,2)+' GB nominal ('+gib(HardwareEngine.gbToGiB(value))+')';
  const manualSource=(members,keys)=>members.some(({item})=>keys.some(key=>
    item.manual?.[key]!=null||Object.hasOwn(item.override||{},key)))?'Manual / override':'Catalog spec';
  const selectedCandidate=(config,candidates=HardwareEngine.targets(inventory(config)))=>{
    const known=config.target&&candidates.find(candidate=>candidate.id===config.target.accelerator&&candidate.node.id===config.target.node);
    if(known)return known;
    const capacity=candidate=>candidate.device?.architecture==='shared'
      ?HardwareEngine.hostPool(candidate.node,candidate.device).gb:candidate.device?.memoryGB;
    return candidates.filter(candidate=>candidate.device).sort((a,b)=>(capacity(b)??-1)-(capacity(a)??-1))[0]||candidates[0];
  };
  function profileFor(config,candidate=selectedCandidate(config)) {
    if(!candidate)return null;
    const {node,device}=candidate, gpu=device?.member.record;
    const labels=config.items.map(item=>HardwareEngine.resolve(item,byId)?.shortName);
    const name=labels.length===1?labels[0]:'Custom hardware';
    // A rack record may describe thousands of cores across many physical hosts.
    const nodeCPUs=node.members.filter(({record})=>record.kind==='cpu');
    const system=device?.member.record.kind==='system'?device.member.record:
      node.members.find(({record})=>record.kind==='system')?.record;
    const cpu=nodeCPUs[0]?.record||system;
    const host=HardwareEngine.hostPool(node,device);
    const vram=device?.architecture==='shared'?null:device?.memoryGB??null;
    const shared=device?.architecture==='shared';
    const hostLinks=config.links.filter(link=>link.scope==='within-node'&&link.from===node.id&&
      link.to===node.id&&/^(PCIe|NVLink-C2C)$/.test(link.type)&&link.bandwidthGBs>0);
    const verifiedHostLink=hostLinks.length===1?hostLinks[0].bandwidthGBs:null;
    const catalogLink=(gpu?.links||[]).find(link=>/PCIe|NVLink-C2C/i.test(link.type)&&link.gbps>0);
    const denseFP32=record=>record?.compute?.find(c=>c.precision==='FP32'&&c.sparsity==='dense')?.tflops??null;
    const arch=/arm|aarch/i.test(cpu?.architecture||'')?'arm':
      /x86|amd64/i.test(cpu?.architecture||'')||cpu?.kind==='cpu'&&['AMD','Intel'].includes(cpu.vendor)?'x86':'';
    return {name,mode:device?shared?'unified':'dedicated':'cpu',targetId:candidate.id,targetNode:node.id,
      targetLabel:candidate.label,
      ram:HardwareEngine.gbToGiB(host.gb),
      ramSource:manualSource(host.members,['hostMemoryGB','unifiedMemoryGB']),
      vram:HardwareEngine.gbToGiB(vram),
      vramSource:device?manualSource([device.member],['gpuMemoryGB']):null,
      cpu:cpu?[cpu.chip||cpu.shortName,cpu.cpuCores?cpu.cpuCores+' cores':''].filter(Boolean).join(' · '):'Unknown host CPU',
      gpu:device?candidate.label:'CPU-only target',
      arch,hasCPU:!!cpu||host.gb!=null,hasAccelerator:!!device,
      cpuCores:cpu?.cpuCores??null,cpuGHz:cpu?.cpuGHz??null,
      identity:[gpu?.vendor,gpu?.name].filter(Boolean).join(' '),
      cpuBandwidth:cpu?.hostBandwidthGBs??system?.hostBandwidthGBs??system?.unifiedBandwidthGBs??
        (shared?device?.bandwidthGBs:null),
      gpuBandwidth:device?.bandwidthGBs??null,
      gpuChip:gpu?.chip,gpuVendor:gpu?.vendor,gpuCores:gpu?.gpuCores,
      linkBandwidth:gpu?.hostLinkGBs??(catalogLink?catalogLink.gbps/8:verifiedHostLink),
      cpuFP32:cpu?.cpuFP32??(cpu?.kind==='cpu'?denseFP32(cpu):null),
      gpuFP32:gpu?.gpuFP32??(denseFP32(gpu)==null?null:denseFP32(gpu)/device.gpuCount)};
  }

  function button(label,action){
    const control=document.createElement('button');
    control.type='button';control.className='button';control.textContent=label;control.onclick=action;
    return control;
  }
  function componentEditor(item,nodes) {
    const base=item.manual||byId.get(item.catalogId);
    const record=HardwareEngine.resolve(item,byId);
    const card=document.createElement('article');card.className='custom-item';card.dataset.component=item.instanceId;
    const title=document.createElement('h4');title.textContent=record.name;
    const actions=document.createElement('div');actions.className='actions component-actions';
    const move=document.createElement('label');
    const destination=document.createElement('select');
    move.append('Move to node',destination);
    for(const node of nodes)destination.add(option(node));
    destination.value=item.node;
    destination.onchange=()=>{
      item.node=destination.value;
      const moved=HardwareEngine.targets(inventory(state)).find(candidate=>candidate.id===state.target?.accelerator);
      if(moved?.device)state.target.node=moved.node.id;
      refresh();
    };
    actions.append(move,button('Duplicate',()=>{
      if(state.items.length>=256){status('A configuration can contain up to 256 component entries.');return;}
      const copy=structuredClone(item);copy.instanceId=crypto.randomUUID();state.items.push(copy);refresh();
    }),button('Remove',()=>{
      state.items=state.items.filter(entry=>entry!==item);
      for(const key of fieldErrors.keys())if(key.startsWith(item.instanceId+':'))fieldErrors.delete(key);
      refresh();
    }));
    const details=document.createElement('details');
    const legend=document.createElement('summary');legend.textContent='Edit component';
    details.append(legend);
    const controls=document.createElement('div');controls.className='controls';
    function inputField(key,label,value,options={}) {
      const {choices,number: numeric=false,required=false,min=0,max,step='any',source}=options;
      const id=item.instanceId+':'+key;
      const field=document.createElement('label');
      const input=document.createElement(choices?'select':'input');
      const hint=document.createElement('small');
      hint.id='field-'+id;
      field.append(label,input,hint);controls.append(field);
      input.dataset.field=key;
      input.setAttribute('aria-describedby',hint.id);
      if(choices)for(const choice of choices)input.add(option(choice));
      else {
        input.type=numeric?'number':'text';input.required=required;
        if(numeric){input.min=min;input.step=step;if(max!=null)input.max=max;}
        else input.maxLength=100;
      }
      input.value=fieldErrors.get(id)?.value??(value??'');
      function describe(error){
        input.setAttribute('aria-invalid',String(!!error));
        hint.classList.toggle('field-error',!!error);
        hint.textContent=error||source?.()||'';
      }
      describe(fieldErrors.get(id)?.message);
      input.oninput=()=>{
        const raw=input.value.trim();
        const error=!input.validity.valid||required&&!raw
          ?numeric?'Enter '+(step===1?'a whole':'a')+' number from '+min+(max?' to '+max:' or higher')+'.':'Enter a value.':'';
        if(error)fieldErrors.set(id,{value:input.value,message:error});
        else {
          fieldErrors.delete(id);
          options.set(numeric?(raw===''?null:Number(raw)):raw);
        }
        describe(error);
        refreshTargets();
      };
      return input;
    }
    inputField('quantity','Quantity',item.quantity,{number:true,required:true,min:1,max:128,step:1,set:value=>{item.quantity=value;}});
    if(item.manual){
      for(const [key,label] of [['name','Name'],['vendor','Manufacturer'],['chip','Chip / processor']])
        inputField(key,label,item.manual[key],{required:key==='name',set:value=>{item.manual[key]=value;if(key==='name')title.textContent=value;}});
      for(const [key,label,choices] of [
        ['kind','Component type',componentKinds],['memoryArchitecture','Memory architecture',memoryKinds],
        ['architecture','CPU architecture',['','arm64','x86-64']]
      ])inputField(key,label,item.manual[key],{choices,set:value=>{item.manual[key]=value;}});
    }
    for(const [key,label,step,max] of numericFields){
      const baseValue=base?.[key];
      const source=()=>Object.hasOwn(item.override,key)?'Override · '+item.override[key]:
        baseValue==null?'Unknown':(item.manual?'Manual · ':'Catalog · ')+baseValue;
      const control=inputField(key,label,item.manual?record[key]:item.override[key],{number:true,step,max,source,set:value=>{
        if(value===null)delete item.override[key];else item.override[key]=value;
      }});
      if(baseValue!=null)control.placeholder=String(baseValue);
      else control.placeholder='Unknown';
    }
    const compute=item.manual?.compute?.[0];
    if(compute) {
      const note=document.createElement('p');note.className='hint';
      note.textContent='Imported compute entry · '+compute.precision+' '+compute.sparsity+' '+compute.tflops+' TFLOP/s. The FP32 override can supply a separate dense peak.';
      details.append(note);
    }
    details.append(controls);card.append(title,actions,details);
    return card;
  }

  function renderCustom(ids) {
    const out=$('customItems');out.replaceChildren();
    const nodes=inventory(state).nodes;
    for(const id of ids){
      const section=document.createElement('section');section.className='builder-node';
      const heading=document.createElement('h4');heading.textContent=id;
      const items=state.items.filter(item=>item.node===id);
      const isCopy=!items.length&&nodes.find(node=>node.id===id)?.members.length;
      const actions=document.createElement('div');actions.className='hardware-actions';
      actions.append(button('Browse components',()=>browseNode(id)),button('Add manual component',()=>addManual(id)));
      if(!items.length&&!isCopy) actions.append(button('Remove empty node',()=>{
        if(state.links.some(link=>link.from===id||link.to===id)){status('Remove connections to this node first.');return;}
        state.nodes=state.nodes.filter(node=>node!==id);refresh();
      }));
      if(isCopy){
        const note=document.createElement('p');note.className='hint';note.textContent='Includes a replica of a system or platform. Edit the source entry to change its quantity.';
        section.append(heading,note,actions);
      } else section.append(heading,actions);
      for(const item of items)section.append(componentEditor(item,ids));
      out.append(section);
    }
    const links=$('linkList');links.replaceChildren();
    for(const link of state.links){
      const row=document.createElement('div');row.className='builder-link';
      const reading=document.createElement('span');
      reading.textContent=(link.scope||'between-nodes')+' · '+link.from+' → '+link.to+' · '+link.type+' · '+
        (link.bandwidthGBs==null?'Unknown bandwidth':link.bandwidthGBs+' GB/s');
      const error=linkIssue(link,ids);
      if(error){const invalid=document.createElement('small');invalid.className='field-error';invalid.textContent=error;reading.append(document.createElement('br'),invalid);}
      row.append(reading,button('Remove connection',()=>{state.links=state.links.filter(entry=>entry!==link);refresh();}));
      links.append(row);
    }
  }
  function fillOptions(element,values,current) {
    element.replaceChildren(...values.map(([value,label])=>option(label,value)));
    if(values.some(([value])=>value===current))element.value=current;
  }
  function refreshTargets() {
    const candidates=HardwareEngine.targets(inventory(state));
    const candidate=selectedCandidate(state,candidates);
    const profile=profileFor(state,candidate);
    if(!profile)state.target=null;
    else state.target={node:profile.targetNode,accelerator:profile.targetId};
    const node=$('targetNode'),accelerator=$('targetAccelerator');
    fillOptions(node,[...new Set(candidates.map(target=>target.node.id))].map(id=>[id,id]),profile?.targetNode);
    fillOptions(accelerator,candidates.filter(target=>target.node.id===profile?.targetNode)
      .map(target=>[target.id,target.label]),profile?.targetId);
    node.disabled=accelerator.disabled=!profile;
    $('draftTargetSummary').textContent=profile?profile.targetNode+' · '+profile.targetLabel+' · '+
      (profile.mode==='unified'?'Shared memory '+nominal(profile.ram==null?null:profile.ram*GiB/1e9):
        'Host RAM '+nominal(profile.ram==null?null:profile.ram*GiB/1e9)+
        (profile.mode==='dedicated'?' · Per-accelerator memory '+nominal(profile.vram==null?null:profile.vram*GiB/1e9):'')):
      'Add a component to choose an estimation target.';
    const knownNodes=nodeIds();
    $('applyHardware').disabled=!profile||fieldErrors.size>0||state.links.some(link=>linkIssue(link,knownNodes));
  }
  function selectTarget(node,id) {
    const choices=HardwareEngine.targets(inventory(state)).filter(target=>target.node.id===node);
    const candidate=choices.find(target=>target.id===id)||choices.find(target=>target.device)||choices[0];
    if(candidate)state.target={node,accelerator:candidate.id};
    refreshTargets();
  }
  function summary(){
    const el=$('hardwareSummary');el.replaceChildren();
    if(!selectedHardware)return;
    const agg=inventory(activeState), profile=selectedHardware;
    function group(title,description){
      const heading=document.createElement('h3'),paragraph=document.createElement('p');
      heading.textContent=title;paragraph.textContent=description;el.append(heading,paragraph);
    }
    group('Estimation target',profile.targetNode+' · '+profile.targetLabel+' · '+profile.cpu+'. '+
      (profile.mode==='unified'?'Shared memory ':'Host RAM ')+
      (profile.ram==null?'Unknown':gib(profile.ram)+' · '+profile.ramSource)+
      (profile.mode==='dedicated'?' · Per-accelerator memory '+(profile.vram==null?'Unknown':gib(profile.vram)+' · '+profile.vramSource):''));
    group('Whole-build inventory',agg.nodeCount+' nodes and '+agg.deviceCount+' documented accelerators. '+
      'Installed host RAM '+nominal(agg.physicalHostGB)+' · unified RAM '+nominal(agg.physicalUnifiedGB)+
      ' · total discrete device memory '+nominal(agg.dedicatedAggregateGB)+'. '+
      activeState.items.map(item=>item.quantity+' × '+(HardwareEngine.resolve(item,byId)?.name||item.name)).join(' · '));
    group('Memory limits','Only the selected accelerator and its host are evaluated. Discrete VRAM is per accelerator. Shared RAM is one pool. '+agg.warnings.join(' '));
  }
  function refresh(){
    refreshTargets();
    const ids=nodeIds();
    renderCustom(ids);
    const nodes=ids.map(id=>[id,id]);
    for(const id of ['linkFrom','linkTo'])fillOptions($(id),nodes,$(id).value);
    $('backToDraft').textContent='Back to draft ('+state.items.length+' entries)';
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
    $('hardwareQuantity').closest('label').hidden=!builder;
    $('catalogPanel').setAttribute('aria-label',builder?'Catalog components for '+browseDestination:'Hardware catalog');
    refresh();
    if(catalogVisible)cascade();
  }
  const activeKey='inferbench.hardware.active.v1';
  function applyConfiguration(){
    refreshTargets();
    if($('applyHardware').disabled)return;
    const profile=profileFor(state);
    Object.assign(activeState,structuredClone(state));
    state=activeState;
    if(JSON.stringify(profile)!==JSON.stringify(selectedHardware))setSelectedHardware(profile);
    summary();
    try{localStorage.setItem(activeKey,JSON.stringify(safePayload()));}catch{}
    $('hardwareDialog').close('apply');
  }
  function openPicker(edit){
    state=structuredClone(activeState);
    fieldErrors.clear();
    $('linkError').textContent='';
    status('');
    showPickerPanel(edit,!edit);
    $('hardwareDialog').showModal();
    (edit?$('tabCustom'):$('hardwareSearch')).focus();
  }
  $('hardwareOpen').onclick=()=>openPicker(false);
  $('hardwareSelectNew').onclick=()=>openPicker(true);
  $('applyHardware').onclick=applyConfiguration;
  $('hardwareDialog').addEventListener('close',()=>{
    if(!$('hardwareDialog').open)state=activeState;
  });
  $('hardwareSummaryOpen').onclick=()=>{$('hardwareSummaryDialog').showModal();summary();};
  $('filtersOpen').onclick=()=>{const filters=$('hardwareFilters');filters.hidden=!filters.hidden;$('filtersOpen').setAttribute('aria-expanded',String(!filters.hidden));};
  $('tabCatalog').onclick=()=>showPickerPanel(false,true);
  $('tabCustom').onclick=()=>{
    if(!nodeIds().length) state.nodes.push('node-1');
    showPickerPanel(true,false);
  };
  function browseNode(node) {
    browseDestination=node;status('Adding catalog components to '+node+'.');
    showPickerPanel(true,true);$('hardwareSearch').focus();
  }
  function addManual(node){
    if(state.items.length>=256){status('A configuration can contain up to 256 component entries.');return;}
    const item=HardwareEngine.createItem(null,1,node);
    state.items.push(item);refresh();
    const editor=$('customItems').querySelector('[data-component="'+item.instanceId+'"] details');
    editor.open=true;editor.querySelector('[data-field="name"]').focus();
  }
  $('backToDraft').onclick=()=>{showPickerPanel(true,false);$('tabCustom').focus();};
  $('addHardwareNode').onclick=()=>{
    if(nodeIds().length>=256){status('A configuration can contain up to 256 explicit nodes.');return;}
    let ordinal=1;
    const existing=new Set(nodeIds());
    while(existing.has('node-'+ordinal))ordinal++;
    state.nodes.push('node-'+ordinal);refresh();
  };
  $('targetNode').onchange=()=>selectTarget($('targetNode').value,null);
  $('targetAccelerator').onchange=()=>selectTarget($('targetNode').value,$('targetAccelerator').value);
  $('duplicateHardware').onclick=()=>{
    if(state.items.length*2>256){status('A configuration can contain up to 256 component entries.');return;}
    const existing=new Set(nodeIds()),copies=new Map(),newNodes=[];
    for(const item of state.items) if(!copies.has(item.node)){
      let suffix=1;
      while(existing.has('node-copy-'+suffix))suffix++;
      const id='node-copy-'+suffix;
      copies.set(item.node,id);existing.add(id);newNodes.push(id);
    }
    state.nodes.push(...newNodes);
    state.items.push(...state.items.map(item=>({...structuredClone(item),instanceId:crypto.randomUUID(),node:copies.get(item.node)})));
    refresh();
  };
  function linkIssue(link,nodes=nodeIds()) {
    if(!nodes.includes(link.from)||!nodes.includes(link.to))return 'Select existing endpoints.';
    const scope=link.scope||'between-nodes';
    if(!['within-node','between-nodes','rack'].includes(scope))return 'Choose a supported connection level.';
    if(scope==='within-node'&&link.from!==link.to)return 'Within-node links need the same node at both ends.';
    if(scope!=='within-node'&&link.from===link.to)return 'Choose two different nodes for this connection.';
    if(link.bandwidthGBs!=null&&(!Number.isFinite(link.bandwidthGBs)||link.bandwidthGBs<=0))
      return 'Enter a positive bandwidth or leave it blank.';
    return '';
  }
  $('addLink').onclick=()=>{
    const bandwidth=$('linkBandwidth');
    const link={from:$('linkFrom').value,to:$('linkTo').value,scope:$('linkScope').value,
      type:$('linkType').value,bandwidthGBs:bandwidth.value===''?null:Number(bandwidth.value)};
    const error=!bandwidth.validity.valid?'Enter a positive bandwidth or leave it blank.':
      linkIssue(link)||(state.links.length>=256?'A configuration can contain up to 256 connections.':'');
    $('linkError').textContent=error;
    bandwidth.setAttribute('aria-invalid',String(!bandwidth.validity.valid||link.bandwidthGBs===0));
    if(error)return;
    state.links.push(link);bandwidth.value='';refresh();
  };
  const storageKey='inferbench.hardware.saved.v1';
  function safePayload(){return {version:1,items:state.items,links:state.links,nodes:state.nodes,target:state.target};}
  function loadPayload(value){
    const validId=id=>typeof id==='string'&&!!id.trim()&&id.length<=100;
    if(value?.version!==1||!Array.isArray(value.items)||!Array.isArray(value.links)||
      value.items.length>256||value.links.length>256||value.nodes!=null&&
      (!Array.isArray(value.nodes)||value.nodes.length>256||!value.nodes.every(validId)))
      throw new Error('Invalid configuration format.');
    const seen=new Set();
    function checkNumbers(record){
      for(const [key,label,integer,max] of numericFields){
        const number=record?.[key];
        if(number!=null&&(!Number.isFinite(number)||number<0||integer&&!Number.isInteger(number)||max&&number>max))
          throw new Error('Invalid '+label+'.');
      }
    }
    const items=structuredClone(value.items);
    for(const item of items){
      const quantity=Number(item?.quantity);
      if(!item||!validId(item.instanceId)||seen.has(item.instanceId)||!validId(item.node)||
        !Number.isInteger(quantity)||quantity<1||quantity>128||(!item.manual&&!byId.has(item.catalogId)))
        throw new Error('Invalid, duplicate, or unavailable hardware item.');
      if(item.manual){
        if(typeof item.manual!=='object'||Array.isArray(item.manual))throw new Error('Invalid manual component.');
        item.manual.name=validId(item.manual.name)?item.manual.name:'Manual hardware';
        item.manual.kind??='component';
        if(!componentKinds.includes(item.manual.kind)||
          item.manual.compute!=null&&!Array.isArray(item.manual.compute))
          throw new Error('Invalid component type or compute specifications.');
      }
      checkNumbers(item.override);checkNumbers(item.manual);
      seen.add(item.instanceId);
    }
    for(const link of value.links)
      if(!link||!validId(link.from)||!validId(link.to)||!validId(link.type)||
        link.bandwidthGBs!=null&&(!Number.isFinite(link.bandwidthGBs)||link.bandwidthGBs<0))
        throw new Error('Invalid connection.');
    const legacyNodes=value.nodes==null?value.links.flatMap(link=>[link.from,link.to]):[];
    Object.assign(state,structuredClone({items,links:value.links,
      nodes:[...new Set(value.nodes??legacyNodes)],target:value.target??null}));
    fieldErrors.clear();refresh();
  }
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
      if(localStorage.getItem('inferbench.hardware.mode')==='selected')setSelectedHardware(profileFor(activeState));
    }
  }catch{status('Active configuration could not be restored.');}
  updateInputs();
})();
