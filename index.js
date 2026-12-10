const $ = id => document.getElementById(id);
const GiB = 2 ** 30, MiB = 2 ** 20;
const knownRam = Number(navigator.deviceMemory) || 0;
const logical = Number(navigator.hardwareConcurrency) || 1;
const workerCount = Math.min(8, Math.max(1, logical));
const detected = {arch:'', topology:'', renderer:'', adapter:null, vram:0};
const editedCapacity = new Set();
const measured = {cpu:{}, gpu:{}};
const names = ['Unlikely Fit', 'Possible Fit', 'Uncertain Fit', 'Likely Fit'];
const benchmarkNames = ['Insufficient Memory','Partial GPU Fit','Undetermined','Full GPU Fit','Not Benchmarked','CPU-only Fit'];
const hardwareFields = ['arch','topology','ram','vram','freeVram','availableRam','nativeLimit'];
let selectedHardware = null, autoHardwareInputs = null, detectionVersion = 0;
const memorySources = {};
let importedGpus = [], importedAt = ''; 
const stages = {matmul:'FP32 matrix multiplication', attention:'Causal attention', decode:'Packed Q4 matrix–vector', copy:'Streaming memory copy'};
const workload = Object.keys(stages);
const tracking = {cpu:false, gpu:false, bytes:0, peak:0, cursor:0, cpuTime:0, gpuTime:0, interval:0, points:[]};
let current = null, assessed = false, localMeasuredAt = null, localSnapshot = null;
const simulationEngine = createSimulationEngine(simulationCalibration);
let simulationResult = null;
let graphPaused = false, graphResetAt = 0, frozenTrace = null;
const visibleSeries = {cpu:true,gpu:true,mem:true};
let localMemoryScale={unit:'MiB',maxMiB:160};
const liveMemoryFloorGiB=1.6;
function prepareLocalMemoryAxis() {
  const unit=$('memoryUnit').value;
  const step=unit==='GiB'?.4*1024:32;
  const floor=unit==='GiB'?liveMemoryFloorGiB*1024:160;
  localMemoryScale={unit,maxMiB:Math.max(floor,Math.ceil(tracking.peak/MiB*1.15/step)*step)};
}

const metricSpec = [
  ['matmul','FP32 matmul','GFLOP/s'],['attention','Causal attention','queries/s'],
  ['decode','Q4 decode','Gweights/s'],['copy','Memory copy','GB/s']
];
for(const [stage,label,unit] of metricSpec){
  const box=document.createElement('div');box.className='metric';
  const title=document.createElement('small');title.textContent=label+' · '+unit;
  box.append(title);
  for(const [device,name] of [['cpu','CPU workers'],['gpu','WebGPU adapter']]){
    const reading=document.createElement('div');reading.className='metric-reading';
    const caption=document.createElement('small');caption.textContent=name;
    const value=document.createElement('b');value.id=device+'-'+stage;value.textContent='—';
    reading.append(caption,value);
    box.append(reading);
  }
  const ratio=document.createElement('small');ratio.id='speedup-'+stage;ratio.hidden=true;
  box.append(ratio);
  $('metrics').append(box);
}
for (let i = names.length - 1; i >= 0; i--) $('filter').add(new Option(names[i], i));
for(const [index,label] of benchmarkNames.entries()) $('benchmarkFilter').add(new Option(label,index));
const quantizations=[...new Set(catalog.map(entry=>entry[2]))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
for(const quant of quantizations) $('quantizationFilter').add(new Option(quant));
for (const [name,tag,quant] of catalog) $('chartBuild').add(new Option(name+' · '+quant+' ('+tag+')',tag));
$('traceUnit').append(new Option('Activity %','percent'),new Option('Activity 0–1','fraction'));
$('memoryUnit').append(new Option('MiB'),new Option('GiB'));

const number = (value, digits=1) => value.toLocaleString(undefined,{maximumFractionDigits:digits});
function updateMetrics() {
  for (const [stage,,unit] of metricSpec) {
    for (const device of ['cpu','gpu']) {
      const value=measured[device][stage];
      $(device+'-'+stage).textContent=Number.isFinite(value)&&value>0?number(value,value<10?2:1)+' '+unit:'—';
    }
    const c=measured.cpu[stage],g=measured.gpu[stage];
    $('speedup-'+stage).hidden=!(c>0&&g>0);
    if(c>0&&g>0) $('speedup-'+stage).textContent='GPU speedup '+number(g/c,2)+'×';
  }
  $('measurementTime').textContent=localMeasuredAt?'Last completed measurement · '+localMeasuredAt.toLocaleString():'';
  $('gpuAvailability').textContent=!detected.adapter?'WebGPU unavailable here. CPU benchmark available.':
    localMeasuredAt&&workload.some(kind=>!measured.gpu[kind])?'Some WebGPU results are unavailable in this browser.':'';
}
function setPhase(device, value) {
  integrate(performance.now());
  tracking[device] = value;
}
function integrate(now) {
  const delta = now - tracking.cursor;
  if (tracking.cpu) tracking.cpuTime += delta;
  if (tracking.gpu) tracking.gpuTime += delta;
  tracking.cursor = now;
}
function setBytes(bytes) {
  tracking.bytes = bytes;
  tracking.peak = Math.max(tracking.peak, bytes);
}
function sample() {
  const now=performance.now(),delta=Math.max(1,now-tracking.interval);
  integrate(now);
  const point={time:now,cpu:Math.min(1,tracking.cpuTime/delta),gpu:Math.min(1,tracking.gpuTime/delta),mem:tracking.bytes/MiB};
  tracking.points.push(point);
  if(current?.trace&&!current.signal.aborted) current.trace.push(point);
  tracking.points=tracking.points.filter(point=>now-point.time<=120500&&point.time>=graphResetAt);
  tracking.interval=now;tracking.cpuTime=tracking.gpuTime=0;
  const heap=performance.memory?.usedJSHeapSize;
  $('alloc').textContent='App tensor buffers '+number(tracking.bytes/MiB)+' MiB · peak '+number(tracking.peak/MiB)+' MiB'+
    ' · JS heap '+(Number.isFinite(heap)?'≈ '+number(heap/MiB)+' MiB':'unavailable');
  drawTrace();
}
const simulationViews = {
  memory:['Memory demand','GiB',['memory']],
  headroom:['Full-GPU headroom','GiB',['headroom']],
  split:['Partial-offload headroom','GiB',['gpuSplitHeadroom','hostSplitHeadroom']],
  prompt:['Prefill speed','tok/s',['prompt']],
  decode:['Decode speed','tok/s',['decode']],
  latency:['Decode latency','ms/token',['latency']],
  fit:['Fit probability','%',['full','partial','cpu']]
};
const seriesNames={gpuSplitHeadroom:'GPU placement headroom',hostSplitHeadroom:'Host headroom',
  full:'Full GPU',partial:'Partial offload',cpu:'CPU only'};
const chartColors=['#37e0bd','#ffb45c','#b8a2ff'];
const chartDashes=[[],[5,4],[2,3]];
function simulationViewSpec(view) {
  return view==='headroom'&&selectedHardware?.mode==='cpu'
    ?['CPU headroom','GiB',['headroom']]:simulationViews[view];
}
function chartInterval(row,key) {
  if(['full','partial','cpu'].includes(key)){
    const ci=row[{full:'fullCI',partial:'splitCI',cpu:'cpuCI'}[key]];
    return ci&&Number.isFinite(row[key])?[ci[0],row[key],ci[1]].map(value=>value*100):[null,null,null];
  }
  return key==='latency'?row[key].map(value=>value===null?null:value*1000):row[key];
}
function renderWorkloadChart() {
  const canvas=$('workloadChart'),w=canvas.clientWidth,h=canvas.clientHeight;
  const result=simulationResult;
  if(!w||!h||!result||result.build!==$('chartBuild').value)return;
  const dpr=Math.min(devicePixelRatio||1,2);
  const width=Math.round(w*dpr),height=Math.round(h*dpr);
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const view=$('simulationView').value;
  const [title,unit,keys]=simulationViewSpec(view);
  const left=46,right=w-15,top=30,bottom=h-27,rows=result.contexts;
  const values=rows.flatMap(row=>keys.flatMap(key=>chartInterval(row,key))).filter(Number.isFinite);
  result.axes??=new Map();
  if(!result.axes.has(view))result.axes.set(view,{
    lo:Math.min(0,...values),
    hi:unit==='%'?100:Math.max(unit==='GiB'?liveMemoryFloorGiB:.01,...values)
  });
  const {lo,hi}=result.axes.get(view);
  const span=Math.log2(rows.at(-1).context/rows[0].context);
  const x=context=>left+Math.log2(context/rows[0].context)/span*(right-left);
  const y=value=>bottom-(value-lo)/(hi-lo)*(bottom-top);
  ctx.font='11px system-ui';ctx.lineWidth=1;
  for(let i=0;i<=4;i++){
    const value=lo+(hi-lo)*i/4, py=y(value);
    ctx.strokeStyle='#345057';ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();
    ctx.fillStyle='#aec9cf';ctx.textAlign='right';ctx.fillText(number(value,1),left-5,py+3);
  }
  ctx.textAlign='left';ctx.fillText(title+' ('+unit+')',left,15);
  for(const row of rows){
    ctx.textAlign='center';ctx.fillText(row.context>=1024?(row.context/1024)+'k':row.context,x(row.context),h-8);
  }
  const selected=Number($('context').value);
  ctx.setLineDash([2,4]);ctx.strokeStyle='#b5c1c5';
  ctx.beginPath();ctx.moveTo(x(selected),top);ctx.lineTo(x(selected),bottom);ctx.stroke();
  keys.forEach((key,index)=>{
    const color=chartColors[index];
    const segments=[[]];
    for(const row of rows){
      const interval=chartInterval(row,key);
      if(interval.every(Number.isFinite)) segments.at(-1).push([x(row.context),interval]);
      else if(segments.at(-1).length) segments.push([]);
    }
    for(const points of segments.filter(segment=>segment.length)){
      ctx.setLineDash([]);
      ctx.beginPath();
      points.forEach(([px,interval],i)=>i?ctx.lineTo(px,y(interval[2])):ctx.moveTo(px,y(interval[2])));
      for(const [px,interval] of points.slice().reverse())ctx.lineTo(px,y(interval[0]));
      ctx.closePath();ctx.fillStyle=color+'35';ctx.fill();
      ctx.setLineDash(chartDashes[index]);ctx.strokeStyle=color;
      ctx.beginPath();
      points.forEach(([px,interval],i)=>i?ctx.lineTo(px,y(interval[1])):ctx.moveTo(px,y(interval[1])));
      ctx.stroke();
      for(const [px,interval] of points){
        ctx.fillStyle=color;ctx.fillRect(px-2,y(interval[1])-2,4,4);
      }
    }
  });
  ctx.setLineDash([]);
  for(const sampled of result.liveFrame??[]){
    keys.forEach((key,index)=>{
      const raw=sampled[key];
      if(!Number.isFinite(raw))return;
      const value=key==='latency'?raw*1000:raw;
      const px=x(sampled.context),py=y(Math.min(hi,Math.max(lo,value)));
      ctx.fillStyle=chartColors[index];
      ctx.strokeStyle='#fff';ctx.lineWidth=1;
      ctx.beginPath();ctx.arc(px,py,3.8,0,2*Math.PI);ctx.fill();ctx.stroke();
    });
  }
  const labels=keys.map((key,i)=>['Solid','Dashed','Dotted'][i]+' '+
    (key==='hostSplitHeadroom'&&result.shared?'shared pool headroom':seriesNames[key]||title.toLowerCase()));
  $('simulationLegend').textContent=labels.join(' · ')+
    (unit==='%'?' · Shaded 95% probability sampling intervals':' · Shaded central 90% prediction intervals')+
    ' · Vertical marker at '+number(selected,0)+' tokens.'+
    (result.liveFrame?' · Dots are fresh draws. Axis limits are fixed during playback.':'')+
    (['prompt','decode','latency'].includes(keys[0])?' Conditional on successful placements with estimable speed.':'')+
    (values.length?'':' Values unavailable for this scenario.');
}
function renderSimulationData(result) {
  const fragment=document.createDocumentFragment();
  const [title,unit,keys]=simulationViewSpec($('simulationView').value);
  for(const row of result.contexts){
    const line=document.createElement('p');
    line.textContent=number(row.context,0)+' tokens. '+keys.map(key=>{
      const [lo,mid,hi]=chartInterval(row,key);
      const label=key==='hostSplitHeadroom'&&result.shared?'Shared pool headroom':seriesNames[key]||title;
      return label+' '+(Number.isFinite(mid)?number(mid,2)+' '+unit+' ('+number(lo,2)+'–'+number(hi,2)+')':'Unavailable');
    }).join(' · ');
    fragment.append(line);
  }
  $('simulationData').replaceChildren(fragment);
}
async function replaySimulation() {
  const result=simulationResult;
  if(!result||result.build!==$('chartBuild').value)return;
  $('replaySimulation').disabled=true;
  $('simulationView').disabled=true;
  const replaySeed=crypto.getRandomValues(new Uint32Array(1))[0];
  const sampler=simulationEngine.workloadSampler({...result.workloadInput,seed:replaySeed});
  const started=performance.now();
  try {
    while(simulationResult===result&&$('chartBuild').value===result.build&&performance.now()-started<10000){
      result.liveFrame=sampler.step(1).frame;
      const draw=result.liveFrame.find(point=>point.context===result.workloadInput.config.tokens);
      if(!draw)break;
      const placement={full:'Full GPU',split:'Partial offload',cpu:'CPU only',fail:'Insufficient memory',unknown:'Undetermined'};
      $('replayReading').textContent=placement[draw.placement]+' · '+gib(draw.memory)+' demand · '+
        (Number.isFinite(draw.decode)?number(draw.decode,1)+' tok/s decode':'Decode speed unavailable');
      renderWorkloadChart();
      await new Promise(resolve=>setTimeout(resolve,200));
    }
  } finally {
    delete result.liveFrame;
    $('replaySimulation').disabled=false;
    $('simulationView').disabled=false;
    $('replayReading').textContent='';
    renderWorkloadChart();
  }
}
function drawTrace() {
  if(selectedHardware){renderWorkloadChart();return;}
  const canvas=$('trace'),w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const dpr=Math.min(devicePixelRatio||1,2),width=Math.round(w*dpr),height=Math.round(h*dpr);
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const left=42,right=w-14,top=25,bottom=h-23,span=Number($('traceWindow').value)*1000;
  const laneGap=28,middle=top+(bottom-top-laneGap)/2,memoryTop=middle+laneGap;
  const end=frozenTrace?.time??(current?performance.now():tracking.points.at(-1)?.time??performance.now());
  const samples=(frozenTrace?.points??tracking.points).filter(p=>p.time>=end-span);
  const maxMem=localMemoryScale.maxMiB;
  const percent=$('traceUnit').value==='percent',memGiB=localMemoryScale.unit==='GiB';
  ctx.font='11px system-ui';ctx.lineWidth=1;
  for(let i=0;i<=2;i++){
    const activityY=middle-(middle-top)*i/2, memoryY=bottom-(bottom-memoryTop)*i/2;
    for(const py of [activityY,memoryY]){
      ctx.strokeStyle='#345057';ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();
    }
    ctx.fillStyle='#aec9cf';ctx.textAlign='right';ctx.fillText(percent?`${i*50}%`:(i/2).toFixed(2),left-6,activityY+3);
    ctx.fillText(number(maxMem*i/2/(memGiB?1024:1),memGiB?2:0),left-6,memoryY+3);
  }
  ctx.fillStyle='#c3dce0';ctx.textAlign='left';ctx.fillText(percent?'Activity %':'Activity 0–1',left,15);
  ctx.fillText('App tensor buffers ('+(memGiB?'GiB':'MiB')+')',left,memoryTop-8);
  for(let i=0;i<=4;i++){const x=left+(right-left)*i/4;ctx.strokeStyle='#29434a';ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();ctx.fillStyle='#a9c7cc';ctx.textAlign='center';ctx.fillText('-'+Math.round(span/1000*(1-i/4))+'s',x,h-8);}
  const x=p=>left+(p.time-(end-span))*(right-left)/span;
  const series=[['cpu','#ab91ff',p=>p.cpu],['gpu','#37e0bd',p=>p.gpu],['mem','#ffb45c',p=>p.mem/maxMem]];
  for(const [key,color,value] of series){
    if(!visibleSeries[key])continue;
    const laneBottom=key==='mem'?bottom:middle,laneTop=key==='mem'?memoryTop:top;
    const segments=[[]];
    for(const point of samples){
      if(point[key]===null){if(segments.at(-1).length)segments.push([]);}
      else segments.at(-1).push(point);
    }
    for(const segment of segments.filter(points=>points.length)){
      const line=()=>segment.forEach((p,i)=>{
        const y=laneBottom-Math.min(1,value(p))*(laneBottom-laneTop);
        if(i)ctx.lineTo(x(p),y);else ctx.moveTo(x(p),y);
      });
      ctx.beginPath();line();
      ctx.lineTo(x(segment.at(-1)),laneBottom);ctx.lineTo(x(segment[0]),laneBottom);ctx.closePath();ctx.fillStyle=color+'28';ctx.fill();
      ctx.setLineDash(key==='gpu'?[5,4]:key==='mem'?[2,3]:[]);
      ctx.beginPath();line();ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.stroke();ctx.setLineDash([]);
    }
  }
  $('traceScale').textContent='Activity above · app tensor buffers below · last '+span/1000+' s';
  const last=samples.at(-1);
  $('localChartValues').textContent=last?
    'CPU worker activity '+number(last.cpu*100,0)+'% · GPU command activity '+number(last.gpu*100,0)+
    '% · App tensor buffers '+number(last.mem,1)+' MiB':'Waiting for chart samples.';
  canvas._plot={left,right,top,bottom,span,end,samples,maxMem};
}
$('trace').addEventListener('pointermove',event=>{
  const canvas=$('trace');
  const p=canvas._plot;if(!p?.samples.length)return;
  const bounds=canvas.getBoundingClientRect(),x=event.clientX-bounds.left;
  if(x<p.left||x>p.right){$('traceTooltip').hidden=true;return;}
  const time=p.end-p.span+(x-p.left)/(p.right-p.left)*p.span;
  const point=p.samples.reduce((best,candidate)=>Math.abs(candidate.time-time)<Math.abs(best.time-time)?candidate:best);
  const memory=localMemoryScale.unit==='GiB'?number(point.mem/1024,3)+' GiB':number(point.mem,1)+' MiB';
  const activity=value=>value===null?'unavailable':number(value*100,0)+'%';
  $('traceTooltip').textContent='CPU '+activity(point.cpu)+' · GPU '+activity(point.gpu)+' · memory '+memory;
  $('traceTooltip').style.left=Math.max(0,Math.min(x+12,bounds.width-260))+'px';$('traceTooltip').style.top='26px';$('traceTooltip').hidden=false;
});
$('trace').addEventListener('pointerleave',()=>$('traceTooltip').hidden=true);
for(const id of ['traceWindow','traceUnit'])$(id).addEventListener('change',drawTrace);
$('memoryUnit').addEventListener('change',()=>{
  if(!current||current.simulated)prepareLocalMemoryAxis();
  drawTrace();
});
$('traceSettings').addEventListener('click',()=>$('traceSettingsDialog').showModal());
$('traceLegend').addEventListener('click',event=>{const button=event.target.closest('[data-series]');if(!button)return;const key=button.dataset.series;visibleSeries[key]=!visibleSeries[key];button.setAttribute('aria-pressed',String(visibleSeries[key]));drawTrace();});
$('pause').addEventListener('click',()=>{
  graphPaused=!graphPaused;
  frozenTrace=graphPaused?{time:tracking.points.at(-1)?.time??performance.now(),points:tracking.points.slice()}:null;
  $('pause').textContent=graphPaused?'Resume view':'Freeze view';
  $('pause').setAttribute('aria-pressed',String(graphPaused));
  drawTrace();
});
function clearLocalTrace() {
  tracking.points=[];tracking.peak=0;graphResetAt=performance.now();
  graphPaused=false;frozenTrace=null;
  $('pause').textContent='Freeze view';
  $('pause').setAttribute('aria-pressed','false');
}
$('resetGraph').addEventListener('click',()=>{clearLocalTrace();drawTrace();});
$('simulationView').addEventListener('change',()=>{
  if(simulationResult){renderWorkloadChart();renderSimulationData(simulationResult);}
});
$('replaySimulation').addEventListener('click',replaySimulation);
$('chartBuild').addEventListener('change',()=>{
  refreshDiagnostics();
  if(simulationResult) $('stage').textContent='Chart build changed. Run a simulation to refresh the context chart.';
});
let lastFrame=0;
function animateTrace(now){
  if(current && !graphPaused && now-lastFrame>=33){drawTrace();lastFrame=now;}
  requestAnimationFrame(animateTrace);
}
requestAnimationFrame(animateTrace);
window.addEventListener('resize', drawTrace);

function deadline(promise, ms, message) {
  let timer;
  return Promise.race([promise,new Promise((_,reject) => {
    timer = setTimeout(() => reject(new Error(message)),ms);
  })]).finally(() => clearTimeout(timer));
}
function webglRenderer() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    if (!gl) return '';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return renderer || '';
  } catch { return ''; }
}
function softwareRenderer(renderer) {
  return /swiftshader|llvmpipe|software|microsoft basic render|warp/i.test(renderer);
}
function deviceLocalMemory(info) {
  const deviceLocal = globalThis.GPUHeapProperty?.DEVICE_LOCAL;
  if (!deviceLocal || !Array.isArray(info.memoryHeaps)) return 0;
  const bytes = info.memoryHeaps.reduce((total, heap) => {
    const size = Number(heap?.size);
    if ((Number(heap?.properties) & deviceLocal) && Number.isSafeInteger(size) && size > 0) return total + size;
    return total;
  }, 0);
  return Number.isSafeInteger(bytes) && bytes >= GiB / 4 && bytes <= 2048 * GiB ? bytes / GiB : 0;
}
async function detect() {
  const version=++detectionVersion;
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const ua = navigator.userAgent || '';
  const hintPromise = navigator.userAgentData?.getHighEntropyValues?.(['architecture','bitness','formFactors']).catch(() => ({}));
  const adapterPromise = navigator.gpu?.requestAdapter({powerPreference:'high-performance'}).catch(() => null);
  const [hint, adapter] = await Promise.all([
    deadline(Promise.resolve(hintPromise),1200,'CPU detection timed out.').catch(() => ({})),
    deadline(Promise.resolve(adapterPromise),2500,'GPU detection timed out.').catch(() => null)
  ]);
  if(selectedHardware||version!==detectionVersion) return;
  const info = adapter?.info || {};
  const adapterType = (info.type || '').toLowerCase();
  const description = info.description || [info.vendor,info.architecture].filter(Boolean).join(' ');
  const fallback = !description || /^intel( |$)|^amd( |$)|^apple$|^unknown$/i.test(description) ? webglRenderer() : '';
  const renderer = description || fallback;
  const identity = [description,fallback].filter(Boolean).join(' · ');
  const match = lookupGpu(description,info.device,info.vendor);
  const gpuMatch = match.capacities.length ? match : lookupGpu(fallback || webglRenderer());
  detected.modelVram=gpuMatch.capacities.length===1?gpuMatch.capacities[0]:null;
  $('gpuCandidates').replaceChildren(new Option(gpuMatch.capacities.length > 1 ? 'Select capacity: ' + gpuMatch.capacities.join(' / ') + ' GiB' : 'GPU model capacity', ''));
  for (const value of gpuMatch.capacities) $('gpuCandidates').add(new Option(value + ' GiB',value));
  if (gpuMatch.capacities.length === 1) assignMemory('vram',gpuMatch.capacities[0],'Estimated from GPU model');
  const fallbackAdapter = info.isFallbackAdapter || adapter?.isFallbackAdapter || adapterType === 'cpu' ||
    softwareRenderer(description || fallback);
  const explicitApple = /apple\s+m[1-9]|apple\s+a[1-9]|apple.*(?:agx|m[1-9])|(?:^| )apple(?:\s+common)?[ -][1-9]/i.test(identity);
  const appleMobile = /iPhone|iPad/i.test(platform + ' ' + ua);
  const appleVendor = /^apple\b/i.test(description) || explicitApple;
  const appleSoC = explicitApple || appleMobile || (/mac/i.test(platform) && appleVendor && !/x86/i.test(hint?.architecture || ''));
  const raw = hint?.architecture || '';
  const rawArch = /arm|aarch/i.test(raw) ? 'arm' : /x86|amd64/i.test(raw) ? 'x86' : raw ? 'other' : '';
  const uaArch = /arm64|aarch64/i.test(ua) ? 'arm' :
    !/mac/i.test(platform) && /x86_64|Win64|WOW64|i[3-6]86|x86/i.test(ua) ? 'x86' : '';
  detected.arch = appleSoC ? 'arm' : rawArch || uaArch;
  detected.archConfidence = rawArch && !appleSoC ? 'browser hint' : 'inferred';
  const discreteAdapter = /^discrete(?:[ -]gpu)?$/.test(adapterType);
  const integratedAdapter = /^integrated(?:[ -]gpu)?$/.test(adapterType);
  detected.topology = '';
  if (appleSoC) detected.topology = 'unified';
  else if (!fallbackAdapter) {
    if (discreteAdapter || (!integratedAdapter && /nvidia|geforce|radeon rx [456789][0-9]{3}|radeon pro w[0-9]|arc [ab][0-9]{3}/i.test(identity))) detected.topology = 'dedicated';
    else if (integratedAdapter || /intel.*(uhd|iris|hd graphics)|radeon [678][0-9]0m|adreno|mali|powervr/i.test(identity)) detected.topology = 'integrated';
  }
  // A device-local heap on an integrated GPU can be system RAM. Require the adapter's reported type.
  detected.vram = !fallbackAdapter && discreteAdapter && detected.topology === 'dedicated' ? deviceLocalMemory(info) : 0;
  if (detected.vram) assignMemory('vram',detected.vram,'Reported device-local GPU heap');
  detected.renderer = identity;
  detected.runtimeIdentity = fallbackAdapter ? '' : [identity,gpuMatch.model].filter(Boolean).join(' ');
  detected.adapter = fallbackAdapter ? null : adapter || null;
  const cpuLabel = {x86:'x86' + (hint?.bitness === '64' || /x86_64|Win64|WOW64/.test(ua) ? '-64' : ''),arm:'ARM',other:raw}[detected.arch] || 'Architecture unavailable';
  detected.cpuLabel = cpuLabel + (detected.arch ? ' (' + detected.archConfidence + ')' : '') + ' · ' + logical + ' browser threads';
  detected.gpuLabel = gpuMatch.model || renderer.match(/Apple M\d+(?:\s+(?:Pro|Max|Ultra))?/i)?.[0] ||
    (renderer&&!fallbackAdapter?'GPU detected':adapter?'Adapter identity hidden':'GPU identity unavailable');
  if(!current){
    $('run').disabled = false;
    $('state').textContent = 'Ready';
    $('stage').textContent = 'Ready to measure the local browser.';
  }
  updateInputs();
  drawTrace();
}

function makeAbortError() { return new DOMException('Benchmark stopped.','AbortError'); }
function active(run) {
  if (run.signal.aborted) throw makeAbortError();
}
function workerMessage(worker, run, action) {
  return new Promise((resolve,reject) => {
    let timer;
    function finish(error, value) {
      clearTimeout(timer);
      run.signal.removeEventListener('abort', abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      if (error) reject(error); else resolve(value);
    }
    function abort() { finish(makeAbortError()); }
    if (run.signal.aborted) { abort(); return; }
    run.signal.addEventListener('abort',abort,{once:true});
    worker.onmessage = ({data}) => data.type === 'error' ? finish(new Error(data.message)) : finish(null,data);
    worker.onerror = event => finish(new Error(event.message || 'CPU worker failed.'));
    worker.onmessageerror = () => finish(new Error('CPU worker sent an unreadable result.'));
    timer = setTimeout(() => finish(new Error('CPU workload timed out.')),12000);
    try { action(); } catch (error) { finish(error); }
  });
}
const median = data => data.slice().sort((a,b) => a-b)[Math.floor(data.length / 2)];
const pause = () => new Promise(resolve => setTimeout(resolve, 24));
async function cpuStage(kind, run, url) {
  const workers = [];
  const totalCopyBytes = knownRam && knownRam <= 2 ? 32 * MiB : 64 * MiB;
  const size = Math.floor(totalCopyBytes / workerCount / 4096) * 4096;
  try {
    setPhase('cpu', true);
    for (let index = 0; index < workerCount; index++) workers.push(new Worker(url));
    await Promise.all(workers.map((worker,index) => workerMessage(worker,run,() =>
      worker.postMessage({kind,index,workers:workerCount,size})).then(message => setBytes(tracking.bytes + message.bytes))));
    setPhase('cpu', false);
    const rates = [];
    let repeats = 1;
    for (let i = 0; i < 6; i++) {
      active(run);
      setPhase('cpu', true);
      const start = performance.now();
      const results = await Promise.all(workers.map(worker => workerMessage(worker,run,() => worker.postMessage(repeats))));
      const elapsed = Math.max(0.01, performance.now() - start);
      setPhase('cpu', false);
      if (i) rates.push(results.reduce((sum,item) => sum + item.work,0) * 1000 / elapsed);
      repeats = Math.max(1, Math.min(96, Math.round(180 * repeats / elapsed)));
      await pause();
    }
    return median(rates) / (kind === 'attention' ? 1 : 1e9);
  } finally {
    workers.forEach(worker => worker.terminate());
    setPhase('cpu', false);
    setBytes(0);
  }
}
const gpuShaders = {
  matmul: `
@group(0) @binding(0) var<storage,read> a:array<f32>;
@group(0) @binding(1) var<storage,read> b:array<f32>;
@group(0) @binding(2) var<storage,read_write> out:array<f32>;
var<workgroup> ta:array<f32,256>;
var<workgroup> tb:array<f32,256>;
const N=1024u;
@compute @workgroup_size(16,16)
fn main(@builtin(local_invocation_id) l:vec3u,@builtin(global_invocation_id) g:vec3u) {
  let index=l.y*16u+l.x;
  var sum=0.0;
  for(var k=0u;k<N;k+=16u) {
    ta[index]=a[g.y*N+k+l.x];
    tb[index]=b[(k+l.y)*N+g.x];
    workgroupBarrier();
    for(var j=0u;j<16u;j++) {sum+=ta[l.y*16u+j]*tb[j*16u+l.x];}
    workgroupBarrier();
  }
  out[g.y*N+g.x]=sum;
}`,
  decode: `
@group(0) @binding(0) var<storage,read> w:array<u32>;
@group(0) @binding(1) var<storage,read> x:array<f32>;
@group(0) @binding(2) var<storage,read> scales:array<f32>;
@group(0) @binding(3) var<storage,read_write> out:array<f32>;
var<workgroup> partial:array<f32,128>;
@compute @workgroup_size(128)
fn main(@builtin(local_invocation_index) lane:u32,@builtin(workgroup_id) group:vec3u) {
  let row=group.x;
  let start=row*512u+lane*4u;
  var accum=0.0;
  for(var p=0u;p<4u;p++) {
    let packed=w[start+p];
    for(var j=0u;j<8u;j++) {
      let q=f32((packed>>(j*4u))&15u)-8.0;
      accum+=q*x[lane*32u+p*8u+j];
    }
  }
  partial[lane]=accum*scales[row*128u+lane];
  workgroupBarrier();
  for(var stride=64u;stride>0u;stride/=2u) {
    if(lane<stride) {partial[lane]+=partial[lane+stride];}
    workgroupBarrier();
  }
  if(lane==0u) {out[row]=partial[0];}
}`,
  attention: `
@group(0) @binding(0) var<storage,read> q:array<f32>;
@group(0) @binding(1) var<storage,read> k:array<f32>;
@group(0) @binding(2) var<storage,read> v:array<f32>;
@group(0) @binding(3) var<storage,read_write> out:array<f32>;
var<workgroup> scores:array<f32,1024>;
var<workgroup> sharedMax:array<f32,64>;
var<workgroup> sharedSum:array<f32,64>;
@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) lane:u32,@builtin(workgroup_id) group:vec3u) {
  let row=group.x;
  let used=897u+row;
  let base=row*64u;
  var best=-3.402823e38;
  for(var i=lane;i<used;i+=64u) {
    var dot=0.0;
    for(var j=0u;j<64u;j++) {dot+=q[base+j]*k[i*64u+j];}
    scores[i]=dot*0.125;
    best=max(best,scores[i]);
  }
  sharedMax[lane]=best;
  workgroupBarrier();
  for(var step=32u;step>0u;step/=2u) {
    if(lane<step) {sharedMax[lane]=max(sharedMax[lane],sharedMax[lane+step]);}
    workgroupBarrier();
  }
  var denom=0.0;
  for(var i=lane;i<used;i+=64u) {
    let weight=exp(scores[i]-sharedMax[0]);
    scores[i]=weight;
    denom+=weight;
  }
  sharedSum[lane]=denom;
  workgroupBarrier();
  for(var step=32u;step>0u;step/=2u) {
    if(lane<step) {sharedSum[lane]+=sharedSum[lane+step];}
    workgroupBarrier();
  }
  var result=0.0;
  for(var i=0u;i<used;i++) {result+=scores[i]*v[i*64u+lane];}
  out[base+lane]=result/sharedSum[0];
}`
};

function gpuAllocation(device, buffers, size, usage, initial) {
  const buffer = device.createBuffer({size,usage,mappedAtCreation:Boolean(initial)});
  buffers.push(buffer);
  setBytes(tracking.bytes + size);
  if (initial) {
    const typed = new initial.type(buffer.getMappedRange());
    if (typeof initial.value === 'function') {
      for (let i = 0; i < typed.length; i++) typed[i] = initial.value(i);
    } else typed.fill(initial.value);
    buffer.unmap();
  }
  return buffer;
}
async function gpuStage(kind, run, device) {
  const buffers = [];
  const storage = GPUBufferUsage.STORAGE;
  const copySrc = GPUBufferUsage.COPY_SRC;
  const copyDst = GPUBufferUsage.COPY_DST;
  const allocate = (size, usage, initial) => gpuAllocation(device,buffers,size,usage,initial);
  const f32 = (count, value) => allocate(count * 4, storage,{type:Float32Array,value});
  let output, bind, groups, work, expected, copy, batchMax = 14, outputSize;
  try {
    if (kind === 'copy') {
      outputSize = Math.min(knownRam && knownRam <= 2 ? 32 * MiB : 64 * MiB, Math.floor(device.limits.maxBufferSize / 4) * 4);
      const src = allocate(outputSize,copySrc,{type:Float32Array,value:0.5});
      output = allocate(outputSize,copyDst | copySrc);
      copy = encoder => encoder.copyBufferToBuffer(src,0,output,0,outputSize);
      expected = [0.5,0.5];
      work = outputSize * 2;
    } else if (kind === 'matmul') {
      const n = 1024;
      outputSize = n * n * 4;
      output = allocate(outputSize,storage | copySrc);
      bind = [f32(n*n,0.5),f32(n*n,0.25),output];
      groups = [n/16,n/16];
      expected = [128,128];
      batchMax = 4;
      work = 2 * n ** 3;
    } else if (kind === 'decode') {
      const rows = 8192, cols = 4096;
      const weights = allocate(rows * cols / 2,storage,{type:Uint32Array,value:0x87654321});
      outputSize = rows * 4;
      output = allocate(outputSize,storage | copySrc);
      bind = [weights,f32(cols,0.125),f32(rows*cols/32,0.0625),output];
      groups = [rows];
      expected = [-112,-112];
      work = rows * cols;
    } else {
      const queries = 128, context = 1024, dim = 64;
      outputSize = queries * dim * 4;
      output = allocate(outputSize,storage | copySrc);
      bind = [f32(queries*dim,0.125),f32(context*dim,0.25),f32(context*dim,i => Math.floor(i/dim)/context),output];
      groups = [queries];
      expected = [(context - queries) / (2 * context),(context - 1) / (2 * context)];
      work = queries;
    }
    let pipeline, group;
    if (bind) {
      const module = device.createShaderModule({code:gpuShaders[kind]});
      pipeline = await deadline(device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}}),8000,'GPU shader compilation timed out.');
      group = device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:bind.map((buffer,binding) => ({binding,resource:{buffer}}))});
    }
    const execute = async repeats => {
      active(run);
      const encoder = device.createCommandEncoder();
      for (let i = 0; i < repeats; i++) {
        if (copy) copy(encoder);
        else {
          const pass = encoder.beginComputePass();
          pass.setPipeline(pipeline);
          pass.setBindGroup(0,group);
          pass.dispatchWorkgroups(...groups);
          pass.end();
        }
      }
      const command = encoder.finish();
      setPhase('gpu',true);
      const start = performance.now();
      try {
        device.queue.submit([command]);
        await deadline(device.queue.onSubmittedWorkDone(),6500,'GPU queue timed out.');
        return Math.max(0.01,performance.now()-start);
      } finally { setPhase('gpu',false); }
    };
    await execute(1);
    active(run);
    const read = allocate(8,GPUBufferUsage.MAP_READ | copyDst);
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(output,0,read,0,4);
    encoder.copyBufferToBuffer(output,outputSize-4,read,4,4);
    device.queue.submit([encoder.finish()]);
    await deadline(read.mapAsync(GPUMapMode.READ),3500,'GPU result readback timed out.');
    const values = new Float32Array(read.getMappedRange());
    const valid = expected.every((value,index) => Number.isFinite(values[index]) && Math.abs(values[index]-value) < 0.005);
    read.unmap();
    if (!valid) throw new Error('GPU tensor check failed.');
    const rates = [];
    let repeats = 1;
    for (let i = 0; i < 6; i++) {
      const elapsed = await execute(repeats);
      if (i) rates.push(work * repeats * 1000 / elapsed);
      repeats = Math.max(1,Math.min(batchMax,Math.round(150 * repeats / elapsed)));
      await pause();
    }
    return median(rates) / (kind === 'attention' ? 1 : 1e9);
  } finally {
    buffers.forEach(buffer => buffer.destroy());
    setBytes(0);
  }
}

const benchmarkDuration = 30000;
function simulationWorkerMain(factory, calibration) {
  let engine, sweep;
  const workerEngine=factory(calibration);
  self.onmessage=({data})=>{
    try {
      if(data.workload){sweep=workerEngine.workloadSampler(data.workload);self.postMessage({ready:true});}
      else if(data.sweep){self.postMessage(sweep.step(data.size));}
      else if(data.input){engine=workerEngine.create(data.input);self.postMessage({ready:true});}
      else self.postMessage(engine.step(data.size));
    } catch(error) {self.postMessage({type:'error',message:error.message});}
  };
}
const simulationConditionMetrics=[
  ['host','Usable system RAM','GiB'],['gpu','Available GPU memory','GiB'],
  ['cpuUtilization','CPU compute utilization','%'],['gpuUtilization','GPU compute utilization','%'],
  ['thermal','Thermal speed retained','%'],['efficiency','Allocation efficiency','%'],
  ['overhead','Base runtime overhead','GiB']
];
function simulationConditionInterval(result,key,unit) {
  return result.conditions[key].map(value=>value==null?null:unit==='%'?value*100:value);
}
function renderSimulationConditions(result) {
  const values=$('simulationConditionValues');
  values.replaceChildren();
  $('simulationConditions').hidden=!result;
  if(!result) return;
  for(const [key,label,unit] of simulationConditionMetrics){
    const [lo,median,hi]=simulationConditionInterval(result,key,unit);
    const format=value=>unit==='%'?number(value,1)+'%':gib(value);
    const row=document.createElement('div');
    const name=document.createElement('dt'), reading=document.createElement('dd');
    name.textContent=label;
    reading.textContent=median===null?'Unavailable':format(median)+' ('+format(lo)+'–'+format(hi)+')';
    row.append(name,reading);
    values.append(row);
  }
}
function renderSimulationMetrics(result) {
  const values=$('simulationMetrics');
  values.replaceChildren();
  for(const [device,title] of [['cpu','CPU'],['gpu','Accelerator']]){
    for(const [key,label,unit] of metricSpec){
      const [low,median,high]=result.metricEstimates[device][key];
      if(!Number.isFinite(median))continue;
      const row=document.createElement('div');
      const name=document.createElement('dt'),reading=document.createElement('dd');
      name.textContent=title+' · '+label;
      reading.textContent=number(median,2)+' '+unit+' ('+number(low,2)+'–'+number(high,2)+')';
      row.append(name,reading);values.append(row);
    }
  }
  const hardware=result.workloadInput.hardware;
  $('simulationMetricEvidence').textContent='Modeled medians and central 90% intervals for the chart workload. '+
    (result.estimatedCPU?'CPU estimates use conservative core, clock, or bandwidth assumptions where specs are missing. ':
      !hardware.hasCPU?'Add the host CPU or its RAM to estimate CPU performance. ':'')+
    (result.estimatedGPU?'Accelerator estimates use calibration or generic throughput assumptions where specs are missing. ':'')+
    (hardware.mode==='dedicated'&&hardware.linkBandwidth==null?
      'Discrete offload scenarios assume a 4 GB/s host link when no verified bandwidth is provided.':'');
}
function simulationScenario(hardware=selectedHardware) {
  const {tokens,sequences,overhead}=nativeProfile();
  return {hardware,config:{tokens,sequences,overhead},calibration:simulationCalibration.version};
}
function simulationModel(entry, config) {
  const m=NativeMemory.demand(entry,config.tokens,config.sequences,config.overhead);
  const [layers,heads,dim,full=layers,window=0,,fullWidth=heads*dim]=entry[6];
  return {weights:m.weights,workingWeights:m.workingWeights,active:m.activeWeights,
    quant:m.quant,moe:m.moe,layout:entry[6],layers,hiddenWidth:fullWidth,kv:m.kv,
    attentionGFlops:4*(fullWidth*full*config.tokens+heads*dim*(layers-full)*Math.min(config.tokens,window))/1e9};
}
async function simulateBenchmark(run, hardware) {
  const seedField=$('simulationSeed');
  if(!seedField.validity.valid) throw new Error('Enter a replay seed between 0 and 4294967295.');
  const seed=seedField.value===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(seedField.value);
  const scenario=simulationScenario(hardware), {config}=scenario;
  const build=$('chartBuild').value;
  const models=catalog.map(entry=>simulationModel(entry,config));
  const chartIndex=catalog.findIndex(entry=>entry[1]===build);
  const input={hardware,config,models,seed,traceIndex:chartIndex};
  const contexts=[512,1024,2048,4096,8192,16384,32768,65536];
  const workloadInput={hardware,config,model:models[chartIndex],contexts,seed};
  $('simulationRunSeed').textContent='Last run seed '+seed+' · model v'+simulationCalibration.version;
  let worker, url;
  async function calculate(send) {
    $('stage').textContent='Calculating fit for '+catalog.length+' catalog builds…';
    await send({input});
    let rows;
    do {rows=await send({size:48});} while(!rows.done);
    $('stage').textContent='Calculating the context sweep…';
    await send({workload:workloadInput});
    let chart;
    do {chart=await send({sweep:true,size:64});} while(!chart.contexts);
    return {...chart,contexts:chart.contexts.map(row=>({...row,...normalizePrediction(row)})),workloadInput,
      metricEstimates:rows.metrics,estimatedCPU:rows.estimatedCPU,estimatedGPU:rows.estimatedGPU,
      build,scenarioKey:JSON.stringify(scenario),n:rows.n,
      predictions:new Map(catalog.map((entry,index)=>[entry[1],rows.rows[index]]))};
  }
  async function calculateLocally() {
    let deviceSampler, sweepSampler;
    return calculate(async data=>{
      await new Promise(resolve=>setTimeout(resolve,0));
      active(run);
      if(data.input) deviceSampler=simulationEngine.create(data.input);
      else if(data.workload) sweepSampler=simulationEngine.workloadSampler(data.workload);
      else return (data.sweep?sweepSampler:deviceSampler).step(data.size);
    });
  }
  try {
    let result;
    if(typeof Worker==='function'){
      try {
        const script='('+simulationWorkerMain.toString()+')('+createSimulationEngine.toString()+','+JSON.stringify(simulationCalibration)+');';
        url=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
        worker=new Worker(url);
        result=await calculate(data=>workerMessage(worker,run,()=>worker.postMessage(data)));
      } catch {
        worker?.terminate();
        worker=null;
        active(run);
      }
    }
    result??=await calculateLocally();
    active(run);
    result.completedAt=new Date();
    simulationResult=result;
    renderSimulationConditions(result);
    $('progress').value=$('progress').max;
    $('state').textContent='Simulation complete';
    $('stage').textContent=result.build===$('chartBuild').value?rowsStatus(result):
      'Catalog estimates ready. Run again to chart the newly selected build.';
  } finally {
    worker?.terminate();
    if(url) URL.revokeObjectURL(url);
  }
}
function rowsStatus(result) {
  return number(result.n,0)+' draws per build · '+number(result.samples,0)+' draws per chart context';
}

async function runBenchmark() {
  if (current) return;
  const run = new AbortController();
  current = run;
  const simulatedHardware=selectedHardware;
  run.simulated=!!simulatedHardware;
  const startedAt=performance.now();
  if(simulatedHardware){
    simulationResult=null;
    renderSimulationConditions(null);
  } else {
    run.trace=[];
    run.device={name:$('deviceInfo').textContent,cpu:detected.cpuLabel,gpu:detected.renderer||detected.gpuLabel};
    assessed=false;
    measured.cpu={};
    measured.gpu={};
    prepareLocalMemoryAxis();
    $('memoryUnit').disabled=$('traceUnit').disabled=true;
    clearLocalTrace();
  }
  graphResetAt=performance.now();
  tracking.peak = 0;
  tracking.cursor = tracking.interval = performance.now();
  tracking.cpuTime = tracking.gpuTime = 0;
  setBytes(0);
  updateMetrics();
  renderResults();
  $('progress').value = 0;
  $('progress').max = detected.adapter ? 8 : 4;
  if(simulatedHardware) $('progress').removeAttribute('value');
  $('run').disabled = true;
  $('stop').disabled = false;
  $('state').textContent = 'Running';
  refreshDiagnostics();
  if(!simulatedHardware) sample();
  const ticker = simulatedHardware?null:setInterval(()=>{if(!run.hardwareChanged) sample();},200);
  const issues = new Set();
  let device, workerUrl, pressureObserver;
  try {
    if(simulatedHardware){
      await simulateBenchmark(run,simulatedHardware);
      return;
    }
    // cpu-worker.js loads first as a classic script, including on file://.
    workerUrl = URL.createObjectURL(new Blob(['(', cpuWorkerMain.toString(), ')();'], {type:'text/javascript'}));
    $('pressure').textContent = 'CPU pressure · unavailable';
    if (typeof PressureObserver === 'function') {
      try {
        pressureObserver = new PressureObserver(records => {
          const state = records.at(-1)?.state;
          if (state && !run.signal.aborted) $('pressure').textContent = 'CPU pressure · ' + state;
        });
        $('pressure').textContent = 'CPU pressure · waiting for browser samples';
        pressureObserver.observe('cpu',{sampleInterval:500}).catch(() => {
          if (current === run && !run.hardwareChanged) $('pressure').textContent = 'CPU pressure · unavailable';
        });
      } catch { $('pressure').textContent = 'CPU pressure · unavailable'; }
    }
    for (const kind of workload) {
      active(run);
      $('stage').textContent = 'CPU · ' + stages[kind];
      try {
        const value=await cpuStage(kind,run,workerUrl);
        active(run);
        measured.cpu[kind] = value;
      } catch (error) {
        active(run);
        measured.cpu[kind] = null;
        issues.add('CPU ' + stages[kind] + ': ' + error.message);
      }
      $('progress').value++;
      updateMetrics(); sample();
    }
    if (detected.adapter) {
      try {
        let late = false;
        const request = detected.adapter.requestDevice().then(result => {
          if (late || run.signal.aborted) result.destroy();
          return result;
        });
        device = await deadline(request,5500,'GPU device request timed out.').catch(error => {
          late = true; throw error;
        });
        run.signal.addEventListener('abort',() => device?.destroy(),{once:true});
        active(run);
      } catch (error) {
        active(run);
        issues.add(error.message || 'GPU device request failed.');
      }
      for (const kind of workload) {
        active(run);
        $('stage').textContent = 'GPU · ' + stages[kind];
        if (device) {
          device.pushErrorScope('validation');
          device.pushErrorScope('out-of-memory');
          try {
            const value=await gpuStage(kind,run,device);
            active(run);
            measured.gpu[kind] = value;
          } catch (error) {
            active(run);
            measured.gpu[kind] = null;
            issues.add('GPU ' + stages[kind] + ': ' + error.message);
          } finally {
            const errors = await Promise.allSettled([device.popErrorScope(),device.popErrorScope()]
              .map(pending => deadline(pending,2000,'GPU error scope timed out.')));
            for (const item of errors) {
              if (!run.hardwareChanged && (item.status === 'rejected' || item.value)) {
                measured.gpu[kind] = null;
                issues.add('GPU ' + stages[kind] + ' failed validation or allocation.');
              }
            }
          }
        } else measured.gpu[kind] = null;
        active(run);
        $('progress').value++;
        updateMetrics(); sample();
      }
    } else for (const kind of workload) measured.gpu[kind] = null;
    // Keep real tensor work running until the 30-second minimum, not an idle countdown.
    let extra=0;
    while(performance.now()-startedAt<benchmarkDuration){
      active(run);
      const kind=workload[extra%workload.length];
      const backend=device && extra%2 ? 'gpu' : 'cpu';
      $('stage').textContent=(backend==='gpu'?'GPU':'CPU')+' · '+stages[kind]+' · '+Math.ceil((benchmarkDuration-(performance.now()-startedAt))/1000)+' s minimum remaining';
      try {
        const value=backend==='gpu' ? await gpuStage(kind,run,device) : await cpuStage(kind,run,workerUrl);
        active(run);
        const previous=measured[backend][kind];
        measured[backend][kind]=previous>0?(previous+value)/2:value;
      } catch(error) {
        active(run);issues.add(backend.toUpperCase()+' '+stages[kind]+': '+error.message);
      }
      extra++;updateMetrics();sample();
    }
    const hasScore = Object.values(measured.cpu).some(Boolean) || Object.values(measured.gpu).some(Boolean);
    $('state').textContent = hasScore ? 'Complete' : 'Memory estimates only';
    $('stage').textContent = issues.size ? [...issues].join(' · ') :
      'Finished · ' + (measured.gpu.decode ? 'CPU and WebGPU samples collected.' : 'CPU samples collected.');
    assessed = hasScore;
    if(hasScore){
      localMeasuredAt=new Date();
      localSnapshot={cpu:{...measured.cpu},gpu:{...measured.gpu},device:run.device,startedAt,trace:run.trace};
    }
  } catch (error) {
    if(!run.hardwareChanged){
      const stopped = run.signal.aborted;
      $('state').textContent = stopped ? 'Stopped' : 'Interrupted';
      $('stage').textContent = stopped ? 'Benchmark stopped before completion.' : error.message;
    }
  } finally {
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    device?.destroy();
    // WebGPU adapters may be consumed by requestDevice.
    if (!simulatedHardware && detected.adapter) {
      detected.adapter = await deadline(navigator.gpu.requestAdapter({powerPreference:'high-performance'}),2500,'GPU reset timed out.').catch(() => null);
    }
    clearInterval(ticker);
    pressureObserver?.disconnect();
    if ($('pressure').textContent.includes('waiting for browser')) $('pressure').textContent = 'CPU pressure · no browser samples';
    current = null;
    $('memoryUnit').disabled=$('traceUnit').disabled=false;
    $('run').disabled = false;
    if(run.hardwareChanged) $('state').textContent='Ready';
    if(!simulatedHardware){
      if(!assessed&&localSnapshot){
        measured.cpu=localSnapshot.cpu;
        measured.gpu=localSnapshot.gpu;
        assessed=true;
      }
      setPhase('cpu',false);setPhase('gpu',false);setBytes(0);
      if(!selectedHardware&&!run.hardwareChanged) sample();
    }
    $('stop').disabled=true;
    updateMetrics();
    refreshDiagnostics();
    renderResults();
  }
}
function resetBenchmarkForHardware(message) {
  if(current){
    current.hardwareChanged=true;
    current.abort();
  }
  simulationResult = null;
  renderSimulationConditions(null);
  $('traceTooltip').hidden=true;
  $('progress').value=0;
  $('progress').max=1;
  $('stop').disabled=true;
  $('state').textContent=current?'Resetting':'Ready';
  $('stage').textContent=message||(selectedHardware?'Run a simulation for modeled speed and fit.':
    localMeasuredAt?'Local microbenchmark results are available.':'Run a local benchmark to collect speed evidence.');
  if(!current) $('run').disabled=false;
  renderResults();
  refreshDiagnostics();
}
function refreshDiagnostics() {
  const simulation=!!selectedHardware;
  const running=!!current&&!current.signal.aborted&&current.simulated===simulation;
  const chart=simulation&&simulationResult?.build===$('chartBuild').value;
  $('stop').hidden=!running;
  $('exportBenchmark').disabled=running||!(simulation?simulationResult:localSnapshot);
  $('progress').hidden=!running;
  $('localDiagnostics').hidden=simulation;
  $('simulationDiagnostics').hidden=!chart;
  $('simulationOptions').hidden=!simulation;
  $('simulationEmpty').hidden=!simulation||chart;
  if(chart){
    const entry=catalog.find(entry=>entry[1]===simulationResult.build);
    $('simulationEvidence').textContent=entry[0]+' · '+entry[2]+' · seed '+simulationResult.seed+' · '+
      (simulationResult.calibrationLevel?'Apple Metal calibration transferred to this workload.':'Specification-based priors for this device.');
    renderSimulationData(simulationResult);
    renderSimulationMetrics(simulationResult);
  }
  drawTrace();
}
function capacity(id) {
  const field = $(id);
  return field.validity.valid && field.value !== '' ? Number(field.value) : 0;
}
function fillCapacity(id, value) {
  if (value > 0 && !editedCapacity.has(id) && $(id).value === '') $(id).value = String(value);
}
function isDetectedCapacity(id, estimate) {
  return estimate > 0 && capacity(id) === estimate && !editedCapacity.has(id);
}
function topology() {
  if(selectedHardware) return selectedHardware.mode;
  if ($('topology').value !== 'auto') return $('topology').value;
  if (capacity('vram') || optionalCapacity('freeVram') !== null) return 'dedicated';
  return detected.topology || 'unknown';
}
function setSelectedHardware(hardware) {
  if(!hardware&&!selectedHardware) return;
  if(hardware&&!selectedHardware){
    autoHardwareInputs={
      fields:hardwareFields.map(id=>[id,$(id).value]),
      sources:{...memorySources}
    };
  }
  selectedHardware=hardware;
  try{localStorage.setItem('inferbench.hardware.mode',hardware?'selected':'local');}catch{}
  for(const id of Object.keys(memorySources)) delete memorySources[id];
  if(hardware){
    $('arch').value=hardware.arch||'unknown';
    $('topology').value=hardware.mode;
    for(const id of ['ram','vram','freeVram','availableRam','nativeLimit']){
      const value=hardware[id];
      $(id).value=value>0?String(value):'';
      if(value>0) memorySources[id]='Hardware catalog: '+hardware.name;
    }
  } else {
    for(const [id,value] of autoHardwareInputs.fields) $(id).value=value;
    Object.assign(memorySources,autoHardwareInputs.sources);
    autoHardwareInputs=null;
  }
  for(const id of ['arch','topology','gpuCandidates','report','reportGpu']) $(id).disabled=!!hardware;
  for(const id of ['ram','vram','freeVram','availableRam','nativeLimit']) $(id).readOnly=!!hardware;
  $('hardwareOpen').setAttribute('aria-pressed',String(!!hardware));
  $('redetect').setAttribute('aria-pressed',String(!hardware));
  $('hardwareSelectionActions').hidden=!hardware;
  $('hardwareSummaryOpen').hidden=!hardware;
  resetBenchmarkForHardware();
  updateInputs();
}
function updateInputs() {
  const mode = topology();
  const disabled = ['cpu','unified','integrated'].includes(mode);
  $('vram').disabled = disabled;
  const ram = selectedHardware?selectedHardware.ram:capacity('ram');
  const autoRam = !selectedHardware && isDetectedCapacity('ram',knownRam);
  const deviceName=selectedHardware?.name||globalThis.hardwareWorkspace?.identify(detected)||'Local device';
  $('deviceInfo').textContent=deviceName;
  $('activeTargetRow').hidden=!selectedHardware;
  $('activeTarget').textContent=selectedHardware?selectedHardware.targetNode+' · '+selectedHardware.targetLabel:'';
  $('cpuInfo').textContent=selectedHardware?.cpu||detected.cpuLabel||'Unknown';
  $('gpuInfo').textContent=selectedHardware?.gpu||detected.gpuLabel||'Unknown';
  $('rendererDetails').hidden=!!selectedHardware||!detected.renderer;
  $('rawRenderer').textContent=detected.renderer+(detected.adapter?' · WebGPU available':
    ' · WebGPU unavailable here. CPU benchmark available.');
  $('hardwareBandwidthRow').hidden=!selectedHardware;
  if(selectedHardware){
    const {mode,cpuBandwidth,gpuBandwidth}=selectedHardware;
    const bandwidth=value=>value>0?number(value)+' GB/s':'Modeled when missing';
    $('hardwareBandwidth').textContent=mode==='unified'?'Shared '+bandwidth(gpuBandwidth||cpuBandwidth)
      :'CPU '+bandwidth(cpuBandwidth)+' · GPU '+bandwidth(gpuBandwidth);
  }
  $('telemetry-title').textContent=(selectedHardware?'Inference simulation · ':'Local benchmark · ')+deviceName;
  $('telemetrySource').textContent=selectedHardware?'Catalog-based simulation':
    detected.adapter?'Measured on this browser tab':
      detected.cpuLabel?'WebGPU unavailable here. CPU benchmark available.':'Browser microbenchmarks';
  $('benchmarkEstimateHeading').textContent=selectedHardware?'Simulated Est.':'Computed Est.';
  $('run').textContent=selectedHardware?'Run simulation':'Run local benchmark';
  const simulationView=$('simulationView');
  const cpuTarget=selectedHardware?.mode==='cpu';
  simulationView.querySelector('option[value=headroom]').textContent=cpuTarget?'CPU headroom':'GPU headroom';
  simulationView.querySelector('option[value=split]').disabled=cpuTarget;
  if(cpuTarget&&simulationView.value==='split')simulationView.value='headroom';
  const capacityText=value=>number(value*GiB/1e9,2)+' GB nominal ('+gib(value)+')';
  $('ramInfo').textContent=Number.isFinite(ram)&&(selectedHardware||ram>0)?(selectedHardware?capacityText(ram)+' · '+selectedHardware.ramSource:gib(ram)):
    selectedHardware?.aggregateRam?capacityText(selectedHardware.aggregateRam)+' rack total':'Unknown';
  $('gpuInfo').textContent+=Number.isFinite(selectedHardware?.vram)?' · '+capacityText(selectedHardware.vram)+' · '+selectedHardware.vramSource:'';
  const sourceLabel=id=>{
    if($(id).value==='')return '';
    const source=memorySources[id]||'';
    if(source.startsWith('Imported'))return 'Imported snapshot · '+source;
    if(editedCapacity.has(id)&&$(id).value!=='')return 'Manual';
    if(source.includes('GPU model'))return 'Catalog spec · GPU model';
    return source;
  };
  $('ramSource').textContent=sourceLabel('ram')||(autoRam?'Browser hint':ram?'Manual':'Unknown');
  $('vramSource').textContent=sourceLabel('vram')||'Unknown';
  for(const id of ['ram','vram','arch','topology']) $(id).closest('label').hidden=!!selectedHardware||(id==='vram'&&disabled);
  for(const id of ['freeVram','availableRam','nativeLimit','gpuCandidates','report','reportGpu'])
    $(id).closest('label').hidden=!!selectedHardware||(['freeVram','gpuCandidates','report','reportGpu'].includes(id)&&disabled)||
      (id==='nativeLimit'&&!['unified','integrated'].includes(mode));
  for (const id of ['freeVram','availableRam','nativeLimit'])
    $(id+'Source').textContent=sourceLabel(id)||($(id).value!==''?'Manual':'Optional; unknown');
  for (const id of ['ram','vram','freeVram','availableRam','nativeLimit']) {
    const source=$(id+'Source').textContent;
    $(id).placeholder=source==='Unknown'||source==='Optional; unknown'?(selectedHardware?'Unknown':'Input estimate'):'';
  }
  $('freeVram').disabled = disabled;
  $('nativeLimit').disabled = !['unified','integrated'].includes(mode);
  const b = nativeProfile().budgets;
  $('budgetNote').textContent = b.label + ' · GPU budget ' + (b.gpu===null?'Unknown':gib(b.gpu)) + ' · CPU budget ' + (b.host===null?'Unknown':gib(b.host)) + (optionalCapacity('availableRam')===null?' (estimated: RAM minus 20%, at least 2 GiB)':' (available RAM, bounded by installed RAM)');
  const confirmRam=!selectedHardware&&(!ram||autoRam);
  const confirmVram=!selectedHardware&&!disabled&&b.gpu===null;
  $('confirmRam').hidden=!confirmRam;
  $('confirmVram').hidden=!confirmVram;
  $('memoryActions').hidden=!(confirmRam||confirmVram);
  $('memHint').textContent=selectedHardware&&(ram==null||selectedHardware.mode==='dedicated'&&selectedHardware.vram==null)?
    'Add missing memory specifications in Edit hardware to resolve fit where possible.':
    confirmRam&&confirmVram?'Confirm installed RAM and VRAM to estimate fit.':
    confirmRam?'Confirm installed RAM to improve the fit estimate.':confirmVram?'Confirm VRAM to estimate GPU fit.':
    'Memory estimates use FP16 KV cache and runner overhead.';
  const architecture = selectedHardware?selectedHardware.arch:$('arch').value === 'auto' ? detected.arch : $('arch').value;
  const identity = selectedHardware?selectedHardware.identity:detected.runtimeIdentity || '';
  let runtime = architecture === 'arm' ? 'ARM64 CPU runtime' : architecture === 'x86' ? 'x86 CPU runtime' : 'CPU runtime';
  if (mode === 'unified' && /apple/i.test(identity)) runtime = 'Metal on Apple silicon';
  else if (mode === 'dedicated' && /nvidia|geforce/i.test(identity)) runtime = 'CUDA where supported';
  else if (mode === 'dedicated' && /radeon/i.test(identity)) runtime = 'ROCm or Vulkan on supported Radeon GPUs';
  else if (mode === 'integrated') runtime += ' or a supported shared-memory GPU backend';
  $('backend').textContent = 'Native runtime path · ' + runtime + (selectedHardware
    ? '. Capacity and simulation use one GPU and its host node where applicable.'
    : '. Browser benchmark uses up to ' + workerCount + ' CPU workers' + (detected.adapter ? ' and the listed WebGPU adapter.' : '.'));
  renderResults();
  updateMetrics();
  refreshDiagnostics();
}
function profile() { return {tokens:Number($('context').value),target:Number($('target').value)}; }
function modelDemand(entry, tokens) { return NativeMemory.demand(entry,tokens,Number($('sequences').value)||1,Number($('overhead').value)||0); }
function optionalCapacity(id) { return $(id).value!=='' && $(id).validity.valid ? Number($(id).value) : null; }
function nativeProfile() {
  const mode=topology();
  const ram=selectedHardware?selectedHardware.ram:capacity('ram');
  const total=selectedHardware?selectedHardware.vram:capacity('vram');
  const budgets=NativeMemory.budgets({mode,ram,available:optionalCapacity('availableRam'),total,
    free:optionalCapacity('freeVram'),limit:optionalCapacity('nativeLimit')});
  if(selectedHardware?.ram===0){
    budgets.host=0;
    if(mode==='unified')budgets.gpu=0;
  }
  if(selectedHardware?.vram===0&&mode==='dedicated')budgets.gpu=0;
  return {mode,cpuKnown:!!selectedHardware?.hasCPU,tokens:Number($('context').value),
    sequences:Math.max(1,Math.min(128,Number($('sequences').value)||1)),overhead:Math.max(0,Number($('overhead').value)||0),
    budgets};
}

function speed(device, model) {
  const samples = measured[device];
  if (!(samples.copy > 0) || !(samples.decode > 0)) return null;
  const bandwidthLimit = samples.copy * 1e9 / ((model.workingWeights + model.kv) * GiB);
  // The copy kernel reports total traffic. The decode kernel reports unpacked weights processed.
  const gemvLimit = samples.decode / model.activeWeights;
  const base = Math.min(bandwidthLimit,gemvLimit);
  const approximateQuant = model.quant !== 'Q4_K_M';
  const low = (device === 'cpu' ? .55 : .45) * (model.moe ? .72 : 1) * (approximateQuant ? .75 : 1);
  const high = (device === 'cpu' ? 2.25 : 1.5) * (model.moe ? .88 : 1);
  return [base*low,base*high];
}
function splitSpeed(cpu, gpu, gpuFraction) {
  if (!cpu || !gpu) return null;
  const hostFraction = 1-gpuFraction;
  return cpu.map((value,index) => (index === 0 ? .78 : .90) / (hostFraction/value + gpuFraction/gpu[index]));
}
function targetComparison(rate, target) {
  return (rate[0]>=target?'Likely meets':rate[1]<target?'Below':'May meet')+' '+target+' tok/s target';
}
function normalizePrediction(row) {
  if(!row)return null;
  const probability=value=>Number.isFinite(value)&&value>=0&&value<=1?value:null;
  const interval=(values,convert,length)=>Array.isArray(values)&&values.length===length&&
    values.every((value,index)=>convert(value)!==null&&(index===0||value>=values[index-1]))?values:null;
  const positive=value=>Number.isFinite(value)&&value>0?value:null;
  const full=probability(row.full),partial=probability(row.split??row.partial),cpu=probability(row.cpu);
  const unknown=probability(row.unknown),fail=probability(row.fail);
  const evidence={};
  for(const key of ['fullCI','splitCI','fitCI','fitOrUnknownCI']) evidence[key]=interval(row[key],probability,2);
  const cpuCI=interval(row.cpuCI,probability,2);
  return {full,partial,cpu,unknown,fail,...evidence,cpuCI,rates:interval(row.rates??row.decode,positive,3),
    prompts:interval(row.prompts??row.prompt,positive,3),speedSamples:row.speedSamples,
    outcome:Object.values(evidence).every(Boolean)?simulationEngine.classify({...evidence,cpuCI}):2};
}
const estimateLabel=index=>index===4&&selectedHardware?'Not simulated':benchmarkNames[index];
function estimate(entry, p) {
  const r=NativeMemory.assess(entry,p.native), m=r.m;
  const n=p.native;
  const placement={kind:r.kind,maxContext:r.maxContext,host:r.host,gpu:r.gpu,layers:r.layers};
  const verdict=r.kind==='full'||r.kind==='cpu'&&n.mode==='cpu'?3:r.kind==='split'||r.maxContext>0?1:r.kind==='unknown'?2:0;
  let reason=r.kind==='unknown'?'The GPU or host capacity needed to determine fit is unavailable.'
    :r.kind==='full'?'Estimated full GPU allocation fits. Native runner support and actual allocations unverified.'
    :r.kind==='cpu'?'Estimated CPU-only allocation fits in '+gib(r.host)+' of host memory.'
    :r.kind==='split'?'Estimated layer offload: GPU '+gib(r.gpu)+'; CPU '+gib(r.host)+'. '+r.layers+' layers on GPU; all KV on GPU; host staging 0.5 GiB.'+(r.sharedTotal?' Shared pool total '+gib(r.sharedTotal)+' (counted once).':'')
    :'Selected workload exceeds the checked placement budgets.';
  if(r.maxContext) reason+=' Largest justified context within the selected window is '+number(r.maxContext,0)+' tokens per sequence.';
  if(selectedHardware){
    const prediction=normalizePrediction(p.predictions?.get(entry[1]));
    const percent=value=>value===null?'Unknown':number(value*100,0)+'%';
    const rate=prediction?.rates?[prediction.rates[0],prediction.rates[2]]:null;
    const prompt=prediction?.prompts
      ?'Estimated prompt processing '+formatSpeed([prediction.prompts[0],prediction.prompts[2]])+
        ' (90% prediction interval, conditional on successful placements).':'';
    return {...m,verdict,reason,rate,prompt,placement,prediction,
      speedNote:rate?'Conditional 90% interval · '+targetComparison(rate,p.target):prediction?'Throughput unavailable':'',
      speedRank:prediction?.rates?.[1],
      benchmarkVerdict:prediction?.outcome??4,
      fitNote:prediction?percent(prediction.full)+' full · '+percent(prediction.partial)+' partial'+
        (prediction.cpu>0?' · '+percent(prediction.cpu)+' CPU only':'')+
        (prediction.unknown>0?' · '+percent(prediction.unknown)+' unresolved':''):'',
      fitDetails:prediction?'Full GPU '+percent(prediction.full)+' · partial '+percent(prediction.partial)+
        ' · CPU only '+percent(prediction.cpu)+
        ' · insufficient memory '+percent(prediction.fail)+' · unknown '+percent(prediction.unknown)+
        (prediction.fitCI?' · 95% sampling interval for any placement '+prediction.fitCI.map(percent).join('–'):'')+
        '. Estimated decode speed is conditional on successful placements with estimable speed. '+
        prediction.speedSamples+' of '+simulationResult.n+' draws contributed speed estimates.':''};
  }
  const cpu=assessed?speed('cpu',m):null, gpu=assessed?speed('gpu',m):null;
  const split=r.kind==='split'&&splitSpeed(cpu,gpu,r.layers/entry[6][0]);
  const rate=split||gpu||cpu;
  const benchmarkVerdict=!assessed?4:r.kind==='exceeds'?0:r.kind==='full'&&gpu?3:r.kind==='cpu'&&cpu?5:split?1:2;
  const speedNote=rate
    ?(split?'CPU/GPU split':gpu?'GPU':'CPU')+' · '+targetComparison(rate,p.target)
    :assessed?'Decode evidence unavailable':'';
  return {...m,verdict,benchmarkVerdict,reason,rate,speedNote,placement,speedRank:rate?(rate[0]+rate[1])/2:null};
}

function badge(index, count) {
  const span = document.createElement('span');
  span.className = 'badge c' + index;
  span.textContent = names[index] + (count === undefined ? '' : ' · ' + count);
  return span;
}
function emptyRow(text) {
  const row = document.createElement('tr');
  const cell = row.insertCell();
  cell.colSpan = 5;
  cell.className = 'empty';
  cell.textContent = text;
  return row;
}
function cell(row, title, secondary, label) {
  const column = row.insertCell();
  column.setAttribute('role','cell');
  if(label) column.dataset.label=label;
  if (title instanceof Node) column.append(title); else column.textContent = title;
  if (secondary) {
    const small = document.createElement('small');
    small.textContent = secondary;
    column.append(small);
  }
}
function gib(value) { return number(value, value < 1 ? 2 : 1) + ' GiB'; }
function formatSpeed(range) {
  if (!range) return '—';
  const endpoint = value => value < .1 ? '<0.1' : number(value,value<10 ? 1 : 0);
  return endpoint(range[0]) + '–' + endpoint(range[1]) + ' tok/s';
}
const modelFilterFields=['filter','benchmarkFilter','quantizationFilter','workingSetFilter'];
const benchmarkFitRank=[0,3,1,4,null,2];
const modelSortValues={
  fit:({result})=>result.verdict,
  benchmarkFit:({result})=>benchmarkFitRank[result.benchmarkVerdict],
  name:({entry})=>entry[0],
  size:({result})=>result.workset,
  weights:({result})=>result.weights,
  kv:({result})=>result.kv,
  total:({entry})=>entry[4],
  active:({entry})=>entry[5],
  quant:({entry})=>entry[2],
  speed:({result})=>result.speedRank
};
const modelTextOrder=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
function filteredModelResults() {
  const p={...profile(),native:nativeProfile()};
  if(selectedHardware&&simulationResult?.scenarioKey===JSON.stringify(simulationScenario()))
    p.predictions=simulationResult.predictions;
  const query=$('query').value.trim().toLowerCase();
  const quantization=$('quantizationFilter').value;
  const workingSetLimit=optionalCapacity('workingSetFilter');
  const benchmarkFit=$('benchmarkFilter').value;
  const theoreticalFit=$('filter').value;
  const matched=catalog.filter(entry=>entry.slice(0,3).join(' ').toLowerCase().includes(query)&&
      (!quantization||entry[2]===quantization))
    .map(entry=>({entry,result:estimate(entry,p)}))
    .filter(({result})=>(workingSetLimit===null||result.workset<=workingSetLimit)&&
      (benchmarkFit===''||result.benchmarkVerdict===Number(benchmarkFit)));
  const visible=matched.filter(({result})=>theoreticalFit===''||result.verdict===Number(theoreticalFit));
  const sort=$('resultSort').value;
  const order=$('resultOrder').value||(['fit','benchmarkFit','speed'].includes(sort)?'desc':'asc');
  const direction=order==='desc'?-1:1;
  const value=modelSortValues[sort];
  visible.sort((a,b)=>{
    const left=value(a),right=value(b);
    if(left==null||right==null) return Number(left==null)-Number(right==null)||a.result.workset-b.result.workset;
    const delta=typeof left==='string'?modelTextOrder.compare(left,right):left-right;
    return delta*direction||a.result.workset-b.result.workset||modelTextOrder.compare(a.entry[1],b.entry[1]);
  });
  return {visible,matched,p,theoreticalFit};
}
function renderResults() {
  const {visible,matched,p,theoreticalFit}=filteredModelResults();
  const rows=$('rows'),summary=$('summary');
  rows.replaceChildren();
  summary.replaceChildren();
  const fragment = document.createDocumentFragment();
  for(let i=names.length-1;i>=0;i--){
    const button=document.createElement('button');button.type='button';button.className='summary-filter';
    button.setAttribute('aria-pressed',String(theoreticalFit===String(i)));
    button.append(badge(i,matched.filter(row=>row.result.verdict===i).length));
    button.onclick=()=>{
      $('filter').value=theoreticalFit===String(i)?'':String(i);
      renderResults();
      $('summary').children[names.length-1-i]?.focus();
    };
    summary.append(button);
  }
  for (const {entry,result} of visible) {
    const [name,tag,quant] = entry;
    const row = document.createElement('tr');
    row.dataset.build=tag;
    row.setAttribute('role','row');
    const details=document.createElement('button');details.className='model-details';details.type='button';
    details.textContent=name;details.setAttribute('aria-label','Details for '+name+' '+quant+' ('+tag+')');
    details.addEventListener('click',()=>showModelDetails(entry,result));
    cell(row,details,quant + (result.moe ? ' · MoE' : ''));
    cell(row,gib(result.workset),null,'Working set');
    cell(row,badge(result.verdict),null,'Theoretical Est.');
    cell(row,estimateLabel(result.benchmarkVerdict),result.fitNote,$('benchmarkEstimateHeading').textContent);
    cell(row,formatSpeed(result.rate),result.speedNote,'Est. decode speed');
    fragment.append(row);
  }
  rows.append(visible.length ? fragment : emptyRow('No model builds match these filters.'));
  $('resultsNote').textContent=visible.length+' of '+catalog.length+' builds · '+number(p.tokens,0)+' tokens · '+
    p.native.sequences+' sequences. '+(p.predictions||(!selectedHardware&&assessed)?'':'Run the benchmark for speed evidence.');
  const activeFilters=modelFilterFields.filter(id=>$(id).value!=='').length;
  $('modelFiltersOpen').textContent=activeFilters?'Filters ('+activeFilters+')':'Filters';
  $('filterMatchCount').textContent=visible.length+(visible.length===1?' build matches':' builds match');
  $('benchmarkFilterLabel').textContent=selectedHardware?'Simulated fit':'Computed fit';
  $('benchmarkFilter').querySelector('option[value="4"]').textContent=estimateLabel(4);
  $('exportModelFit').disabled=!visible.length;
}
function csvCell(value) {
  if(typeof value==='number') return Number.isFinite(value)?String(value):'';
  if(value==null||value==='')return '';
  let text=String(value);
  // Hardware names can come from imported files. Keep spreadsheet formulas inert.
  if(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text)) text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}
function downloadCsv(filename, columns, records) {
  const csv=[columns,...records].map(row=>row.map(csvCell).join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF',csv,'\r\n'],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');
  link.href=url;link.download=filename;
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function exportModelFitCsv() {
  const {visible,p}=filteredModelResults();
  if(!visible.length)return;
  const columns=['model','build','quantization','total_parameters_b','active_parameters_b',
    'weights_gib','kv_cache_gib','runtime_overhead_gib','working_set_gib','theoretical_fit',
    'placement','gpu_layers','placement_host_gib','placement_gpu_gib','max_context_tokens',
    'source','benchmark_fit','decode_low_tok_s','decode_high_tok_s',
    'simulated_full_gpu_probability','simulated_partial_gpu_probability','simulated_cpu_only_probability',
    'simulated_insufficient_memory_probability','simulated_unknown_probability','context_tokens',
    'concurrent_sequences','base_overhead_gib','target_decode_tok_s','hardware','target_node',
    'target_accelerator','host_budget_gib','gpu_budget_gib','benchmark_completed_utc','simulation_seed'];
  const completed=selectedHardware?(p.predictions?simulationResult.completedAt:null):(assessed?localMeasuredAt:null);
  const metadata=[p.tokens,p.native.sequences,p.native.overhead,p.target,$('deviceInfo').textContent,
    selectedHardware?.targetNode,selectedHardware?.targetLabel,p.native.budgets.host,p.native.budgets.gpu,
    completed?.toISOString(),p.predictions?simulationResult.seed:null];
  const records=visible.map(({entry,result})=>{
    const [name,tag,quant,,total,active]=entry;
    const {placement,prediction,rate}=result;
    return [name,tag,quant,total,active,result.weights,result.kv,result.overhead,result.workset,
      names[result.verdict],placement.kind,placement.layers,placement.host,placement.gpu,placement.maxContext,
      selectedHardware?'simulation':'local',estimateLabel(result.benchmarkVerdict),rate?.[0],rate?.[1],
      prediction?.full,prediction?.partial,prediction?.cpu,prediction?.fail,prediction?.unknown,...metadata];
  });
  downloadCsv('inferbench-model-fit.csv',columns,records);
}
function exportBenchmarkCsv() {
  const simulation=selectedHardware?simulationResult:null;
  const local=selectedHardware?null:localSnapshot;
  if(!simulation&&!local)return;
  const columns=['source','completed_utc','hardware','target_node','target_accelerator','chart_build',
    'simulation_seed','concurrent_sequences','base_overhead_gib','record','processor','metric','unit',
    'value','lower','upper','interval','context_tokens','elapsed_seconds'];
  const records=[];
  if(simulation){
    const {hardware,config}=simulation.workloadInput;
    const metadata=['simulation',simulation.completedAt.toISOString(),hardware.name,hardware.targetNode,
      hardware.targetLabel,simulation.build,simulation.seed,config.sequences,config.overhead];
    for(const [processor,label] of [['cpu','CPU'],['gpu','Accelerator']]){
      for(const [key,metric,unit] of metricSpec){
        const [low,value,high]=simulation.metricEstimates[processor][key];
        records.push([...metadata,'summary',label,metric,unit,value,low,high,'90% prediction',config.tokens,null]);
      }
    }
    for(const [key,metric,unit] of simulationConditionMetrics){
      const [low,value,high]=simulationConditionInterval(simulation,key,unit);
      records.push([...metadata,'sampled_condition',null,metric,unit,value,low,high,'90% prediction',null,null]);
    }
    const contextMetrics=[
      ['memory','Memory demand','GiB'],
      ['headroom',hardware.mode==='cpu'?'CPU headroom':'Full-GPU headroom','GiB'],
      ['gpuSplitHeadroom','Partial-offload GPU headroom','GiB'],
      ['hostSplitHeadroom',simulation.shared?'Partial-offload shared pool headroom':'Partial-offload host headroom','GiB'],
      ['prompt','Prefill speed','tok/s'],['decode','Decode speed','tok/s'],['latency','Decode latency','ms/token'],
      ['full','Full GPU fit','%'],['partial','Partial GPU fit','%'],['cpu','CPU-only fit','%']
    ];
    for(const row of simulation.contexts){
      for(const [key,metric,unit] of contextMetrics){
        const [low,value,high]=chartInterval(row,key);
        records.push([...metadata,'context_sweep',null,metric,unit,value,low,high,
          unit==='%'?'95% sampling':'90% prediction',row.context,null]);
      }
    }
  } else {
    const metadata=['local',localMeasuredAt.toISOString(),local.device.name,null,local.device.gpu,null,null,null,null];
    for(const [processor,label] of [['cpu','CPU workers'],['gpu','WebGPU adapter']]){
      for(const [key,metric,unit] of metricSpec){
        records.push([...metadata,'summary',label,metric,unit,local[processor][key],null,null,null,null,null]);
      }
    }
    for(const point of local.trace){
      const elapsed=Math.round(point.time-local.startedAt)/1000;
      records.push(
        [...metadata,'trace','CPU workers','Worker activity','%',point.cpu*100,null,null,null,null,elapsed],
        [...metadata,'trace','WebGPU adapter','Command activity','%',point.gpu*100,null,null,null,null,elapsed],
        [...metadata,'trace','Browser','App tensor buffers','MiB',point.mem,null,null,null,null,elapsed]
      );
    }
  }
  downloadCsv('inferbench-benchmark.csv',columns,records);
}
fillCapacity('ram',knownRam);
$('confirmRam').onclick=()=>$('ram').focus();
$('confirmVram').onclick=()=>$('vram').focus();
for (const id of ['ram','vram','freeVram','availableRam','nativeLimit']) $(id).addEventListener('input',() => {
  editedCapacity.add(id);
  memorySources[id] = 'Manually entered';
  updateInputs();
});
for (const id of ['arch','topology','context','target','sequences','overhead']) $(id).addEventListener('input',()=>{
  if(id!=='target'&&selectedHardware&&(simulationResult||current?.simulated))
    resetBenchmarkForHardware('Settings changed. Run a simulation for this scenario.');
  updateInputs();
});
for(const id of ['query','resultSort','resultOrder',...modelFilterFields]) $(id).addEventListener('input',renderResults);
$('modelFiltersOpen').addEventListener('click',()=>$('modelFiltersDialog').showModal());
$('resetModelFilters').addEventListener('click',()=>{
  for(const id of modelFilterFields) $(id).value='';
  renderResults();
});
$('exportModelFit').addEventListener('click',exportModelFitCsv);
$('exportBenchmark').addEventListener('click',exportBenchmarkCsv);
$('run').addEventListener('click',runBenchmark);
$('stop').addEventListener('click',() => {
  if (!current) return;
  $('stop').disabled = true;
  $('stage').textContent = 'Stopping benchmark…';
  current.abort();
  refreshDiagnostics();
});
detect().catch(() => {
  if(selectedHardware) return;
  detected.cpuLabel = logical + ' browser threads';
  detected.gpuLabel = 'Browser detection unavailable';
  $('run').disabled = false;
  $('state').textContent = 'Ready';
  $('stage').textContent = 'CPU benchmark available.';
  updateInputs();
  drawTrace();
});

function assignMemory(id,value,source) {
  if (editedCapacity.has(id)) return;
  if (/^(Imported|Hardware catalog)/.test(memorySources[id] || '') && /Estimated from GPU model|Reported device-local/.test(source)) return;
  $(id).value=String(value); memorySources[id]=source;
}
$('gpuCandidates').addEventListener('change',()=>{
  if (!$('gpuCandidates').value) return;
  editedCapacity.delete('vram'); assignMemory('vram',Number($('gpuCandidates').value),'Selected GPU model capacity'); updateInputs();
});
$('redetect').addEventListener('click',()=>{
  const needsDetection=!detected.cpuLabel;
  setSelectedHardware(null);
  if(needsDetection) detect().catch(()=>updateInputs());
});
function selectImportedGpu() {
  if(selectedHardware) return;
  const selected=$('reportGpu').value;
  if(selected==='') return;
  const gpu=importedGpus[Number(selected)];
  assignMemory('vram',gpu.total,'Imported NVIDIA total: '+gpu.name);
  assignMemory('freeVram',gpu.free,'Imported free VRAM snapshot: '+importedAt+' · '+gpu.name);
  $('importStatus').textContent='Selected '+gpu.name+'. Manual overrides retained. Browser benchmark adapter remains separate.';
  updateInputs();
}
$('reportGpu').addEventListener('change',selectImportedGpu);
$('report').addEventListener('change',async()=>{
  const file=$('report').files[0]; if(!file)return;
  try {
    if(file.size>1024*1024) throw new Error('Report exceeds 1 MiB.');
    const parsed=parseGpuReport(await file.text());
    importedGpus=parsed; importedAt=new Date().toLocaleString();
    $('reportGpu').replaceChildren(new Option('Select GPU',''));
    parsed.forEach((gpu,i)=>$('reportGpu').add(new Option(gpu.name+' · '+gib(gpu.total),i)));
    $('importStatus').textContent=parsed.length+' GPUs parsed locally. Select the GPU used by your native runner.';
    if(parsed.length===1){$('reportGpu').value='0';selectImportedGpu();}
  } catch(error) { $('importStatus').textContent='Report rejected: '+error.message+' Existing inputs retained.'; }

});

function showModelDetails(entry,result){
  const [name,tag,quant,gb,total,active,layout,notes]=entry;
  $('modelTitle').textContent=name+' · '+quant;
  const detail=$('modelDetail');detail.replaceChildren();
  const paragraph=text=>{const p=document.createElement('p');p.textContent=text;detail.append(p);};
  paragraph(notes.description);paragraph(notes.qualitative);
  const dl=document.createElement('dl');
  for(const [label,value] of [
    ['Build',tag],['Published weight size',gb+' GB decimal · '+gib(result.weights)],
    ['Total / active parameters',total+'B / '+active+'B'],['KV architecture',notes.cache],
    ['Selected context',nativeProfile().tokens+' tokens × '+nativeProfile().sequences+' sequences'],
    ['Weight / KV / overhead',gib(result.weights)+' / '+gib(result.kv)+' / '+gib(result.overhead)],
    ['Total working set',gib(result.workset)],['Theoretical Est.',names[result.verdict]],
    [$('benchmarkEstimateHeading').textContent,estimateLabel(result.benchmarkVerdict)],
    [$('speedHeading').textContent,formatSpeed(result.rate)]]){
    const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;dl.append(dt,dd);
  }detail.append(dl);paragraph(result.reason);if(result.fitDetails) paragraph(result.fitDetails);
  if(result.prompt) paragraph(result.prompt);
  paragraph(notes.caution);
  const link=document.createElement('a');
  link.href='https://ollama.com/library/'+tag;link.target='_blank';link.rel='noreferrer';
  link.textContent='Published build on Ollama';
  detail.append(link);
  $('modelDialog').showModal();
}
$('advancedOpen').addEventListener('click',()=>$('advancedDialog').showModal());
for(const button of document.querySelectorAll('[data-close]'))button.addEventListener('click',()=>$(button.dataset.close).close());
