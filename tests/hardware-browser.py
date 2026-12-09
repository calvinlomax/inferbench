import json
import os
import select
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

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
    auto_fields = evaluate('hardwareFields.map(id=>$(id).value)')
    evaluate('document.getElementById("hardwareOpen").click()')
    assert evaluate('document.getElementById("hardwareDialog").open')
    evaluate('document.getElementById("hardwareSearch").value="Mac Studio"; document.getElementById("hardwareSearch").dispatchEvent(new Event("input"))')
    assert evaluate('document.getElementById("hardwareResults").children.length') > 0
    evaluate('document.getElementById("hardwareSearch").value="Mac Stuio"; document.getElementById("hardwareSearch").dispatchEvent(new Event("input"))')
    assert evaluate('document.getElementById("hardwareResults").children.length') > 0
    evaluate('document.querySelector("#hardwareResults button").click()')
    assert evaluate('hardwareWorkspace.state.items.length') == 1
    assert evaluate("selectedHardware.name.startsWith('Mac Studio M') && capacity('ram')>0 && $('vram').value==='' && $('telemetry-title').textContent.endsWith(selectedHardware.name)")
    assert evaluate("!$('hardwareSummaryOpen').hidden && !$('hardwareSelectionActions').hidden && $('benchmarkEstimateHeading').textContent==='Simulated Est.'")
    assert evaluate("Array.from($('rows').rows).every(row=>row.cells[7].textContent==='Not Benchmarked')")
    started = time.monotonic()
    evaluate("$('run').click()")
    wait_ready()
    assert time.monotonic()-started >= 10
    assert evaluate("assessed && $('state').textContent==='Simulation complete' && simulationResult.contexts.length>=6 && $('trace')._workloadPlot.rows.length===simulationResult.contexts.length")
    assert evaluate("!$('simulationConditions').hidden && $('simulationRunSeed').textContent.includes(String(simulationResult.seed))")
    assert evaluate("Array.from($('rows').rows).some(row=>row.cells[7].textContent!=='Not Benchmarked')")
    evaluate("$('hardwareSelectNew').click()")
    assert evaluate("$('hardwareDialog').open")
    evaluate("""$('hardwareSearch').value='Raspberry Pi 5';
        $('hardwareSearch').dispatchEvent(new Event('input'));
        document.querySelector('#hardwareResults button').click()""")
    assert evaluate("selectedHardware.name==='Raspberry Pi 5' && topology()==='unified' && capacity('ram')>0 && hardwareWorkspace.state.items.length===1")
    assert evaluate("$('hardwareSummaryOpen').getBoundingClientRect().top > $('context').getBoundingClientRect().bottom && $('trace')._plot.top>=24")
    evaluate("""$('hardwareSearch').value='Mac Studio';
        $('hardwareSearch').dispatchEvent(new Event('input'));
        $('redetect').click()""")
    assert evaluate('hardwareFields.map(id=>$(id).value)') == auto_fields
    assert evaluate("!selectedHardware && !assessed && tracking.points.length===0 && $('hardwareSummaryOpen').hidden && $('benchmarkEstimateHeading').textContent==='Computed Est.'")
    evaluate("$('hardwareOpen').click(); document.querySelector('#hardwareResults button').click()")
    assert evaluate('hardwareWorkspace.state.items.length') == 1
    evaluate("""window.nativeWorkerForTest=window.Worker; window.Worker=undefined;
        $('simulationSeed').value='42'; $('run').click()""")
    assert evaluate("simulationResult?.seed===42 && simulationResult.samples===512")
    evaluate("window.Worker=window.nativeWorkerForTest; $('redetect').click()")
    wait_ready()
    assert evaluate("!selectedHardware && !assessed && tracking.points.length===0 && !$('run').disabled && $('stop').disabled")
    evaluate("$('hardwareOpen').click(); document.querySelector('#hardwareResults button').click()")
    evaluate('document.getElementById("tabCustom").click()')
    assert evaluate('!document.getElementById("customPanel").hidden')
    assert evaluate('document.getElementById("hardwareSummary").textContent.length') > 0
    evaluate("document.getElementById('saveHardware').click()")
    assert evaluate("!!localStorage.getItem('inferbench.hardware.saved.v1')")
    evaluate("document.getElementById('addManualHardware').click()")
    assert evaluate('hardwareWorkspace.state.items.length') == 2
    assert evaluate("selectedHardware.name==='Custom hardware' && memorySources.ram.startsWith('Hardware catalog')")
    evaluate("document.getElementById('duplicateHardware').click()")
    assert evaluate('hardwareWorkspace.state.items.length') == 4
    evaluate("document.getElementById('loadHardware').click()")
    assert evaluate('hardwareWorkspace.state.items.length') == 1
    evaluate("document.getElementById('linkFrom').value='a';document.getElementById('linkTo').value='b';document.getElementById('addLink').click()")
    assert evaluate('hardwareWorkspace.state.links.length') == 1
    evaluate("document.getElementById('exportHardware').click()")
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
