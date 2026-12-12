"""Rejeu local des deux points TBM avec le serveur de développement par défaut."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
from playwright.sync_api import sync_playwright

fixtures = Path(__file__).parent / 'fixtures'
capture = json.loads((fixtures / 'tbm-gps-r5.json').read_text())
network = json.loads((fixtures / 'tbm.json').read_text())['network']['data']
first, second = capture['samples']
base = os.environ.get('VITE_TEST_URL', 'http://localhost:3000/')
key = 'stop-group:parent:TLGARDE'
direction = 'Sens 1 · plusieurs destinations'
selection = dict(id=key, stop=dict(id=key, name='La Gardette - Bassens - Carbon-Blanc'),
                 directionKey=direction, directionName=direction,
                 lines=[dict(line=dict(id='59',shortName='A'),direction=dict(id='1',name=direction))])

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
    p = browser.new_page(timezone_id='Europe/Paris', service_workers='block')
    p.add_init_script('localStorage.setItem("tuutuut::selected-city-id","bordeaux");'
                      'localStorage.setItem("tuutuut::watch-selections::bordeaux",JSON.stringify('
                      + json.dumps([selection]) + '));')
    reads = []

    def serve(route):
        url = route.request.url
        if url.startswith(base):
            return route.continue_()
        api = 'https://bus-tracker.fr/api/'
        if url == api+'networks/4?withDetails=true':
            data = network
        elif url == api+'lines/42/online-vehicles':
            data = [capture['row']]
        elif url == api+'vehicle-journeys/'+capture['row']['activity']['markerId']:
            reads.append(url)
            data = (first if len(reads) <= 2 else second)['detail']
        else:
            return route.abort()
        route.fulfill(json=data,headers={'Access-Control-Allow-Origin':base[:-1]})

    p.route('**/*',serve)
    start = first['received']/1000
    p.clock.install(time=datetime.fromtimestamp(start-60,timezone.utc))
    p.clock.pause_at(datetime.fromtimestamp(start,timezone.utc))
    p.goto(base)
    marker = p.locator('.combined-diagram .vehicle-marker')
    meta = p.locator('.line-diagram__meta')
    for i in range(3):
        if i:
            p.clock.run_for(11000)
        for _ in range(160):
            p.wait_for_timeout(100)
            if len(reads) > i:
                break
        assert len(reads) == i+1, p.locator('body').inner_text()[:350]
        p.wait_for_timeout(300)
        if i < 2:
            assert not p.locator('.vehicle-marker').count()
    assert marker.count() == 1, meta.inner_text()
    assert 'GPS signalé il y a 7 s' in meta.inner_text(), meta.inner_text()
    initial = marker.evaluate('e=>e.style.transform')
    p.clock.run_for(2000)
    assert 'GPS signalé il y a 9 s' in meta.inner_text()
    assert marker.evaluate('e=>e.style.transform') == initial
    p.clock.run_for(31000)
    p.wait_for_timeout(300)
    assert not p.locator('.vehicle-marker').count()
    print('Bordeaux A · démarrage, doublon, position, âge, retrait avant franchissement OK')
    browser.close()
