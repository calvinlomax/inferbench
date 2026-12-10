const NativeMemory = (() => {
  const G=2**30;
  function demand(entry,tokens,sequences=1,baseOverhead=.5) {
    const [,,,gb,total,active,layout]=entry;
    const [layers,heads,dim,full=layers,window=0,fixed=0,fullWidth=heads*dim]=layout;
    const weights=gb*1e9/G;
    const kv=sequences*(4*(fullWidth*full*tokens+heads*dim*(layers-full)*Math.min(window,tokens))/G+fixed);
    const overhead=baseOverhead+.08*weights;
    return {weights,kv,overhead,workset:weights+kv+overhead,workingWeights:total===active?weights:weights*Math.min(1,active/total*1.22),activeWeights:active,moe:active<total,quant:entry[2]};
  }
  function budgets({mode,ram=0,available=null,total=0,free=null,limit=null}) {
    const host=ram>0 ? Math.min(ram,available===null?Math.max(0,ram-Math.max(2,.2*ram)):available) : available;
    if(mode==='dedicated') return {host,gpu:free!==null?Math.min(free,total>0?total:free):total>0?Math.max(0,total-Math.max(.5,.1*total)):null,label:free!==null?'Free VRAM snapshot (bounded by total)':'Estimated nominal VRAM minus 10% (at least 0.5 GiB)'};
    if(mode==='unified'||mode==='integrated') return {host,gpu:host===null?null:Math.min(host,limit===null?(ram || host)*(mode==='unified'?.75:.5):limit),label:limit===null?'Conservative shared-memory heuristic; one RAM pool':'Native working-set limit capped by usable RAM; one RAM pool'};
    return {host,gpu:null,label:'GPU capacity unknown'};
  }
  function placement(entry,p,tokens=p.tokens) {
    const m=demand(entry,tokens,p.sequences,p.overhead), b=p.budgets;
    if(p.mode==='cpu')return {kind:b.host===null?'unknown':m.workset<=b.host?'cpu':'exceeds',m,host:m.workset};
    const cpuFallback=kind=>p.cpuKnown&&b.host!==null&&m.workset<=b.host
      ?{kind:'cpu',m,host:m.workset}:{kind,m};
    if(b.gpu===null) return cpuFallback('unknown');
    if(m.workset<=b.gpu) return {kind:'full',m,gpu:m.workset,host:0};
    if(p.mode==='dedicated' && b.host!==null) {
      const layers=entry[6][0];
      // Uniform weight bytes per layer; all KV on GPU, host staging 0.5 GiB.
      for(let n=layers-1;n>=1;n--) {
        const fraction=n/layers;
        const gpu=m.weights*fraction+m.kv+m.overhead;
        const host=m.weights*(1-fraction)+.5;
        if(gpu<=b.gpu && host<=b.host) return {kind:'split',m,gpu,host,layers:n};
      }
    }
    if((p.mode==='unified'||p.mode==='integrated') && b.host!==null && m.workset+.5<=b.host) {
      const layers=entry[6][0];
      for(let n=layers-1;n>=1;n--) {
        const gpu=m.weights*n/layers+m.kv+m.overhead;
        if(gpu<=b.gpu) return {kind:'split',m,gpu,host:m.weights*(1-n/layers)+.5,layers:n,sharedTotal:m.workset+.5};
      }
    }
    if(p.mode==='dedicated' && b.host===null) return {kind:'unknown',m};
    return cpuFallback('exceeds');
  }
  function assess(entry,p) {
    const result=placement(entry,p);
    let lo=0,hi=p.tokens;
    while(lo<hi) {const mid=Math.ceil((lo+hi)/2);const k=placement(entry,p,mid).kind;if(k==='full'||k==='split'||k==='cpu')lo=mid;else hi=mid-1;}
    return {...result,maxContext:lo};
  }
  return {demand,budgets,placement,assess};
})();
