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
    cpu_only = '--cpu-only' in sys.argv
    if cpu_only:
        send('Page.addScriptToEvaluateOnNewDocument', {'source':"Object.defineProperty(navigator,'gpu',{value:undefined})"})
    url = sys.argv[1] if sys.argv[1].startswith('https://') else Path(sys.argv[1]).resolve().as_uri()
    send('Page.navigate', {'url':url})
    wait_ready()
    initial = evaluate("({state:document.getElementById('state').textContent,metrics:document.querySelectorAll('.metric').length,stylesheetLoaded:document.querySelector('link[rel=stylesheet]').sheet!==null})")
    print(json.dumps({'initial':initial, 'errors':errors}), flush=True)
    assert initial['state'] == 'Ready'
    assert initial['stylesheetLoaded']
    assert evaluate("getComputedStyle(document.documentElement).colorScheme") == 'dark'
    if '--smoke' in sys.argv:
        assert evaluate("catalog.length>0 && $('rows').rows.length>0")
        assert not errors, errors
        print('PASS: deployed page loads its catalog and renders model rows', flush=True)
        sys.exit(0)
    assert initial['metrics'] == 4
    assert evaluate("""$('compareModels').href==='https://livebench.ai/#/?open=1' &&
        $('compareModels').title==='Compare model performance on Livebench' && $('exportBenchmark').disabled""")
    evaluate("$('modelFiltersOpen').click()")
    assert evaluate("$('modelFiltersDialog').open")
    evaluate("""$('quantizationFilter').value=catalog[0][2];
        $('quantizationFilter').dispatchEvent(new Event('input'));
        $('modelFiltersDialog').close();
        $('resultSort').value='active';$('resultSort').dispatchEvent(new Event('input'));
        $('resultOrder').value='desc';$('resultOrder').dispatchEvent(new Event('input'))""")
    filename, model_fit = capture_csv(evaluate, 'exportModelFit')
    assert filename == 'inferbench-model-fit.csv'
    assert [row['build'] for row in model_fit] == evaluate("[...$('rows').rows].map(row=>row.dataset.build)")
    active = [float(row['active_parameters_b']) for row in model_fit]
    assert active == sorted(active, reverse=True)
    assert all(row['quantization'] == model_fit[0]['quantization'] for row in model_fit)
    assert all(row['benchmark_fit'] == 'Not Benchmarked' and not row['decode_high_tok_s'] for row in model_fit)
    evaluate("""$('modelFiltersOpen').click();$('resetModelFilters').click();$('modelFiltersDialog').close();
        $('resultSort').value='fit';$('resultOrder').value='';$('resultSort').dispatchEvent(new Event('input'))""")
    cases=Path(__file__).with_name('memory-cases.js').read_text()
    print(json.dumps({'memory_tests':evaluate(cases)}), flush=True)
    assert evaluate("document.getElementById('advancedDialog').open") is False
    evaluate("document.getElementById('advancedOpen').click()")
    assert evaluate("document.getElementById('advancedDialog').open")
    evaluate("document.getElementById('advancedDialog').close()")
    evaluate("document.querySelector('#rows button').click()")
    assert evaluate("document.getElementById('modelDialog').open && document.getElementById('modelDetail').textContent.includes('working set') && !!$('modelDetail').querySelector('a')")
    evaluate("document.getElementById('modelDialog').close()")
    evaluate("$('memoryUnit').value='GiB'; $('memoryUnit').dispatchEvent(new Event('change'))")
    assert evaluate("localMemoryScale.maxMiB/1024>=1.6")
    evaluate("$('memoryUnit').value='MiB'; $('memoryUnit').dispatchEvent(new Event('change'))")
    assert evaluate("localMemoryScale.maxMiB>=160")
    started=time.monotonic()
    panel_height=evaluate("$('telemetry-title').closest('section').getBoundingClientRect().height")
    evaluate("document.getElementById('run').click()")
    assert evaluate("$('telemetry-title').closest('section').getBoundingClientRect().height")==panel_height
    assert evaluate("""(() => {
        const scale=localMemoryScale;
        $('memoryUnit').value='GiB'; $('memoryUnit').dispatchEvent(new Event('change'));
        $('memoryUnit').value='MiB';
        return $('memoryUnit').disabled&&$('traceUnit').disabled&&scale===localMemoryScale;
    })()""")
    wait_ready()
    assert evaluate("$('telemetry-title').closest('section').getBoundingClientRect().height")==panel_height
    assert time.monotonic()-started>=30, "benchmark finished before 30 seconds"
    finished = evaluate("({state:document.getElementById('state').textContent,stage:document.getElementById('stage').textContent,rows:document.querySelectorAll('#rows tr').length,cpu:[...document.querySelectorAll('[id^=\"cpu-\"]')].map(e=>e.textContent),gpu:[...document.querySelectorAll('[id^=\"gpu-\"]')].map(e=>e.textContent)})")
    print(json.dumps({'finished':finished, 'errors':errors}), flush=True)
    assert finished['state'] == 'Complete' and finished['rows'] == evaluate('catalog.length')
    assert evaluate("$('benchmarkEstimateHeading').textContent==='Computed Est.' && Array.from($('rows').rows).every(row=>row.cells[3].textContent!=='Not Benchmarked')")
    assert all(v not in ['Unavailable', '\u2014'] for v in finished['cpu'])
    filename, benchmark = capture_csv(evaluate, 'exportBenchmark')
    assert filename == 'inferbench-benchmark.csv'
    assert {row['source'] for row in benchmark} == {'local'}
    assert any(row['record'] == 'summary' and row['processor'] == 'CPU workers' and float(row['value']) > 0 for row in benchmark)
    assert any(row['record'] == 'trace' and float(row['elapsed_seconds']) > 0 for row in benchmark)
    if cpu_only:
        assert evaluate("$('gpuAvailability').textContent.includes('WebGPU unavailable') && !detected.adapter")
        assert all(v == '\u2014' for v in finished['gpu'])
    assert evaluate("""(() => {
        const time = $('measurementTime').textContent;
        $('context').value='8192'; $('context').dispatchEvent(new Event('input'));
        $('target').value='10'; $('target').dispatchEvent(new Event('input'));
        return assessed && time && $('measurementTime').textContent===time;
    })()""")
    evaluate("document.getElementById('query').value='Qwen'; document.getElementById('query').dispatchEvent(new Event('input'))")
    assert evaluate("[...document.querySelectorAll('#rows tr')].every(row=>row.dataset.build.includes('qwen'))")
    evaluate("document.querySelector('[data-series=cpu]').click()")
    assert evaluate("document.querySelector('[data-series=cpu]').getAttribute('aria-pressed')") == 'false'
    evaluate("document.getElementById('traceWindow').value='20'; document.getElementById('traceWindow').dispatchEvent(new Event('change'))")
    assert evaluate("document.getElementById('traceScale').textContent.includes('20 s')")
    evaluate("document.getElementById('pause').click()")
    assert evaluate("document.getElementById('pause').textContent") == 'Resume view'
    evaluate("document.getElementById('resetGraph').click()")
    assert evaluate("tracking.points.length") == 0
    assert not errors, errors
    print('PASS: direct file startup, CPU/GPU run, model filtering, stop and rerun', flush=True)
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
