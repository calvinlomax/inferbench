(async () => {
  const assert = (condition,message) => { if(!condition) throw new Error(message); };
  const hardware={mode:'unified',ram:8,gpuVendor:'Apple',gpuChip:'M4',gpuCores:10,
    gpuBandwidth:120,cpuBandwidth:120};
  const model={weights:1,workingWeights:1,kv:.25,active:1,layers:32,quant:'Q4_0',
    hiddenWidth:1024,attentionGFlops:.01};
  const input={hardware,config:{tokens:512,sequences:1,target:5,overhead:.5},seed:42,
    models:[model,{...model,weights:3.8,workingWeights:3.8},{...model,weights:20}]};
  function run(overrides={}) {
    const sampler=simulationEngine.create({...input,...overrides});
    let result;
    do { result=sampler.step(8); } while(!result.done);
    return result;
  }
  const result=run();
  assert(result.n>=256&&result.n<=2048,'adaptive stopping bounds');
  assert(JSON.stringify(result)===JSON.stringify(run()),'repeat seed exactly');
  assert(result.rows[0].rates[1]!==run({seed:43}).rows[0].rates[1],'different seeds vary');
  assert(result.rows[0].rates[2]<=120e9/(1.25*2**30),'speed respects memory roofline');
  assert(result.metrics.gpu.copy[2]<=120,'sample bandwidth stays below nominal');
  assert(result.conditions.gpu[2]<=8&&result.conditions.host[2]<=8,'memory availability respects installed capacity');
  assert(result.conditions.thermal[0]>0&&result.conditions.thermal[2]<=1,'thermal state only reduces capacity');
  assert(result.rows[0].prompts[1]>0,'calibrated prompt throughput');
  assert(result.rows[1].split>0,'mixed capacity case includes split placement');
  assert(simulationEngine.classify(result.rows[2])===0,'shared memory counted once');
  assert(run({models:[{...model,kv:8}]}).rows[0].full===0,'KV growth can prevent fit');
  const unknown=run({hardware:{mode:'dedicated',vram:8},models:[model]});
  assert(unknown.rows[0].rates[1]===null,'missing bandwidth leaves throughput unavailable');
  const absent=run({hardware:{mode:'dedicated'},models:[model]});
  assert(absent.rows[0].unknown===1&&simulationEngine.classify(absent.rows[0])===2,'missing capacity stays unresolved');
  const inventoryOnly=run({hardware:{mode:'cpu',hasCPU:false,ram:null},models:[model]});
  assert(inventoryOnly.rows[0].unknown===1&&inventoryOnly.metrics.cpu.matmul[1]===null,
    'inventory without a CPU or host RAM does not yield a fabricated CPU result');
  const dedicated=run({hardware:{mode:'dedicated',vram:4,ram:16,gpuBandwidth:100,cpuBandwidth:40},
    models:[{...model,weights:8,workingWeights:8}]});
  assert(dedicated.rows[0].split>0&&dedicated.rows[0].rates[1]===null,'discrete split needs a link for throughput');
  const source='('+simulationWorkerMain.toString()+')('+createSimulationEngine.toString()+','+JSON.stringify(simulationCalibration)+');';
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  const worker=new Worker(url), runController=new AbortController();
  try {
    await workerMessage(worker,runController,()=>worker.postMessage({input}));
    const response=await workerMessage(worker,runController,()=>worker.postMessage({size:8}));
    const local=simulationEngine.create(input).step(8);
    assert(JSON.stringify(response)===JSON.stringify(local),'worker and fallback use identical draws');
  } finally {
    worker.terminate();
    URL.revokeObjectURL(url);
  }
  const heldOut=simulationEngine.validate().flatMap(group=>group.checks);
  const coverage=heldOut.filter(check=>check.covered).length/heldOut.length;
  const mape=heldOut.reduce((sum,check)=>sum+Math.abs(check.median/check.observed-1),0)/heldOut.length;
  assert(coverage>=.8&&mape<.25,'held-out inference benchmark checks');
  return {coverage,mape,observations:heldOut.length,adaptiveSamples:result.n};
})()
