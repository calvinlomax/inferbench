const $ = id => document.getElementById(id);
const GiB = 2 ** 30, MiB = 2 ** 20;
const knownRam = Number(navigator.deviceMemory) || 0;
const logical = Number(navigator.hardwareConcurrency) || 1;
const workerCount = Math.min(8, Math.max(1, logical));
const detected = {arch:'', topology:'', renderer:'', adapter:null, vram:0};
const editedCapacity = new Set();
const measured = {cpu:{}, gpu:{}};
const names = ['Unlikely Fit', 'Possible Fit', 'Uncertain Fit', 'Likely Fit'];
const benchmarkNames = ['Insufficient Memory','Partial GPU Fit','Undetermined','Full GPU Fit','Not Benchmarked'];
const hardwareFields = ['arch','topology','ram','vram','freeVram','availableRam','nativeLimit'];
let selectedHardware = null, autoHardwareInputs = null, detectionVersion = 0;
const memorySources = {};
let importedGpus = [], importedAt = ''; 
const stages = {matmul:'FP32 matrix multiplication', attention:'Causal attention', decode:'Packed Q4 matrix–vector', copy:'Streaming memory copy'};
const workload = Object.keys(stages);
const tracking = {cpu:false, gpu:false, bytes:0, peak:0, cursor:0, cpuTime:0, gpuTime:0, interval:0, points:[]};
let current = null, assessed = false;
const simulationEngine = createSimulationEngine(simulationCalibration);
let simulationResult = null;
let graphPaused = false, graphResetAt = 0;
const visibleSeries = {cpu:true,gpu:true,mem:true};

const metricSpec = [
  ['matmul','FP32 matmul','GFLOP/s'],['attention','Causal attention','queries/s'],
  ['decode','Q4 decode','Gweights/s'],['copy','Memory copy','GB/s']
];
for (const [stage,label,unit] of metricSpec) {
  const box=document.createElement('div');box.className='metric';
  const title=document.createElement('small');title.textContent=label+' · '+unit;
  const cpu=document.createElement('div');cpu.innerHTML='CPU <b id="cpu-'+stage+'">—</b>';
  const gpu=document.createElement('div');gpu.innerHTML='GPU <b id="gpu-'+stage+'">—</b>';
  const ratio=document.createElement('small');ratio.id='speedup-'+stage;ratio.textContent='GPU speedup —';
  box.append(title,cpu,gpu,ratio);$('metrics').append(box);
}
for (let i = names.length - 1; i >= 0; i--) $('filter').add(new Option(names[i], i));

const number = (value, digits=1) => value.toLocaleString(undefined,{maximumFractionDigits:digits});
function updateMetrics() {
  for (const [stage,,unit] of metricSpec) {
    for (const device of ['cpu','gpu']) {
      const value=measured[device][stage];
      $(device+'-'+stage).textContent=value===null?'Unavailable':value?number(value,value<10?2:1)+' '+unit:'—';
    }
    const c=measured.cpu[stage],g=measured.gpu[stage];
    $('speedup-'+stage).textContent=c>0&&g>0?'GPU speedup '+number(g/c,2)+'×':'GPU speedup —';
  }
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
function sample(simulatedPoint) {
  const now=performance.now(),delta=Math.max(1,now-tracking.interval);
  integrate(now);
  if (!graphPaused) {
    const point=simulatedPoint??{cpu:Math.min(1,tracking.cpuTime/delta),gpu:Math.min(1,tracking.gpuTime/delta),mem:tracking.bytes/MiB};
    tracking.points.push({time:now,...point});
    tracking.points=tracking.points.filter(point=>now-point.time<=120500&&point.time>=graphResetAt);
  }
  tracking.interval=now;tracking.cpuTime=tracking.gpuTime=0;
  const heap=performance.memory?.usedJSHeapSize;
  $('alloc').textContent=(selectedHardware?'Modeled working set ':'Tensor buffers ')+number(tracking.bytes/MiB)+' MiB · peak '+number(tracking.peak/MiB)+' MiB'+
    (selectedHardware?'':' · JS heap '+(Number.isFinite(heap)?'≈ '+number(heap/MiB)+' MiB':'unavailable'));
  drawTrace();
}
function renderWorkloadChart() {
  const canvas=$('trace'),w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h||!simulationResult?.contexts?.length)return;
  const dpr=Math.min(devicePixelRatio||1,2),width=Math.round(w*dpr),height=Math.round(h*dpr);
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const left=58,right=w-58,top=34,bottom=h-32,rows=simulationResult.contexts;
  const maxMem=Math.max(...rows.map(row=>row.memory[2]||0),1);
  const rates=rows.flatMap(row=>[row.prompt[2]||0,row.decode[2]||0]);
  const maxRate=Math.max(...rates,1);
  const x=(context)=>left+(Math.log2(context/rows[0].context)/Math.log2(rows.at(-1).context/rows[0].context))*(right-left);
  const yMem=value=>bottom-(value/maxMem)*(bottom-top);
  const yRate=value=>bottom-(value/maxRate)*(bottom-top);
  ctx.font='11px system-ui';
  for(let i=0;i<=4;i++){
    const y=bottom-(bottom-top)*i/4;
    ctx.strokeStyle='#345057';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
    ctx.fillStyle='#aec9cf';ctx.textAlign='right';ctx.fillText(number(maxMem*i/4,1)+' GiB',left-7,y+3);
    ctx.textAlign='left';ctx.fillText(number(maxRate*i/4,0)+' tok/s',right+7,y+3);
  }
  ctx.fillStyle='#c3dce0';ctx.textAlign='left';ctx.fillText('Memory / headroom (GiB)',left,15);
  ctx.textAlign='right';ctx.fillText('Prompt / decode (tok/s)',right,15);
  for(const row of rows){
    ctx.fillStyle='#a9c7cc';ctx.textAlign='center';ctx.fillText(row.context>=1024?(row.context/1024)+'k':row.context,x(row.context),h-10);
  }
  const band=(selector,color,scale)=>{
    ctx.beginPath();rows.forEach((row,index)=>{const point=row[selector];if(point[2]==null)return;const px=x(row.context),py=scale(point[2]);index?ctx.lineTo(px,py):ctx.moveTo(px,py);});
    for(let index=rows.length-1;index>=0;index--){const point=rows[index][selector];if(point[0]!=null)ctx.lineTo(x(rows[index].context),scale(point[0]));}
    ctx.closePath();ctx.fillStyle=color+'22';ctx.fill();
  };
  band('memory','#ffb45c',yMem);band('prompt','#ab91ff',yRate);band('decode','#37e0bd',yRate);
  const line=(selector,color,scale)=>{
    ctx.beginPath();rows.forEach((row,index)=>{const value=row[selector][1];if(value==null)return;const px=x(row.context),py=scale(value);index?ctx.lineTo(px,py):ctx.moveTo(px,py);});
    ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.stroke();
  };
  line('memory','#ffb45c',yMem);line('prompt','#ab91ff',yRate);line('decode','#37e0bd',yRate);
  const live=simulationResult.timeline?.[simulationResult.liveIndex??0];
  if(live){
    const liveContext=nativeProfile().tokens;
    const row=rows.reduce((best,candidate)=>Math.abs(candidate.context-liveContext)<Math.abs(best.context-liveContext)?candidate:best,
      rows[0]);
    const px=x(row.context);
    ctx.strokeStyle='#f6f7f8';ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle='#f6f7f8';ctx.textAlign='center';ctx.fillText('live draw',px,top-8);
  }
  ctx.fillStyle='#c3dce0';ctx.textAlign='left';ctx.fillText('Median line · shaded 90% prediction interval',left,28);
  $('traceScale').textContent='Context length (tokens) · memory and headroom left · prompt and decode throughput right';
  canvas._workloadPlot={left,right,top,bottom,rows,x,yMem,yRate,maxMem,maxRate};
}
function applySimulatedSample(sample) {
  if(!sample)return;
  measured.gpu={
    matmul:sample.matmul,attention:sample.attention,decode:sample.decode,copy:sample.copy
  };
  measured.cpu={matmul:null,attention:null,decode:null,copy:null};
  setBytes(sample.memory*GiB);
  updateMetrics();
  $('alloc').textContent='Modeled inference memory · '+gib(sample.memory)+' · headroom '+gib(sample.headroom);
}
function drawTrace() {
  if(selectedHardware&&simulationResult?.contexts){renderWorkloadChart();return;}
  const canvas=$('trace'),w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const dpr=Math.min(devicePixelRatio||1,2),width=Math.round(w*dpr),height=Math.round(h*dpr);
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  const ctx=canvas.getContext('2d');if(!ctx)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
  const left=42,right=w-48,top=30,bottom=h-28,span=Number($('traceWindow').value)*1000;
  const latest=graphPaused?tracking.points.at(-1)?.time:performance.now();
  const end=latest??performance.now();
  const samples=tracking.points.filter(p=>p.time>=end-span);
  const maxMem=Math.max(32,Math.ceil(Math.max(...samples.map(p=>p.mem),0)/32)*32);
  const percent=$('traceUnit').value==='percent',memGiB=$('memoryUnit').value==='GiB';
  ctx.font='11px system-ui';ctx.lineWidth=1;
  for(let i=0;i<=4;i++){
    const y=bottom-(bottom-top)*i/4;
    ctx.strokeStyle='#345057';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
    ctx.fillStyle='#aec9cf';ctx.textAlign='right';ctx.fillText(percent?`${i*25}%`:(i/4).toFixed(2),left-6,y+3);
    ctx.textAlign='left';ctx.fillText(number(maxMem*i/4/(memGiB?1024:1),memGiB?2:0),right+6,y+3);
  }
  ctx.fillStyle='#c3dce0';ctx.textAlign='left';ctx.fillText(percent?'Activity %':'Activity 0–1',left,15);
  ctx.textAlign='right';ctx.fillText('Buffers '+(memGiB?'GiB':'MiB'),right,15);
  for(let i=0;i<=4;i++){const x=left+(right-left)*i/4;ctx.strokeStyle='#29434a';ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();ctx.fillStyle='#a9c7cc';ctx.textAlign='center';ctx.fillText('-'+Math.round(span/1000*(1-i/4))+'s',x,h-8);}
  const x=p=>left+(p.time-(end-span))*(right-left)/span;
  const series=[['cpu','#ab91ff',p=>p.cpu],['gpu','#37e0bd',p=>p.gpu],['mem','#ffb45c',p=>p.mem/maxMem]];
  for(const [key,color,value] of series){
    if(!visibleSeries[key])continue;
    const segments=[[]];
    for(const point of samples){
      if(point[key]===null){if(segments.at(-1).length)segments.push([]);}
      else segments.at(-1).push(point);
    }
    for(const segment of segments.filter(points=>points.length)){
      const line=()=>segment.forEach((p,i)=>{
        const y=bottom-Math.min(1,value(p))*(bottom-top);
        if(i)ctx.lineTo(x(p),y);else ctx.moveTo(x(p),y);
      });
      ctx.beginPath();line();
      ctx.lineTo(x(segment.at(-1)),bottom);ctx.lineTo(x(segment[0]),bottom);ctx.closePath();ctx.fillStyle=color+'28';ctx.fill();
      ctx.beginPath();line();ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.stroke();
    }
  }
  $('traceScale').textContent='Activity '+(percent?'%':'0–1')+' (left) · buffers '+(memGiB?'GiB':'MiB')+' (right) · last '+span/1000+' s';
  canvas._plot={left,right,top,bottom,span,end,samples};
}
$('trace').addEventListener('pointermove',event=>{
  const canvas=$('trace');
  if(canvas._workloadPlot){
    const p=canvas._workloadPlot,bounds=canvas.getBoundingClientRect(),xPos=event.clientX-bounds.left;
    if(xPos<p.left||xPos>p.right){$('traceTooltip').hidden=true;return;}
    const row=p.rows.reduce((best,candidate)=>Math.abs(p.x(candidate.context)-xPos)<Math.abs(p.x(best.context)-xPos)?candidate:best);
    const interval=(values,unit)=>values[1]==null?'unavailable':number(values[1],unit==='GiB'?2:1)+' '+unit+' ('+number(values[0],unit==='GiB'?2:1)+'–'+number(values[2],unit==='GiB'?2:1)+')';
    $('traceTooltip').textContent=row.context.toLocaleString()+' tokens · memory '+interval(row.memory,'GiB')+' · prompt '+interval(row.prompt,'tok/s')+' · decode '+interval(row.decode,'tok/s')+
      ' · full '+number(row.full*100,0)+'% · partial '+number(row.partial*100,0)+'%';
    $('traceTooltip').style.left=Math.min(xPos+12,bounds.width-300)+'px';$('traceTooltip').style.top='34px';$('traceTooltip').hidden=false;return;
  }
  const p=canvas._plot;if(!p?.samples.length)return;
  const bounds=canvas.getBoundingClientRect(),x=event.clientX-bounds.left;
  if(x<p.left||x>p.right){$('traceTooltip').hidden=true;return;}
  const time=p.end-p.span+(x-p.left)/(p.right-p.left)*p.span;
  const point=p.samples.reduce((best,candidate)=>Math.abs(candidate.time-time)<Math.abs(best.time-time)?candidate:best);
  const memory=$('memoryUnit').value==='GiB'?number(point.mem/1024,3)+' GiB':number(point.mem,1)+' MiB';
  const activity=value=>value===null?'unavailable':number(value*100,0)+'%';
  $('traceTooltip').textContent='CPU '+activity(point.cpu)+' · GPU '+activity(point.gpu)+' · memory '+memory;
  $('traceTooltip').style.left=Math.min(x+12,bounds.width-260)+'px';$('traceTooltip').style.top='26px';$('traceTooltip').hidden=false;
});
$('trace').addEventListener('pointerleave',()=>$('traceTooltip').hidden=true);
for(const id of ['traceWindow','traceUnit','memoryUnit'])$(id).addEventListener('change',drawTrace);
$('traceSettings').addEventListener('click',()=>$('traceSettingsDialog').showModal());
$('traceLegend').addEventListener('click',event=>{const button=event.target.closest('[data-series]');if(!button)return;const key=button.dataset.series;visibleSeries[key]=!visibleSeries[key];button.setAttribute('aria-pressed',String(visibleSeries[key]));drawTrace();});
$('pause').addEventListener('click',()=>{graphPaused=!graphPaused;$('pause').textContent=graphPaused?'Resume graph':'Pause graph';drawTrace();});
$('resetGraph').addEventListener('click',()=>{tracking.points=[];tracking.peak=0;graphResetAt=performance.now();drawTrace();});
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
  detected.gpuLabel = (renderer || (adapter ? 'Adapter identity hidden' : 'Adapter unavailable')) +
    (detected.adapter ? ' · WebGPU' : fallbackAdapter ? ' · software adapter skipped' : ' · WebGPU unavailable');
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
  let engine;
  const workerEngine=factory(calibration);
  self.onmessage=({data})=>{
    try {
      if(data.workload){self.postMessage({workload:workerEngine.simulateWorkload(data.workload)});}
      else if(data.input){engine=workerEngine.create(data.input);self.postMessage({ready:true});}
      else self.postMessage(engine.step(data.size));
    } catch(error) {self.postMessage({type:'error',message:error.message});}
  };
}
function renderSimulationConditions(result) {
  const values=$('simulationConditionValues');
  values.replaceChildren();
  $('simulationConditions').hidden=!result;
  if(!result) return;
  const entries=[
    ['host','Usable system RAM',gib],['gpu','Available GPU memory',gib],
    ['cpuUtilization','CPU compute utilization',percent],['gpuUtilization','GPU compute utilization',percent],
    ['thermal','Thermal speed retained',percent],['efficiency','Allocation efficiency',percent],
    ['overhead','Base runtime overhead',gib]
  ];
  function percent(value){return number(value*100,1)+'%';}
  for(const [key,label,format] of entries){
    const [lo,median,hi]=result.conditions[key];
    const row=document.createElement('div');
    const name=document.createElement('dt'), reading=document.createElement('dd');
    name.textContent=label;
    reading.textContent=median===null?'Unavailable':format(median)+' ('+format(lo)+'–'+format(hi)+')';
    row.append(name,reading);
    values.append(row);
  }
}
async function simulateBenchmark(run, hardware) {
  const seedField=$('simulationSeed');
  if(!seedField.validity.valid) throw new Error('Enter a replay seed between 0 and 4294967295.');
  const seed=seedField.value===''?crypto.getRandomValues(new Uint32Array(1))[0]:Number(seedField.value);
  const {tokens,sequences,overhead}=nativeProfile();
  const query=$('query').value.trim().toLowerCase();
  const traceIndex=Math.max(0,catalog.findIndex(entry=>entry[0].toLowerCase().includes(query)));
  const entry=catalog[traceIndex];
  const m=NativeMemory.demand(entry,tokens,sequences,overhead);
  const [layers,heads,dim,full=layers,window=0,fixed=0,fullWidth=heads*dim]=entry[6];
  const workloadModel={weights:m.weights,workingWeights:m.workingWeights,active:m.activeWeights,
    quant:m.quant,moe:m.moe,layout:entry[6],layers,hiddenWidth:fullWidth,
    attentionGFlops:4*fullWidth*(full*tokens+(layers-full)*Math.min(tokens,window))/1e9};
  const input={hardware,config:{tokens,overhead,sequences,target:profile().target},seed};
  const contexts=[512,1024,2048,4096,8192,16384,32768,65536].filter(context=>context<=Math.max(32768,tokens*16));
  $('simulationRunSeed').textContent='Last run seed '+seed+' · model v'+simulationCalibration.version;
  const started=performance.now();
  let worker, url, fallback, result;
  const batchSize=8;
  try {
    if(typeof Worker==='function'){
      try {
        const script='('+simulationWorkerMain.toString()+')('+createSimulationEngine.toString()+','+JSON.stringify(simulationCalibration)+');';
        url=URL.createObjectURL(new Blob([script],{type:'text/javascript'}));
        worker=new Worker(url);
        await workerMessage(worker,run,()=>worker.postMessage({input}));
      } catch {
        worker?.terminate();
        worker=null;
        active(run);
      }
    }
    const workloadInput={hardware,config:input.config,model:workloadModel,contexts,seed};
    if(worker){
      try {result=(await workerMessage(worker,run,()=>worker.postMessage({workload:workloadInput}))).workload;}
      catch {worker.terminate();worker=null;}
    }
    if(!worker) result=simulationEngine.simulateWorkload(workloadInput);
    active(run);
    simulationResult=result;
    renderWorkloadChart();
    renderSimulationConditions(result);
    $('progress').max=10000;
    $('state').textContent='Running simulation';
    const simulationStarted=performance.now();
    while(performance.now()-simulationStarted<10000){
      active(run);
      simulationResult.liveIndex=Math.min(result.timeline.length-1,
        Math.floor((performance.now()-simulationStarted)/10000*result.timeline.length));
      applySimulatedSample(result.timeline[simulationResult.liveIndex]);
      renderWorkloadChart();
      $('progress').value=performance.now()-simulationStarted;
      $('stage').textContent='Stochastic draw '+(simulationResult.liveIndex+1)+' of '+result.timeline.length+
        ' · context profiles '+result.contexts.length;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    active(run);
    assessed=true;
    simulationResult.liveIndex=result.timeline.length-1;
    applySimulatedSample(result.timeline.at(-1));
    renderWorkloadChart();
    $('progress').value=10000;
    $('state').textContent='Simulation complete';
    $('stage').textContent=result.samples+' stochastic draws · '+catalog[traceIndex][0]+' · context profiles '+result.contexts.length;
  } finally {
    worker?.terminate();
    if(url) URL.revokeObjectURL(url);
  }
}

async function runBenchmark() {
  if (current) return;
  const run = new AbortController();
  current = run;
  simulationResult = null;
  renderSimulationConditions(null);
  assessed = false;
  measured.cpu = {};
  measured.gpu = {};
  tracking.points = [];
  graphResetAt=performance.now();
  tracking.peak = 0;
  tracking.cursor = tracking.interval = performance.now();
  tracking.cpuTime = tracking.gpuTime = 0;
  setBytes(0);
  updateMetrics();
  renderResults();
  $('progress').value = 0;
  $('progress').max = detected.adapter ? 8 : 4;
  $('run').disabled = true;
  $('stop').disabled = false;
  $('state').textContent = 'Running';
  sample();
  const simulatedHardware=selectedHardware;
  const ticker = simulatedHardware?null:setInterval(()=>{if(!run.hardwareChanged) sample();},200);
  const issues = new Set();
  const startedAt=performance.now();
  let device, workerUrl, pressureObserver;
  try {
    if(simulatedHardware){
      $('pressure').textContent='CPU pressure · unavailable in simulation';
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
    $('run').disabled = false;
    if(run.hardwareChanged) resetBenchmarkForHardware();
    else {
      setPhase('cpu',false); setPhase('gpu',false);
      setBytes(0); sample();
      updateMetrics();
      $('stop').disabled = true;
      renderResults();
    }
  }
}
function resetBenchmarkForHardware() {
  if(current){
    current.hardwareChanged=true;
    current.abort();
  }
  measured.cpu = {};
  measured.gpu = {};
  assessed = false;
  simulationResult = null;
  renderSimulationConditions(null);
  tracking.points = [];
  tracking.peak = 0;
  tracking.bytes = 0;
  tracking.cpuTime = tracking.gpuTime = 0;
  tracking.cpu=tracking.gpu=false;
  graphPaused=false;
  $('pause').textContent='Pause graph';
  tracking.cursor = tracking.interval = performance.now();
  graphResetAt = performance.now();
  updateMetrics();
  $('traceTooltip').hidden=true;
  $('progress').value=0;
  $('progress').max=1;
  $('stop').disabled=true;
  $('pressure').textContent='CPU pressure · waiting for a run';
  $('alloc').textContent=selectedHardware?'Simulated buffer use will appear during the run.':'Tensor buffers and JavaScript heap will appear during the run.';
  $('state').textContent=current?'Resetting':'Ready';
  $('stage').textContent=selectedHardware?'Ready to simulate the selected hardware.':'Ready to measure the local browser.';
  if(!current) $('run').disabled=false;
  renderResults();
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
  const ram = capacity('ram');
  const autoRam = !selectedHardware && isDetectedCapacity('ram',knownRam);
  const deviceName=selectedHardware?.name||globalThis.hardwareWorkspace?.identify(detected)||'Local device';
  $('deviceInfo').textContent=deviceName;
  $('cpuInfo').textContent=selectedHardware?.cpu||detected.cpuLabel||'Unknown';
  $('gpuInfo').textContent=selectedHardware?.gpu||detected.gpuLabel||'Unknown';
  $('hardwareBandwidthRow').hidden=!selectedHardware;
  if(selectedHardware){
    const {mode,cpuBandwidth,gpuBandwidth}=selectedHardware;
    const bandwidth=value=>value>0?number(value)+' GB/s':'Unknown';
    $('hardwareBandwidth').textContent=mode==='unified'?'Shared '+bandwidth(gpuBandwidth||cpuBandwidth)
      :'CPU '+bandwidth(cpuBandwidth)+' · GPU '+bandwidth(gpuBandwidth);
  }
  $('telemetry-title').textContent='Live Benchmark – '+deviceName;
  $('telemetrySource').textContent=selectedHardware?'Catalog-based simulation':'Measured on this browser tab';
  $('telemetryNote').textContent=selectedHardware
    ?'The trace samples modeled CPU/GPU activity and memory demand. Model speeds show the central 90% prediction interval for successful, estimable placements.'
    :'The timeline shows browser workload activity and the app’s own allocations.';
  $('simulationOptions').hidden=!selectedHardware;
  const leftAxis=$('traceUnit'),rightAxis=$('memoryUnit');
  const axisOptions=selectedHardware
    ? {left:[['memory','Memory / headroom (GiB)']],right:[['throughput','Prompt / decode (tok/s)']]}
    : {left:[['percent','Activity %'],['fraction','Activity 0–1']],right:[['MiB','MiB'],['GiB','GiB']]};
  const preserve=(select,options)=>{const value=select.value;select.replaceChildren(...options.map(([key,label])=>new Option(label,key)));select.value=options.some(([key])=>key===value)?value:options[0][0];};
  preserve(leftAxis,axisOptions.left);preserve(rightAxis,axisOptions.right);
  $('traceUnitLabel').firstChild.textContent=selectedHardware?'Memory axis':'Left axis';
  $('memoryUnitLabel').firstChild.textContent=selectedHardware?'Throughput axis':'Right axis';
  $('benchmarkEstimateHeading').textContent=selectedHardware?'Simulated Est.':'Computed Est.';
  $('speedHeading').textContent=selectedHardware?'Simulated speed estimate':'Browser-derived speed estimate';
  $('run').textContent=selectedHardware?'Run simulation':'Run benchmark';
  $('ramInfo').textContent = ram?gib(ram):selectedHardware?.aggregateRam?gib(selectedHardware.aggregateRam)+' rack total':'Unknown';
  $('ramSource').textContent = memorySources.ram || (autoRam ? 'Browser RAM hint' : ram ? 'Manually entered' : 'Unknown');
  $('vramSource').textContent = mode==='cpu'?'No GPU selected':disabled ? 'Uses system RAM' : memorySources.vram || 'Unknown';
  for (const id of ['freeVram','availableRam','nativeLimit']) $(id+'Source').textContent = memorySources[id] || ($(id).value!=='' ? 'Manually entered' : 'Optional; unknown');
  for (const id of ['ram','vram','freeVram','availableRam','nativeLimit']) {
    const source=$(id+'Source').textContent;
    $(id).placeholder=source==='Unknown'||source==='Optional; unknown'?(selectedHardware?'Unknown':'Input estimate'):'';
  }
  $('freeVram').disabled = disabled;
  $('nativeLimit').disabled = !['unified','integrated'].includes(mode);
  const b = nativeProfile().budgets;
  $('budgetNote').textContent = b.label + ' · GPU budget ' + (b.gpu===null?'Unknown':gib(b.gpu)) + ' · CPU budget ' + (b.host===null?'Unknown':gib(b.host)) + (optionalCapacity('availableRam')===null?' (estimated: RAM minus 20%, at least 2 GiB)':' (available RAM, bounded by installed RAM)');
  $('memHint').textContent = 'Native memory estimates; no browser allocation probes. FP16 KV. Runner-specific allocations remain estimates.';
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
}
function profile() { return {tokens:Number($('context').value),target:Number($('target').value)}; }
function modelDemand(entry, tokens) { return NativeMemory.demand(entry,tokens,Number($('sequences').value)||1,Number($('overhead').value)||0); }
function optionalCapacity(id) { return $(id).value!=='' && $(id).validity.valid ? Number($(id).value) : null; }
function nativeProfile() {
  const mode=topology();
  return {mode,tokens:Number($('context').value),sequences:Math.max(1,Math.min(128,Number($('sequences').value)||1)),overhead:Math.max(0,Number($('overhead').value)||0),budgets:NativeMemory.budgets({mode,ram:capacity('ram'),available:optionalCapacity('availableRam'),total:capacity('vram'),free:optionalCapacity('freeVram'),limit:optionalCapacity('nativeLimit')})};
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
function estimate(entry, p, index) {
  const n=nativeProfile(), r=NativeMemory.assess(entry,n), m=r.m;
  const verdict=r.kind==='full'?3:r.kind==='split'||r.maxContext>0?1:r.kind==='unknown'?2:0;
  const reason=r.kind==='unknown'?'The GPU or host capacity needed to determine fit is unavailable.'
    :r.kind==='full'?'Estimated full GPU allocation fits. Native runner support and actual allocations unverified.'
    :r.kind==='split'?'Estimated layer offload: GPU '+gib(r.gpu)+'; CPU '+gib(r.host)+'. '+r.layers+' layers on GPU; all KV on GPU; host staging 0.5 GiB.'+(r.sharedTotal?' Shared pool total '+gib(r.sharedTotal)+' (counted once).':'')
    :'Selected workload exceeds the checked placement budgets.';
  if(selectedHardware){
    const prediction=assessed?simulationResult?.contexts.find(row=>row.context===p.tokens)||
      simulationResult?.contexts.reduce((best,row)=>Math.abs(row.context-p.tokens)<Math.abs(best.context-p.tokens)?row:best,
        simulationResult.contexts[0]):null;
    const percent=value=>number(value*100,0)+'%';
    const rate=prediction?.decode[1]!=null?[prediction.decode[0],prediction.decode[2]]:null;
    const prompt=prediction?.prompt[1]!=null
      ?'Estimated prompt processing '+formatSpeed([prediction.prompt[0],prediction.prompt[2]])+
        ' (90% prediction interval, conditional on successful placements).':'';
    return {...m,verdict,reason,rate,prompt,
      speedNote:rate?'Median '+number(prediction.decode[1])+' tok/s · 90% prediction interval':prediction?'Throughput unavailable':'',
      benchmarkVerdict:prediction?(prediction.success>=.9?3:prediction.success>=.5&&prediction.partial>=.5?1:prediction.success<=.1?0:2):4,
      fitNote:prediction?percent(prediction.full)+' full · '+percent(prediction.split)+' partial'+
        (prediction.success<1?' · '+percent(1-prediction.success)+' unresolved':''):'',
      fitDetails:prediction?'Full GPU fit '+percent(prediction.full)+' (95% sampling interval '+
        prediction.fullCI.map(percent).join('–')+'). Full or partial GPU fit '+percent(prediction.success)+
        ' (95% sampling interval '+prediction.successCI.map(percent).join('–')+'). '+
        simulationResult.samples+' stochastic draws contributed to this context.':''};
  }
  const cpu=assessed?speed('cpu',m):null, gpu=assessed?speed('gpu',m):null;
  const split=r.kind==='split'&&splitSpeed(cpu,gpu,r.layers/entry[6][0]);
  const rate=split||gpu||cpu;
  const benchmarkVerdict=!assessed?4:r.kind==='exceeds'?0:r.kind==='full'&&gpu?3:split?1:2;
  const speedNote=rate
    ?(split?'CPU/GPU split':gpu?'GPU':'CPU')+' · '+(rate[0]>=p.target?'Likely meets':rate[1]<p.target?'Below':'May meet')+' '+p.target+' tok/s target'
    :assessed?'Decode evidence unavailable':'';
  return {...m,verdict,benchmarkVerdict,reason:reason+(r.maxContext?' Largest justified context ≤ selected: '+r.maxContext+' tokens per sequence.':''),rate,speedNote};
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
  cell.colSpan = 9;
  cell.className = 'empty';
  cell.textContent = text;
  return row;
}
function cell(row, title, secondary) {
  const column = row.insertCell();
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
function renderResults() {
  const rows = $('rows'), summary = $('summary');
  rows.replaceChildren();
  summary.replaceChildren();
  const p = profile();
  const ranked = catalog.map((entry,index) => ({entry,result:estimate(entry,p,index)})).sort((a,b) =>
    b.result.verdict-a.result.verdict || a.result.workset-b.result.workset);
  const fragment = document.createDocumentFragment();
  let count = 0;
  const filter = $('filter').value, query = $('query').value.trim().toLowerCase();
  for (let i=names.length-1;i>=0;i--) summary.append(badge(i,ranked.filter(row => row.result.verdict===i).length));
  for (const {entry,result} of ranked) {
    const [name,tag,quant] = entry;
    if ((filter !== '' && result.verdict !== Number(filter)) || ![name,tag,quant].join(' ').toLowerCase().includes(query)) continue;
    const row = document.createElement('tr');
    const link = document.createElement('a');
    link.textContent = name;
    link.href = 'https://ollama.com/library/' + tag;
    link.target = '_blank';
    link.rel = 'noreferrer';
    cell(row,link,quant + (result.moe ? ' · MoE' : ''));
    cell(row,gib(result.weights));
    cell(row,gib(result.kv));
    cell(row,gib(result.overhead),'Base + 8% weights');
    cell(row,gib(result.workset));
    cell(row,formatSpeed(result.rate),result.speedNote);
    cell(row,badge(result.verdict));
    cell(row,benchmarkNames[result.benchmarkVerdict],result.fitNote);
    const details=document.createElement('button');details.className='button';details.type='button';details.textContent='View details';details.addEventListener('click',()=>showModelDetails(entry,result));cell(row,details);
    fragment.append(row);
    count++;
  }
  rows.append(count ? fragment : emptyRow('No model builds match these filters.'));
  $('resultsNote').textContent = count + ' of ' + catalog.length + ' builds · ' + number(p.tokens,0) + ' token context · ' + p.target + ' tok/s target · '+nativeProfile().sequences+' sequences · native fit is estimated';
}
fillCapacity('ram',knownRam);
for (const id of ['ram','vram','freeVram','availableRam','nativeLimit']) $(id).addEventListener('input',() => {
  editedCapacity.add(id);
  memorySources[id] = 'Manually entered';
  updateInputs();
});
for (const id of ['arch','topology','context','target','sequences','overhead']) $(id).addEventListener('input',()=>{
  if(selectedHardware&&(simulationResult||current)) resetBenchmarkForHardware();
  updateInputs();
});
for (const id of ['query','filter']) $(id).addEventListener('input',renderResults);
$('run').addEventListener('click',runBenchmark);
$('stop').addEventListener('click',() => {
  if (!current) return;
  $('stop').disabled = true;
  $('stage').textContent = 'Stopping benchmark…';
  current.abort();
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
    [$('benchmarkEstimateHeading').textContent,benchmarkNames[result.benchmarkVerdict]],
    [$('speedHeading').textContent,formatSpeed(result.rate)]]){
    const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;dl.append(dt,dd);
  }detail.append(dl);paragraph(result.reason);if(result.fitDetails) paragraph(result.fitDetails);
  if(result.prompt) paragraph(result.prompt);
  paragraph(notes.caution);
  $('modelDialog').showModal();
}
$('advancedOpen').addEventListener('click',()=>$('advancedDialog').showModal());
for(const button of document.querySelectorAll('[data-close]'))button.addEventListener('click',()=>$(button.dataset.close).close());
