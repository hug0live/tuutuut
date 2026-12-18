"""Rejeu Chromium d'une reprise de veille et d'un saut d'horloge au premier plan."""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
from playwright.sync_api import sync_playwright

base = os.environ.get('VITE_TEST_URL', 'http://127.0.0.1:5184/')
capture = json.loads((Path(__file__).parent / 'fixtures' / 'tcl-br60-20261217.json').read_text())
start = datetime.fromisoformat(capture['board']['at']).astimezone(timezone.utc) + timedelta(seconds=1)
step = timedelta(milliseconds=5714)
key = 'stop-group:10352'
direction = 'Perrache'
favorite = dict(id=key, stop=dict(id=key, name='Leclerc - Général Frère'),
                directionName=direction, directionKey=direction,
                lines=[dict(line=dict(id='BR60', shortName='BR60'), direction=dict(id='1', name=direction))])
storage = {'tuutuut::selected-city-id': 'lyon',
           'tuutuut::watch-selections::lyon': json.dumps([favorite])}

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN') or shutil.which('chromium'))
    p = browser.new_page(viewport=dict(width=390, height=844), timezone_id='Europe/Paris',
                         service_workers='block', is_mobile=True, has_touch=True)
    p.add_init_script('Object.assign(localStorage,' + json.dumps(storage) + ');'
                      'window.testVisibility = "visible";'
                      'Object.defineProperty(document,"visibilityState",{get:()=>window.testVisibility});')

    def tracker(route):
        path = route.request.url.split('?')[0]
        if path.endswith('/departures'):
            return route.fulfill(json=capture['board'])
        if path.endswith('/alerts'):
            return route.fulfill(json=capture['alert'])
        if '/networks/' in path:
            return route.fulfill(json={**capture['network'], 'operators': []})
        return route.fulfill(json=[])

    p.route('**/api/bus-tracker/**', tracker)
    p.clock.install(time=start - timedelta(minutes=1))
    p.clock.pause_at(start)
    p.goto(base)
    arrival = p.locator('.next-arrival-card').get_by_text('Prévision Bus Tracker', exact=True).first
    arrival.wait_for(timeout=25000)
    p.locator('.board-diagnostics > summary').click()
    field = p.get_by_role('textbox', name='Détails du diagnostic')
    assert json.loads(field.input_value())['reception'] == 'OK'

    def visibility(state):
        p.evaluate('(state) => { window.testVisibility = state; document.dispatchEvent(new Event("visibilitychange")); }', state)

    visibility('hidden')
    arrival.wait_for(state='detached')
    p.clock.set_system_time(start + step)
    visibility('visible')
    arrival.wait_for()
    report = json.loads(field.input_value())
    assert report['reception'] == 'OK'
    resume = report['retourPremierPlan']
    assert resume['deltaMs'] == 5714 and resume['wallElapsedMs'] == 5714 and resume['monotonicElapsedMs'] == 0
    assert report['validationFavoriteOuHorloge'] is None

    p.clock.set_system_time(start + 2 * step)
    p.evaluate('window.dispatchEvent(new Event("focus"))')
    p.get_by_text('Écart entre les deux horloges pendant le suivi').first.wait_for()
    issue = json.loads(field.input_value())['validationFavoriteOuHorloge']['issues'][0]
    assert issue['code'] == 'CLIENT_CLOCK_CHANGED'
    assert issue['received']['deltaMs'] == 5714
    arrival.wait_for(state='detached')
    print('Chromium · reprise avec écart de 5714 ms, prévisions rétablies, saut au premier plan détecté')
    browser.close()
