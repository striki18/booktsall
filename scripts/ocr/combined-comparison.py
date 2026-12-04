"""Run the web server, OCR and a hash-verified bulk ZIP in the same cgroup."""
import concurrent.futures
import json
import pathlib
import shutil
import subprocess
import sys
import time
from urllib.request import urlopen

engine, original, output = sys.argv[1:]
original, output = pathlib.Path(original), pathlib.Path(output)
output.mkdir(exist_ok=True)
fixtures = json.loads((original / 'manifest.json').read_text())
subset = [next(row for row in fixtures if row['category'] == name)
          for name in ('scan', 'multipage', 'receipt', 'photo')]
fixture_dir = output.parent / 'combined-fixtures'
fixture_dir.mkdir(exist_ok=True)
for row in subset:
    shutil.copyfile(original / row['filename'], fixture_dir / row['filename'])
(fixture_dir / 'manifest.json').write_text(json.dumps(subset))

def docker(*args, timeout=90):
    return subprocess.check_output(['docker', *args], text=True, timeout=timeout).strip()

zip_program = """
import {randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {buildEvidencePackageZip,verifyEvidencePackageZip} from './lib/evidence-package-zip.ts';
const start = performance.now();
const files = Array.from({length:10},(_,i)=>({
  documentId:String(i), folderName:'Bulk fixture', fileName:'evidence-'+i+'.bin',
  buffer:randomBytes(20*1024*1024),
}));
const archive = await buildEvidencePackageZip('benchmark',files);
const verified = await verifyEvidencePackageZip(archive);
if(!verified.valid) throw Error('ZIP verification failed');
console.log(JSON.stringify({inputBytes:files.length*files[0].buffer.length,zipBytes:archive.length,milliseconds:performance.now()-start}));
"""

def login():
    started = time.monotonic()
    with urlopen('http://127.0.0.1:3000/login', timeout=10) as response:
        if response.status != 200 or not response.read():
            raise RuntimeError('Login did not return HTML')
    return time.monotonic() - started

rows = []
for memory in ('1g', '2g', '4g'):
    name = 'comparison-' + memory
    row = {'memory':memory, 'cpuLimit':2, 'passed':False}
    try:
        start = time.monotonic()
        docker('run','-d','--name',name,'--cpus','2','--memory',memory,'--memory-swap',memory,
               '-p','127.0.0.1:3000:3000',
               '-e','NEXT_PUBLIC_SUPABASE_URL=https://benchmark.invalid',
               '-e','NEXT_PUBLIC_SUPABASE_ANON_KEY=fixture-only',
               '-e','SUPABASE_SERVICE_ROLE_KEY=fixture-only',
               '-e','OMP_THREAD_LIMIT=2','-e','OMP_NUM_THREADS=2',
               '-v',f'{pathlib.Path.cwd() / ".next"}:/srv/booktsall/.next:ro',
               '-v',f'{pathlib.Path.cwd() / "scripts/ocr/tesseract-feasibility.mjs"}:/srv/booktsall/scripts/ocr/tesseract-feasibility.mjs:ro',
               '-v',f'{fixture_dir}:/bench/data:ro','-v',f'{output}:/bench/results',
               'booktsall-ocr:ci','node','node_modules/next/dist/bin/next','start','-H','0.0.0.0','-p','3000')
        for _ in range(30):
            try:
                login()
                break
            except OSError:
                time.sleep(0.5)
        else:
            raise RuntimeError('App did not become ready')
        row['startupSeconds'] = time.monotonic() - start
        row['idleBytes'] = int(docker('exec',name,'cat','/sys/fs/cgroup/memory.current'))
        with concurrent.futures.ThreadPoolExecutor(max_workers=7) as pool:
            scans = pool.submit(docker, 'exec', name, 'node', 'scripts/ocr/tesseract-feasibility.mjs',
                                '/bench/data', engine, '/bench/results/combined-'+memory+'-ocr.json', timeout=450)
            archive = pool.submit(docker,'exec',name,'node','--input-type=module','-e',zip_program,timeout=170)
            row['loginResponseSeconds'] = list(pool.map(lambda _: login(), range(24)))
            scans.result()
            row['zip'] = json.loads(archive.result())
        ocr = json.loads((output / ('combined-'+memory+'-ocr.json')).read_text())
        row['recognition'] = ocr['summary']
        row['passed'] = ocr['summary']['recognized'] == len(subset) and ocr['summary']['unsafeAutoEligible'] == 0
    except (OSError, ValueError, subprocess.SubprocessError, RuntimeError) as error:
        row['failure'] = type(error).__name__
        row['exitCode'] = getattr(error,'returncode',None)
    finally:
        try:
            row['peakBytes'] = int(docker('exec',name,'cat','/sys/fs/cgroup/memory.peak'))
            row['cpuUsec'] = int(docker('exec',name,'cat','/sys/fs/cgroup/cpu.stat').splitlines()[0].split()[1])
            row['memoryEvents'] = docker('exec',name,'cat','/sys/fs/cgroup/memory.events')
            if int(dict(line.split() for line in row['memoryEvents'].splitlines())['oom_kill']) > 0:
                row['passed'] = False
        except (OSError, ValueError, subprocess.SubprocessError):
            row['passed'] = False
        subprocess.run(['docker','inspect',name,'--format','{{.State.OOMKilled}}'],check=False)
        subprocess.run(['docker','rm','-f',name],check=False,stdout=subprocess.DEVNULL)
    rows.append(row)
    (output / 'combined.json').write_text(json.dumps(rows,indent=2))
    print(json.dumps(row),flush=True)
if not any(row['passed'] for row in rows):
    raise SystemExit('All combined budgets failed')
