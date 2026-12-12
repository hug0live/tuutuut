"""Compilation jetable avec React de production et de développement."""
import browser as b
from contextlib import ExitStack
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import threading
from playwright.sync_api import sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(stack, mode):
    path = Path(stack.enter_context(tempfile.TemporaryDirectory()))
    env = {**os.environ, 'NODE_ENV': mode, 'VITE_BASE_PATH': '/',
           'VITE_APP_LAST_UPDATED_AT': '2026-12-11T20:56:35Z',
           'VITE_BUS_TRACKER_PROXY_PATH': '/api/bus-tracker'}
    subprocess.run(['node_modules/.bin/vite', 'build', '--config', 'tests/v2/vite.config.mjs', '--outDir', path, '--logLevel', 'error'],
                   env=env, check=True, stdout=subprocess.DEVNULL)
    code = next((path / 'assets').glob('index-*.js')).read_text()
    assert ('react.development.js' in code or 'react.devtools' in code or 'React DevTools' in code) == (mode == 'development')
    (path / 'observer.html').write_text('<html lang="fr"></html>')
    for prefix in ['api/bus-tracker', 'bt']:
        target = path / prefix / 'lines/23931/online-vehicles'
        target.parent.mkdir(parents=True)
        target.write_text(json.dumps(b.DATA['t2c']['lots'][0]['data']))
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Quiet, directory=str(path)))
    stack.callback(server.server_close)
    stack.callback(server.shutdown)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{server.server_port}/'


def catalog(city):
    data = json.loads(Path(f'src/{city}BusCatalog.json').read_text())
    line = next(x for x in data['lines'] if x['id'] == ('59' if city == 'tbm' else 'A'))
    stops = {s for p in line['patterns'] for s in p['stopIds']}
    return dict(lines=[line], stops=[s for s in data['stops'] if s['id'] in stops])


with ExitStack() as stack:
    b.CATALOGS = {c: catalog(c) for c in b.DATA}
    b.URLS = {mode: serve(stack, mode) for mode in ['production', 'development']}
    pw = stack.enter_context(sync_playwright())
    b.BROWSER = pw.chromium.launch(executable_path=os.getenv('CHROMIUM') or shutil.which('chromium'),
                                   args=['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    stack.callback(b.BROWSER.close)
    b.gps_changes()
    if os.getenv('GPS_ONLY') == '1':
        print('GPS OK')
        raise SystemExit
    b.startup()
    b.polling()
    b.expiry()
    b.display()
    b.worker()
    print(json.dumps(b.RESULTS, ensure_ascii=False))
