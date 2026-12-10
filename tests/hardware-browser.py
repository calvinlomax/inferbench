import json
import os
import select
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from csv_check import capture_csv

profile = tempfile.mkdtemp(prefix='inferbench-browser-')
chrome_in, write_in = os.pipe()
read_out, chrome_out = os.pipe()
os.set_inheritable(chrome_in, True)
os.set_inheritable(chrome_out, True)

def setup_pipes():
    os.dup2(chrome_in, 3)
    os.dup2(chrome_out, 4)

log = tempfile.TemporaryFile()
chrome = subprocess.Popen([
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '--headless', '--remote-debugging-pipe', '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--user-data-dir=' + profile,
], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=log,
   close_fds=False, preexec_fn=setup_pipes)
os.close(chrome_in)
os.close(chrome_out)
buffer = b''
counter = 0
session = None
errors = []

def send(method, params=None):
    global counter, buffer
    counter += 1
    message = {'id':counter, 'method':method, 'params':params or {}}
    if session:
        message['sessionId'] = session
    os.write(write_in, json.dumps(message).encode() + b'\0')
    deadline = time.monotonic() + 15
    while True:
        while b'\0' not in buffer:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([read_out], [], [], remaining)[0]:
                raise TimeoutError(method)
            chunk = os.read(read_out, 1024 * 1024)
            if not chunk:
                raise RuntimeError('Chrome closed the debugging pipe')
            buffer += chunk
        raw, buffer = buffer.split(b'\0', 1)
        response = json.loads(raw)
        if response.get('method') == 'Runtime.exceptionThrown':
            errors.append(response['params']['exceptionDetails'])
        if response.get('method') == 'Log.entryAdded' and response['params']['entry']['level'] == 'error':
            errors.append(response['params']['entry'])
        if response.get('id') == counter:
            if 'error' in response:
                raise RuntimeError(response['error'])
            return response.get('result', {})

def evaluate(expression):
    result = send('Runtime.evaluate', {'expression':expression, 'returnByValue':True, 'awaitPromise':True})
    if 'exceptionDetails' in result:
        raise RuntimeError(result['exceptionDetails'])
    return result['result'].get('value')

def wait_ready():
    for _ in range(90):
        time.sleep(1)
        if evaluate("!document.getElementById('run').disabled"):
            return
    raise TimeoutError('Benchmark did not finish')

try:
    target = send('Target.createTarget', {'url':'about:blank'})
    session = send('Target.attachToTarget', {'targetId':target['targetId'], 'flatten':True})['sessionId']
    send('Page.enable')
    send('Runtime.enable')
    send('Log.enable')
    send('Page.navigate', {'url':Path(sys.argv[1]).resolve().as_uri()})
    wait_ready()
    initial = evaluate("({state:document.getElementById('state').textContent,metrics:document.querySelectorAll('.metric').length,stylesheetLoaded:document.querySelector('link[rel=stylesheet]').sheet!==null})")
    print(json.dumps({'initial':initial, 'errors':errors}), flush=True)
    assert initial['state'] == 'Ready' and initial['metrics'] == 4
    assert initial['stylesheetLoaded']
    assert evaluate("getComputedStyle(document.documentElement).colorScheme") == 'dark'
    print(json.dumps({'catalog_count':evaluate('hardwareCatalog.length'), 'catalog_errors':evaluate('HardwareEngine.validateCatalog(hardwareCatalog)')}),flush=True)
    print(json.dumps({'coverage':evaluate("({systems:hardwareCatalog.filter(x=>x.kind==='system').length,platforms:hardwareCatalog.filter(x=>x.kind==='platform').length,racks:hardwareCatalog.filter(x=>x.kind==='rack').length,components:hardwareCatalog.filter(x=>!['system','platform','rack'].includes(x.kind)).length,unknownMemory:hardwareCatalog.filter(x=>x.hostMemoryGB===null&&x.unifiedMemoryGB===null&&x.gpuMemoryGB===null).length,unknownBandwidth:hardwareCatalog.filter(x=>x.gpuBandwidthGBs===null&&x.unifiedBandwidthGBs===null).length,unknownCost:hardwareCatalog.filter(x=>x.costUSD==null).length})")}),flush=True)
    print(json.dumps({'hardware_tests':evaluate(Path(__file__).with_name('hardware-cases.js').read_text())}),flush=True)
    print(json.dumps({'simulation_tests':evaluate(Path(__file__).with_name('simulation-cases.js').read_text())}),flush=True)
    assert not errors, errors
    assert evaluate('hardwareCatalog.length') > 50
    assert evaluate('document.getElementById("hardwareResults").children.length') > 0
    evaluate("""$('hardwareSort').value='memory'; $('hardwareSortDirection').value='desc';
        $('hardwareSortDirection').dispatchEvent(new Event('change'))""")
    assert evaluate("Number(document.querySelector('#hardwareResults .hardware-result p').textContent.match(/([0-9.]+) GB nominal memory/)?.[1]||0)>=0")
    evaluate("$('hardwareSort').value='manufacturer'; $('hardwareSortDirection').value='asc'; $('hardwareSort').dispatchEvent(new Event('change'))")
    assert evaluate("document.querySelector('#hardwareResults .hardware-result p').textContent.includes('AMD') || document.querySelector('#hardwareResults .hardware-result p').textContent.includes('Apple')")
    assert evaluate("!selectedHardware && $('hardwareSummaryOpen').hidden && $('benchmarkEstimateHeading').textContent==='Computed Est.'")
    assert evaluate("HardwareEngine.identify(hardwareWorkspace.all,{identity:'ANGLE (Apple, Apple M1 Max)',arch:'arm',ram:8,threads:10})==='Mac Studio M1'")
    assert evaluate("HardwareEngine.identify(hardwareWorkspace.all,{identity:'NVIDIA GeForce RTX 5070 Ti',arch:'x86',vram:16})==='RTX 5070 Ti'")
    def viewport(width, height):
        send('Emulation.setDeviceMetricsOverride', {'width':width, 'height':height, 'deviceScaleFactor':1, 'mobile':False})

    viewport(1363,936)
    assert evaluate("""(() => {
        const hardware=$('machine-title').closest('section').getBoundingClientRect();
        const benchmark=$('telemetry-title').closest('section').getBoundingClientRect();
        const results=$('models-title').closest('section').getBoundingClientRect();
        window.benchmarkPanelHeight=benchmark.height;
        return Math.abs(hardware.top-benchmark.top)<1 && benchmark.left>=hardware.right &&
            Math.abs(hardware.height-benchmark.height)<1 &&
            results.top>=Math.max(hardware.bottom,benchmark.bottom) && !$('localDiagnostics').hidden &&
            $('trace').getBoundingClientRect().height>0;
    })()""")
    auto_fields = evaluate('hardwareFields.map(id=>$(id).value)')
    evaluate("$('hardwareOpen').focus(); $('hardwareOpen').click()")
    assert evaluate("$('hardwareDialog').open && document.activeElement===$('hardwareSearch')")
    send('Input.dispatchKeyEvent', {'type':'keyDown','key':'Tab','code':'Tab','windowsVirtualKeyCode':9})
    send('Input.dispatchKeyEvent', {'type':'keyUp','key':'Tab','code':'Tab','windowsVirtualKeyCode':9})
    assert evaluate("document.activeElement===$('filtersOpen')")
    send('Input.dispatchKeyEvent', {'type':'keyDown','key':'Escape','code':'Escape','windowsVirtualKeyCode':27})
    send('Input.dispatchKeyEvent', {'type':'keyUp','key':'Escape','code':'Escape','windowsVirtualKeyCode':27})
    assert evaluate("!$('hardwareDialog').open && document.activeElement===$('hardwareOpen')")
    evaluate("""$('hardwareOpen').click(); $('hardwareSearch').value='Mac mini M4';
        $('hardwareSearch').dispatchEvent(new Event('input'));
        document.querySelector('#hardwareResults button').click()""")
    assert evaluate("selectedHardware.name.startsWith('Mac mini M4') && hardwareWorkspace.state.items.length===1")
    assert evaluate("$('localDiagnostics').hidden && !$('simulationOptions').hidden && $('simulationDiagnostics').hidden")
    assert evaluate("""(() => {
        const hardware=$('machine-title').closest('section').getBoundingClientRect();
        const benchmark=$('telemetry-title').closest('section').getBoundingClientRect();
        return hardware.height<benchmark.height && benchmark.height===window.benchmarkPanelHeight && !$('simulationEmpty').hidden;
    })()""")
    assert evaluate("[...$('rows').rows].every(row=>row.cells[3].textContent==='Not simulated')")
    build = 'qwen2.5:0.5b-instruct-q4_K_M'
    evaluate(f"$('chartBuild').value={json.dumps(build)}; $('simulationSeed').value='42'; $('run').click()")
    wait_ready()
    assert evaluate("""$('telemetry-title').closest('section').getBoundingClientRect().height===window.benchmarkPanelHeight &&
        $('simulationEmpty').hidden && !$('simulationDiagnostics').hidden""")
    assert evaluate("""(() => {
        const small=simulationResult.predictions.get('qwen2.5:0.5b-instruct-q4_K_M');
        const giant=simulationResult.predictions.get('deepseek-r1:671b-q4_K_M');
        return small?.full>.95 && giant?.fail>.95 && small.rates[1]>0 && giant.rates[1]===null &&
            $('state').textContent==='Simulation complete' && !$('simulationDiagnostics').hidden &&
            !/NaN|Infinity/.test($('rows').textContent);
    })()""")
    assert evaluate("""normalizePrediction({full:0,split:1,fail:0,unknown:0,fullCI:[0,.01],
        splitCI:[.99,1],fitCI:[.99,1],fitOrUnknownCI:[.99,1]}).outcome===1""")
    filename, simulation_csv = capture_csv(evaluate, 'exportBenchmark')
    assert filename == 'inferbench-benchmark.csv'
    assert {row['source'] for row in simulation_csv} == {'simulation'}
    assert {row['chart_build'] for row in simulation_csv} == {build}
    assert {row['simulation_seed'] for row in simulation_csv} == {'42'}
    assert {row['record'] for row in simulation_csv} == {'summary', 'sampled_condition', 'context_sweep'}
    assert any(row['record']=='context_sweep' and row['context_tokens']=='4096' and
        row['metric']=='Decode speed' and float(row['lower'])<=float(row['value'])<=float(row['upper'])
        for row in simulation_csv)
    _, fit_csv = capture_csv(evaluate, 'exportModelFit')
    small_fit = next(row for row in fit_csv if row['build'] == build)
    assert float(small_fit['simulated_full_gpu_probability']) > .95
    assert small_fit['simulation_seed'] == '42'
    assert evaluate("$('simulationMetrics').textContent.includes('CPU · FP32 matmul') && simulationResult.metricEstimates.cpu.attention[1]>0")
    draws = evaluate("""(async()=>{
        $('replaySimulation').click();
        const first=JSON.stringify(simulationResult.liveFrame);
        const axis=JSON.stringify(simulationResult.axes.get('memory'));
        await new Promise(resolve=>setTimeout(resolve,260));
        const varied=first!==JSON.stringify(simulationResult.liveFrame);
        const fixed=axis===JSON.stringify(simulationResult.axes.get('memory'));
        const frames=simulationResult.liveFrame.length;
        const tag=$('chartBuild').value;
        $('chartBuild').selectedIndex=($('chartBuild').selectedIndex+1)%$('chartBuild').length;
        $('chartBuild').dispatchEvent(new Event('change'));
        await new Promise(resolve=>setTimeout(resolve,260));
        $('chartBuild').value=tag;$('chartBuild').dispatchEvent(new Event('change'));
        return {varied,fixed,frames,clean:!simulationResult.liveFrame};
    })()""")
    assert draws['varied'] and draws['fixed'] and draws['frames'] >= 6 and draws['clean'], draws
    evaluate("window.completedRun=simulationResult; $('query').value='DeepSeek'; $('query').dispatchEvent(new Event('input'))")
    assert evaluate("simulationResult===window.completedRun && $('chartBuild').value===simulationResult.build")
    evaluate("$('query').value=''; $('query').dispatchEvent(new Event('input')); $('run').click()")
    wait_ready()
    assert evaluate("JSON.stringify([...simulationResult.predictions])===JSON.stringify([...completedRun.predictions])")
    evaluate("$('simulationSeed').value=''; $('run').click()")
    wait_ready()
    assert evaluate("simulationResult.seed!==completedRun.seed && JSON.stringify([...simulationResult.predictions])!==JSON.stringify([...completedRun.predictions])")
    evaluate("$('context').value='8192'; $('context').dispatchEvent(new Event('input'))")
    assert evaluate("!simulationResult && $('stage').textContent.includes('Settings changed')")
    evaluate("""window.nativeWorkerForTest=window.Worker; window.Worker=undefined;
        $('run').click(); $('stop').click()""")
    wait_ready()
    assert evaluate("!simulationResult && $('state').textContent==='Stopped'")
    evaluate("""$('run').click(); $('context').value='16384'; $('context').dispatchEvent(new Event('input'))""")
    wait_ready()
    assert evaluate("!simulationResult && $('state').textContent==='Ready' && $('stage').textContent.includes('Settings changed')")
    evaluate("$('run').click()")
    wait_ready()
    assert evaluate("simulationResult?.samples===512 && simulationResult?.predictions.size===catalog.length")
    evaluate("window.Worker=window.nativeWorkerForTest")
    viewport(390,844)
    assert evaluate("""(() => {
        const panels=['machine-title','telemetry-title','models-title'].map(id=>$(id).closest('section').getBoundingClientRect());
        return panels[0].bottom<=panels[1].top && panels[1].bottom<=panels[2].top;
    })()""")
    assert evaluate("document.documentElement.scrollWidth<=390 && $('rows').closest('.table-scroll').scrollWidth<=$('rows').closest('.table-scroll').clientWidth")
    evaluate("""$('query').value=catalog.reduce((a,b)=>a[0].length>b[0].length?a:b)[1];
        $('query').dispatchEvent(new Event('input')); $('rows').querySelector('button').focus()""")
    assert evaluate("document.activeElement.className==='model-details'")
    send('Input.dispatchKeyEvent', {'type':'keyDown','key':'Enter','code':'Enter','windowsVirtualKeyCode':13,
        'text':'\r','unmodifiedText':'\r'})
    send('Input.dispatchKeyEvent', {'type':'keyUp','key':'Enter','code':'Enter','windowsVirtualKeyCode':13})
    dialog = evaluate("({open:$('modelDialog').open,width:$('modelDialog').clientWidth,scroll:$('modelDialog').scrollWidth})")
    assert dialog['open'] and dialog['scroll']<=dialog['width']+1, dialog
    evaluate("""$('modelDialog').close(); window.priorSimulation=simulationResult; $('hardwareSelectNew').click();
        $('addHardwareNode').click(); $('customItems').lastElementChild.querySelectorAll('.hardware-actions button')[1].click()""")
    assert evaluate("$('hardwareDialog').open && hardwareWorkspace.state.items.length===1 && $('customItems').querySelectorAll('.custom-item').length===2")
    assert evaluate("$('hardwareDialog').scrollWidth<=$('hardwareDialog').clientWidth+1")
    evaluate("$('cancelHardware').click()")
    assert evaluate("hardwareWorkspace.state.items.length===1 && selectedHardware.name.startsWith('Mac mini M4') && simulationResult===priorSimulation")
    evaluate("""window.setFieldForTest=(input,value)=>{input.value=value;input.dispatchEvent(new Event('input'))};
        $('hardwareSelectNew').click(); $('addHardwareNode').click();
        $('customItems').lastElementChild.querySelectorAll('.hardware-actions button')[1].click();
        window.manualCard=$('customItems').lastElementChild.querySelector('.custom-item');
        const edit=(key,value)=>setFieldForTest(manualCard.querySelector('[data-field="'+key+'"]'),value);
        edit('name','Demo CPU');edit('kind','cpu');edit('quantity','0');
    """)
    assert evaluate("$('applyHardware').disabled && manualCard.querySelector('[data-field=quantity]').getAttribute('aria-invalid')==='true'")
    evaluate("""setFieldForTest(manualCard.querySelector('[data-field=quantity]'),'1');
        setFieldForTest(manualCard.querySelector('[data-field=hostMemoryGB]'),'32');
        setFieldForTest(manualCard.querySelector('[data-field=cpuCores]'),'8');
        $('targetNode').value='node-2'; $('targetNode').dispatchEvent(new Event('change'));
        $('linkFrom').value='node-1'; $('linkTo').value='node-2'; $('linkScope').value='within-node'; $('addLink').click()
    """)
    assert evaluate("$('linkError').textContent.includes('same node') && selectedHardware.targetNode==='node-1'")
    evaluate("""$('linkScope').value='between-nodes'; $('linkBandwidth').value='20'; $('addLink').click();
        $('customItems').lastElementChild.querySelector('.hardware-actions button').click();
        $('hardwareSearch').value='RTX 5070 Ti'; $('hardwareSearch').dispatchEvent(new Event('input'));
        $('hardwareQuantity').value='2'; $('hardwareResults').querySelector('button').click();
        $('backToDraft').click()
    """)
    assert evaluate("$('hardwareDialog').open && hardwareWorkspace.state.items.length===1 && $('targetAccelerator').options.length===3")
    chosen = evaluate("$('targetAccelerator').options[2].value")
    evaluate(f"$('targetAccelerator').value={json.dumps(chosen)}; $('targetAccelerator').dispatchEvent(new Event('change'))")
    exported = evaluate("""(async()=>{
        let blob;
        const saveURL=URL.createObjectURL, click=HTMLAnchorElement.prototype.click;
        try{
          URL.createObjectURL=value=>{blob=value;return 'blob:local-test';};
          HTMLAnchorElement.prototype.click=function(){};
          $('exportHardware').click();
        } finally{URL.createObjectURL=saveURL;HTMLAnchorElement.prototype.click=click;}
        const data=await blob.text();
        window.builderJSON=data;
        return JSON.parse(data);
    })()""")
    assert exported['version']==1 and exported['target']=={'node':'node-2','accelerator':chosen} and len(exported['links'])==1
    evaluate("$('applyHardware').click()")
    assert evaluate("""!$('hardwareDialog').open && selectedHardware.name==='Custom hardware' &&
        selectedHardware.targetNode==='node-2' && hardwareWorkspace.state.items.length===3 && !simulationResult &&
        selectedHardware.vram===HardwareEngine.gbToGiB(HardwareEngine.resolve(hardwareWorkspace.state.items[2],hardwareWorkspace.byId).gpuMemoryGB)""")
    evaluate("$('run').click()")
    wait_ready()
    assert evaluate("""simulationResult.workloadInput.hardware.targetId===selectedHardware.targetId &&
        simulationResult.workloadInput.hardware.vram===selectedHardware.vram &&
        nativeProfile().budgets.gpu<selectedHardware.vram""")
    evaluate("""$('hardwareSelectNew').click();
        const gpu=hardwareWorkspace.state.items[2].instanceId;
        const move=$('customItems').querySelector('[data-component="'+gpu+'"] select');
        move.value='node-1';move.dispatchEvent(new Event('change'));
        window.movedDraftTarget=$('targetNode').value;
        $('cancelHardware').click()""")
    assert evaluate("""window.movedDraftTarget==='node-1' && hardwareWorkspace.state.items[2].node==='node-2' &&
        simulationResult.workloadInput.hardware.targetNode==='node-2'""")
    evaluate("""$('hardwareSelectNew').click();
        const transfer=new DataTransfer();
        transfer.items.add(new File([window.builderJSON],'inferbench-hardware.json',{type:'application/json'}));
        $('importHardware').files=transfer.files;$('importHardware').dispatchEvent(new Event('change'))""")
    assert evaluate("""(async()=>{
        for(let i=0;i<30&&!$('hardwareModalStatus').textContent.includes('Imported');i++)
            await new Promise(resolve=>setTimeout(resolve,20));
        return $('hardwareModalStatus').textContent.includes('Imported')&&
          $('targetAccelerator').value===JSON.parse(window.builderJSON).target.accelerator;
    })()""")
    evaluate("""$('targetAccelerator').selectedIndex=0;$('targetAccelerator').dispatchEvent(new Event('change'));
        $('applyHardware').click();
        $('query').value='';$('query').dispatchEvent(new Event('input'));
        $('run').click()""")
    wait_ready()
    assert evaluate("""selectedHardware.mode==='cpu' && simulationResult.metricEstimates.cpu.matmul[1]>0 &&
        simulationResult.predictions.get('qwen2.5:0.5b-instruct-q4_K_M').cpu>.95 &&
        Array.from($('rows').rows).some(row=>row.cells[3].textContent.includes('CPU-only Fit'))""")
    evaluate("""(()=>{
        $('hardwareSelectNew').click();
        const legacy=JSON.parse(window.builderJSON);delete legacy.nodes;delete legacy.target;
        const transfer=new DataTransfer();
        transfer.items.add(new File([JSON.stringify(legacy)],'legacy.json',{type:'application/json'}));
        $('importHardware').files=transfer.files;$('importHardware').dispatchEvent(new Event('change'));
    })()""")
    assert evaluate("""(async()=>{
        for(let i=0;i<30&&!$('hardwareModalStatus').textContent.includes('Imported');i++)
            await new Promise(resolve=>setTimeout(resolve,20));
        return $('hardwareModalStatus').textContent.includes('Imported')&&
            !$('applyHardware').disabled&&selectedHardware.mode==='cpu';
    })()""")
    evaluate("$('cancelHardware').click()")
    viewport(780,936)
    assert evaluate("document.body.style.zoom='2'; document.documentElement.scrollWidth<=780")
    evaluate("document.body.style.zoom=''; $('redetect').click()")
    assert evaluate('hardwareFields.map(id=>$(id).value)') == auto_fields
    assert not errors, errors
    print('PASS: hardware catalog, search, modal, configuration and summary',flush=True)

finally:
    chrome.terminate()
    try:
        chrome.wait(timeout=5)
    except subprocess.TimeoutExpired:
        chrome.kill()
        chrome.wait()
    os.close(write_in)
    os.close(read_out)
    log.close()
    shutil.rmtree(profile, ignore_errors=True)
