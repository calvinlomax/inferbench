// Kept self-contained so the same native JavaScript runs inside a Blob worker
// (including file://) and in the asynchronous main-thread fallback.
function createSimulationEngine(calibration) {
  const GiB = 2 ** 30;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const logistic = x => 1 / (1 + Math.exp(-x));
  const logit = x => Math.log(clamp(x,.001,.999) / (1 - clamp(x,.001,.999)));
  const generation = chip => /^M\d+/.exec(chip || '')?.[0];
  const quantile = (sorted, p) => sorted[Math.round((sorted.length-1)*p)] ?? null;
  const range = values => {
    const sorted = values.slice().sort((a,b) => a-b);
    return [.05,.5,.95].map(p => quantile(sorted,p));
  };

  function random(seed) {
    let state = seed >>> 0;
    const uniform = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let x = Math.imul(state ^ state >>> 15, state | 1);
      x ^= x + Math.imul(x ^ x >>> 7, x | 61);
      return (((x ^ x >>> 14) >>> 0) + .5) / 4294967296;
    };
    return () => Math.sqrt(-2*Math.log(uniform()))*Math.cos(2*Math.PI*uniform());
  }

  // Normal-normal updates in transformed coordinates, with fixed hyperpriors.
  // Disjoint observations inform the family, generation, and exact SKU levels.
  function posterior(rows, chip, cores, transform, prior) {
    let [mean, variance] = prior;
    let level = 0;
    for (const [index, group] of [
      rows.filter(row => generation(row[0]) !== generation(chip)),
      rows.filter(row => generation(row[0]) === generation(chip) && (row[0] !== chip || row[1] !== cores)),
      rows.filter(row => row[0] === chip && row[1] === cores)
    ].entries()) {
      if (index) variance += .10;
      if (!group.length) continue;
      const observations = group.map(transform);
      const center = observations.reduce((sum,x) => sum+x,0)/observations.length;
      const scatter = observations.reduce((sum,x) => sum+(x-center)**2,0)/Math.max(1,observations.length-1);
      // Cap effective sample size for correlated runs from one source/build.
      const precision = Math.min(6, observations.length)/Math.max(.09, scatter);
      mean = (mean/variance+center*precision)/(1/variance+precision);
      variance = 1/(1/variance+precision);
      level = index+1;
    }
    return {mean, sigma:Math.sqrt(variance + [1,.33,.18,.10][level]), level};
  }

  function profile(hardware) {
    const shared = hardware.mode === 'unified' || hardware.mode === 'integrated';
    const prior = calibration.priors[shared?'unified':hardware.mode==='dedicated'?'dedicated':'cpu'];
    const chip = hardware.gpuChip;
    if (!shared || hardware.gpuVendor !== 'Apple' || !generation(chip)) return {shared, prior, level:0};
    const ref = calibration.reference;
    const kv = 4*32*32*128*ref.context/GiB;
    const memory = (size, column) => row => logit(row[column]*(size+kv)*GiB/(row[2]*1e9));
    const fit = fn => posterior(calibration.training, chip, hardware.gpuCores, fn, [logit(prior.bandwidth),1]);
    const q4 = fit(memory(ref.weightsGiB,4));
    const q8 = fit(memory(ref.q8GiB,5));
    const compute = posterior(calibration.training, chip, hardware.gpuCores,
      row => Math.log(row[3]*2*ref.parameters/row[1]), [Math.log(200),1]);
    return {shared, prior, q4, q8, compute, level:q4.level};
  }

  function state(hardware, config, calibrationProfile, normal) {
    const {shared, prior, q4, q8, compute, level} = calibrationProfile;
    const pressure = normal();
    const cooling = normal();
    const heat = logistic(-logit(prior.thermal) + .65*pressure-.8*cooling);
    // Sample thermal exposure within a 30 s workload. The first-order RC
    // response saturates at the sampled sustainable throttling fraction.
    const exposure=30*logistic(normal());
    const timeConstant=6+18*logistic(cooling);
    const thermal = 1-.42*heat*(-Math.expm1(-exposure/timeConstant));
    const contention = .40*normal()-.28*pressure;
    const width = level ? .55 : 1;
    const fraction = (center, spread, latent=0) => logistic(logit(center)+spread*width*normal()+latent);
    const cpuBandwidth = hardware.cpuBandwidth>0
      ? hardware.cpuBandwidth*fraction(calibration.priors.cpu.bandwidth,.9,contention)*thermal : null;
    const gpuBandwidth = hardware.gpuBandwidth>0
      ? hardware.gpuBandwidth*fraction(prior.bandwidth,.85,contention)*thermal : null;
    const bandwidthFor = fit => fit && hardware.gpuBandwidth>0
      ? hardware.gpuBandwidth*logistic(fit.mean+fit.sigma*normal()+contention)*thermal : gpuBandwidth;
    const gpuQ4 = bandwidthFor(q4), gpuQ8 = bandwidthFor(q8);
    const cpuUtilization = fraction(calibration.priors.cpu.compute,.9,contention)*thermal;
    const gpuUtilization = fraction(prior.compute,.8,contention)*thermal;
    const cpuCompute = hardware.cpuFP32>0 ? hardware.cpuFP32*1000*cpuUtilization : null;
    const physicalCompute = hardware.gpuFP32>0 ? hardware.gpuFP32*1000*gpuUtilization : null;
    const fittedCompute = compute && hardware.gpuCores>0
      ? hardware.gpuCores*Math.exp(compute.mean+compute.sigma*normal()+contention)*thermal : null;
    const gpuCompute = physicalCompute==null?fittedCompute:fittedCompute==null?physicalCompute:Math.min(physicalCompute,fittedCompute);
    const host = hardware.ram>0
      ? Math.min(Math.max(0, hardware.ram-1), hardware.ram*fraction(prior.hostAvailable,.81,-.6*pressure)) : null;
    const pool = shared ? hardware.ram : hardware.vram;
    const available = pool>0 ? pool*fraction(prior.gpuAvailable,.85,-.65*pressure) : null;
    const gpu = shared?(host===null||available===null?null:Math.min(host,available)):available;
    const efficiency = fraction(.96,.95,-.54*pressure);
    const overhead = config.overhead*(.6+.8*fraction(.5,.9,.6*pressure));
    return {host,gpu,cpuBandwidth,gpuBandwidth,gpuQ4,gpuQ8,cpuCompute,gpuCompute,
      cpuUtilization,gpuUtilization,thermal,efficiency,overhead,
      kernelTransfer:fraction(.91,.95,contention), expertTraffic:fraction(.60,.8,.4*pressure)};
  }

  function placement(model, draw, shared) {
    const device = draw.gpu===null?null:draw.gpu*draw.efficiency;
    if (device===null) return {kind:'unknown'};
    const fixed = model.kv + draw.overhead + .08*model.weights;
    const workingSet = model.weights+fixed;
    if (workingSet<=device) return {kind:'full', fraction:1, workingSet};
    const layers = Math.min(model.layers-1, Math.floor(model.layers*(device-fixed)/model.weights));
    if (layers<1) return {kind:'fail'};
    if (draw.host===null) return {kind:'unknown'};
    const fraction = layers/model.layers;
    const hostNeed = shared?workingSet+.5:model.weights*(1-fraction)+.5;
    if (hostNeed>draw.host*draw.efficiency) return {kind:'fail'};
    return {kind:'split', fraction, workingSet:workingSet+.5};
  }

  function throughput(model, draw, fit, hardware, shared, config) {
    if (!(fit.fraction>0)) return null;
    const q8 = /^Q8/i.test(model.quant);
    const q4 = /^Q4/i.test(model.quant);
    const quantFactor = q8 || model.quant==='Q4_0' ? 1 : q4 ? draw.kernelTransfer : draw.kernelTransfer*.88;
    const gpuBandwidth = (q8?draw.gpuQ8:draw.gpuQ4)*quantFactor;
    const batch = config.sequences;
    const gpuFraction = fit.fraction;
    const cpuFraction = 1-gpuFraction;
    // One decode step per sequence. Weights can be reused within a batch.
    // FP16 KV is read for attention, and stays on the GPU in this placement.
    const workingWeights=model.moe
      ? Math.min(model.weights,model.workingWeights*(.85+.60*draw.expertTraffic))
      : model.workingWeights;
    const gpuBytes = GiB*(workingWeights*gpuFraction + model.kv);
    const cpuBytes = GiB*workingWeights*cpuFraction;
    const operations = (2*model.active + model.attentionGFlops)*batch;
    if (!(gpuBandwidth>0) || (cpuFraction>0 && !(draw.cpuBandwidth>0))) return null;
    let seconds = Math.max(gpuBytes/(gpuBandwidth*1e9),
      draw.gpuCompute>0?operations*gpuFraction/draw.gpuCompute:0);
    if (cpuFraction>0) {
      seconds += Math.max(cpuBytes/(draw.cpuBandwidth*1e9),
        draw.cpuCompute>0?operations*cpuFraction/draw.cpuCompute:0);
      // For dedicated offload, require a known link before reporting speed.
      if (!shared) {
        if (!(hardware.linkBandwidth>0)) return null;
        seconds += batch*4*model.hiddenWidth/(hardware.linkBandwidth*1e9);
      }
    }
    return batch/seconds;
  }

  function prefillThroughput(model, draw, fit, hardware, shared, config) {
    if (!(fit.fraction>0&&config.tokens>0&&draw.gpuCompute>0&&draw.gpuQ4>0)) return null;
    const batchTokens=config.tokens*config.sequences;
    const fraction=fit.fraction;
    const cpuFraction=1-fraction;
    const ops=batchTokens*(2*model.active+model.attentionGFlops*.5);
    const bandwidth=/^Q8/i.test(model.quant)?draw.gpuQ8:draw.gpuQ4;
    const quantFactor=/^(Q8_0|Q4_0)$/.test(model.quant)?1:draw.kernelTransfer;
    // A memory-transfer bound and an operator compute bound for the prompt.
    let seconds=Math.max((model.weights*fraction+model.kv)*GiB/(bandwidth*1e9),
      ops*fraction/(draw.gpuCompute*quantFactor));
    if(cpuFraction>0){
      if(!(draw.cpuCompute>0&&draw.cpuBandwidth>0)) return null;
      seconds+=Math.max(model.weights*cpuFraction*GiB/(draw.cpuBandwidth*1e9),ops*cpuFraction/draw.cpuCompute);
      if(!shared){
        if(!(hardware.linkBandwidth>0)) return null;
        seconds+=batchTokens*4*model.hiddenWidth/(hardware.linkBandwidth*1e9);
      }
    }
    return batchTokens/seconds;
  }

  function wilson(k, n) {
    const z=1.96, p=k/n, d=1+z*z/n;
    const center=(p+z*z/(2*n))/d;
    const margin=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;
    return [Math.max(0,center-margin),Math.min(1,center+margin)];
  }
  function classify(row) {
    if (row.fullCI[0]>=.90) return 3;
    if (row.splitCI[0]>=.50 && row.fitCI[0]>=.90) return 1;
    if (row.fitOrUnknownCI[1]<=.10) return 0;
    return 2;
  }

  function create({hardware, config, models, seed, traceIndex=0}) {
    const normal = random(seed);
    const fitted = profile(hardware);
    const counters = models.map(() => ({full:0, split:0, unknown:0, rates:[], prompts:[]}));
    const metrics = {cpu:{matmul:[],copy:[],decode:[]}, gpu:{matmul:[],copy:[],decode:[]}};
    const conditions={host:[],gpu:[],cpuUtilization:[],gpuUtilization:[],thermal:[],efficiency:[],overhead:[]};
    let n=0, previous, stable=0, lastTrace=null;

    function step(size) {
      const end = Math.min(n+size,2048);
      while(n<end) {
        const draw = state(hardware,config,fitted,normal);
        for(const [key,values] of Object.entries(conditions)){
          if(draw[key]!==null) values.push(draw[key]);
        }
        for(const backend of ['cpu','gpu']) {
          const bw=draw[backend+'Bandwidth'];
          const q4=backend==='gpu'?draw.gpuQ4:bw;
          const fp32=hardware[backend+'FP32']*1000*draw[backend+'Utilization'];
          if(bw>0) metrics[backend].copy.push(bw);
          if(q4>0) metrics[backend].decode.push(q4/.625);
          if(fp32>0) metrics[backend].matmul.push(fp32);
        }
        let trace;
        for(const [index,model] of models.entries()){
          const count=counters[index];
          const fit=placement(model,draw,fitted.shared);
          if(fit.kind!=='fail') count[fit.kind]++;
          const rate=throughput(model,draw,fit,hardware,fitted.shared,config);
          if(rate>0) count.rates.push(rate);
          const prompt=prefillThroughput(model,draw,fit,hardware,fitted.shared,config);
          if(prompt>0) count.prompts.push(prompt);
          if(index===traceIndex) trace={fit,rate};
        }
        lastTrace={cpu:0,gpu:0,mem:0};
        if(trace?.fit.workingSet) {
          const fraction=trace.fit.fraction;
          // At a configured target load, slower service occupies more of a slot.
          const duty=trace.rate?Math.min(1,config.target*config.sequences/trace.rate):null;
          lastTrace={cpu:duty===null?null:duty*(1-fraction),gpu:duty===null?null:duty*fraction,mem:trace.fit.workingSet*1024};
        }
        n++;
      }
      const rows=counters.map(({full,split,unknown,rates,prompts}) => ({
        full:full/n, split:split/n, unknown:unknown/n, fail:(n-full-split-unknown)/n,
        fullCI:wilson(full,n), splitCI:wilson(split,n),
        fitCI:wilson(full+split,n), fitOrUnknownCI:wilson(full+split+unknown,n),
        rates:range(rates), prompts:range(prompts), speedSamples:rates.length
      }));
      const precise=rows.every(row=>[row.fitCI,row.fullCI,row.splitCI,row.fitOrUnknownCI]
        .every(([lo,hi])=>hi-lo<=.08));
      const speedStable=previous && rows.every((row,i)=>['rates','prompts'].every(key=>
        row[key].every((rate,j)=>{
          const prior=previous[i][key][j];
          return rate===null?prior===null:prior!==null&&Math.abs(rate-prior)<=.07*rate;
        })));
      stable=precise&&speedStable?stable+1:0;
      previous=rows;
      return {n, rows, seed, level:fitted.level, trace:lastTrace,
        conditions:Object.fromEntries(Object.entries(conditions).map(([key,values])=>[key,range(values)])),
        metrics:Object.fromEntries(Object.entries(metrics).map(([device,values])=>
          [device,Object.fromEntries(Object.entries(values).map(([key,list])=>[key,range(list)]))])),
        done:n>=2048||(n>=256&&stable>=2)};
    }
    return {step};
  }

  function validate(seed=4167) {
    const ref=calibration.reference, normal=random(seed);
    return calibration.heldOut.map(([gpuChip,gpuCores,gpuBandwidth,prompt,decode,q8Decode])=>{
      const hardware={mode:'unified',ram:32,gpuVendor:'Apple',gpuChip,gpuCores,gpuBandwidth};
      const fitted=profile(hardware);
      const estimates={prompt:[],decode:[],q8Decode:[]};
      for(let i=0;i<1024;i++){
        const d=state(hardware,{overhead:.5},fitted,normal);
        for(const [key,quant,weight] of [['decode','Q4_0',ref.weightsGiB],['q8Decode','Q8_0',ref.q8GiB]]){
          const kv=4*32*32*128*ref.context/GiB;
          estimates[key].push(throughput({workingWeights:weight,kv,active:ref.parameters,quant,attentionGFlops:.067},
            d,{fraction:1},hardware,true,{sequences:1}));
        }
        estimates.prompt.push(prefillThroughput({
          weights:ref.weightsGiB,kv:4*32*32*128*ref.prompt/GiB,active:ref.parameters,
          quant:'Q4_0',attentionGFlops:.268
        },d,{fraction:1},hardware,true,{tokens:ref.prompt,sequences:1}));
      }
      return {chip:gpuChip,cores:gpuCores,checks:Object.entries({prompt,decode,q8Decode}).map(([metric,observed])=>{
        const [low,median,high]=range(estimates[metric]);
        return {metric,observed,low,median,high,covered:observed>=low&&observed<=high};
      })};
    });
  }
  function workloadSampler({hardware, config, model, contexts, seed}) {
    const normal=random(seed), fitted=profile(hardware), samples=512;
    const conditions={host:[],gpu:[],cpuUtilization:[],gpuUtilization:[],thermal:[],efficiency:[],overhead:[]};
    const rows=contexts.map(context=>({
      context, memory:[], headroom:[], gpuSplitHeadroom:[], hostSplitHeadroom:[],
      prompt:[], decode:[], latency:[], full:0, partial:0, unknown:0
    }));
    const timeline=[];
    let sampleIndex=0;
    function step(size) {
      const end=Math.min(samples,sampleIndex+size);
      for(;sampleIndex<end;sampleIndex++){
        const draw=state(hardware,config,fitted,normal);
        for(const [key,values] of Object.entries(conditions)) if(draw[key]!=null) values.push(draw[key]);
        for(const row of rows){
          const [layers,heads,dim,full=layers,window=0,fixed=0,fullWidth=heads*dim]=model.layout;
          const kv=config.sequences*(4*(fullWidth*full*row.context+
            heads*dim*(layers-full)*Math.min(window,row.context))/GiB+fixed);
          const attentionGFlops=4*(fullWidth*full*row.context+heads*dim*(layers-full)*Math.min(window,row.context))/1e9;
          const workload={...model,kv,attentionGFlops};
          const fit=placement(workload,draw,fitted.shared);
          const fixedCost=kv+draw.overhead+.08*model.weights;
          const activeMemory=model.weights+fixedCost;
          const headroom=draw.gpu===null?null:draw.gpu*draw.efficiency-activeMemory;
          row.memory.push(activeMemory);
          if(headroom!==null) row.headroom.push(headroom);
          if(fit.kind==='full')row.full++;
          if(fit.kind==='unknown')row.unknown++;
          if(fit.kind==='split'){
            row.partial++;
            row.gpuSplitHeadroom.push(draw.gpu*draw.efficiency-(model.weights*fit.fraction+fixedCost));
            row.hostSplitHeadroom.push(draw.host*draw.efficiency-
              (fitted.shared?fit.workingSet:model.weights*(1-fit.fraction)+.5));
          }
          const decode=throughput(workload,draw,fit,hardware,fitted.shared,config);
          const prompt=prefillThroughput(workload,draw,fit,hardware,fitted.shared,{...config,tokens:row.context});
          if(decode>0)row.decode.push(decode);
          if(prompt>0)row.prompt.push(prompt);
          if(decode>0)row.latency.push(1/decode*config.sequences);
          if(row.context===config.tokens) timeline.push({
            memory:activeMemory,headroom,prompt:prompt??null,decode:decode??null,
            latency:decode>0?1/decode*config.sequences:null,placement:fit.kind
          });
        }
      }
      if(sampleIndex<samples) return {sampleIndex,samples};
      const percentile=values=>values.length?range(values):[null,null,null];
      return {
        seed,samples,calibrationLevel:fitted.level,timeline,shared:fitted.shared,
        conditions:Object.fromEntries(Object.entries(conditions).map(([key,values])=>[key,range(values)])),
        contexts:rows.map(row=>({
          context:row.context,
          memory:percentile(row.memory),headroom:percentile(row.headroom),
          gpuSplitHeadroom:percentile(row.gpuSplitHeadroom),hostSplitHeadroom:percentile(row.hostSplitHeadroom),
          prompt:percentile(row.prompt),decode:percentile(row.decode),latency:percentile(row.latency),
          full:row.full/samples,partial:row.partial/samples,unknown:row.unknown/samples,
          fail:(samples-row.full-row.partial-row.unknown)/samples,
          fullCI:wilson(row.full,samples),splitCI:wilson(row.partial,samples),
          fitCI:wilson(row.full+row.partial,samples),
          fitOrUnknownCI:wilson(row.full+row.partial+row.unknown,samples)
        }))
      };
    }
    return {step};
  }
  const simulateWorkload = input => workloadSampler(input).step(512);
  return {create, classify, validate, simulateWorkload, workloadSampler};
}
