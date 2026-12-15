"""Rejeu de l'application compilée dans Chromium avec une horloge arrêtée."""
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timezone
import json
from pathlib import Path
import re

HERE = Path(__file__).parent
DATA = {c: json.loads((HERE / f'fixtures/{c}.json').read_text()) for c in ('t2c', 'tbm')}
INIT = (HERE / 'browser-init.js').read_text()
RESULTS = {}
CITIES = {'t2c': 'clermont-ferrand', 'tbm': 'bordeaux'}


def check(key, label, actual, expected):
    result = RESULTS.setdefault(key, {'count': 0, 'failures': []})
    result['count'] += 1
    if actual != expected:
        result['failures'].append(dict(label=label, actual=actual, expected=expected))


def instant(ms):
    return datetime.fromtimestamp(ms/1000, timezone.utc)


def config(c='t2c', count=1, certified=False, **opts):
    source = deepcopy(DATA[c])
    selections = source['selections'][:count]
    catalog = deepcopy(CATALOGS[c])
    # Contrat de quai explicite du banc. Aucun rapprochement sur les libellés.
    parents = {'PAGAA': 'P', 'PAGAR': 'P', 'VEGNA': 'V', 'VEGNR': 'V', '7337': 'H'}
    for stop in catalog['stops']:
        if stop['id'] in parents:
            stop['parentStation'] = parents[stop['id']]
    for item, parent in zip(selections, ['H'] if c == 'tbm' else ['P', 'V']):
        item['id'] = item['stop']['id'] = 'stop-group:parent:' + parent
    line = catalog['lines'][0]
    line['patterns'] = [p for p in line['patterns'] if p['id'] in
                        ('A:0:e05500d04d', 'A:1:2f55e1affe', '59:0:34d66347b5')]
    if certified:
        # Identités de test distinctes des véhicules enregistrés.
        row = source['lots'][0]['data'][2]
        row.update(id=98764, ref='test:Vehicle:98764')
        row['activity'].update(markerId='test:Marker:98764')
        source['lots'][0]['data'] = [row]
    return dict(city=CITIES[c], selections=selections, catalog=catalog, certified=certified,
                network=source['network']['data'], rows=source['lots'][0]['data'],
                second=[], hold=opts.pop('hold', []), **opts)


def two_lines(cycle=False, city="t2c"):
    cfg = config(city, certified=True)
    line = deepcopy(cfg['catalog']['lines'][0])
    line.update(id='Y', shortName='Y')
    if cycle:
        for pattern in line['patterns']:
            pattern['stopIds'][:3] = reversed(pattern['stopIds'][:3])
    cfg['catalog']['lines'].append(line)
    cfg['network']['lines'].append(dict(id=99000, number='Y', archivedAt=None, type='TRAMWAY', references=['test:Line:Y']))
    item = deepcopy(cfg['selections'][0]['lines'][0])
    item['line'].update(id='Y', shortName='Y')
    cfg['selections'][0]['lines'].append(item)
    row = deepcopy(cfg['rows'][0])
    row.update(id=98765, ref='T2C::Vehicle:98765')
    row['activity'].update(lineId=99000, markerId='T2C::VehicleTracking:98765')
    cfg['second'] = [row]
    return cfg


def flush(p):
    # Yield to React's MessageChannel scheduler without moving the test clock.
    p.evaluate('''async () => {
      for(let i=0;i<16;i++) await new Promise(done=>{
        const c=new MessageChannel()
        c.port1.onmessage=()=>{c.port1.close();c.port2.close();done()}
        c.port2.postMessage(0)
      })
    }''')


def snap(p, action=''):
    if action:
        p.evaluate(action)
    flush(p)
    return p.evaluate('snapshot()')


def advance(p, ms):
    p.clock.run_for(ms)
    return snap(p)


def calls(p, kind='X'):
    return p.evaluate('k=>net.calls.filter(c=>c.kind===k)', kind)


def warm(p):
    first = advance(p, 10000)
    assert first['markers'], (first, p.evaluate('net.calls'))
    return first


@contextmanager
def page(cfg, mode='production', width=1500, observer=False):
    ctx = BROWSER.new_context(timezone_id='Europe/Paris', service_workers='block',
                              viewport={'width': width, 'height': 980})
    base = URLS[mode]
    ctx.route('**/*', lambda r: r.continue_() if r.request.url.startswith(base) else r.abort())
    errors = []
    p = ctx.new_page()
    p.set_default_timeout(4000)
    p.on('pageerror', lambda e: errors.append(e.stack))
    now = DATA['tbm' if cfg['city'] == 'bordeaux' else 't2c']['lots'][0]['ms']
    now = cfg.get('now', now)
    p.clock.install(time=instant(now-60000))
    p.clock.pause_at(instant(now))
    if observer:
        other = ctx.new_page()
        other.goto(base+'observer.html')
        other.evaluate('window.writes=[];onstorage=e=>writes.push([e.key,e.newValue]);void 0')
        p.observer = other
    p.add_init_script(INIT+'\ninstall('+json.dumps(cfg)+')')
    p.goto(base)
    flush(p)
    try:
        yield p
        assert p.evaluate('net.unknown') == []
        if not cfg.get('fault'):
            assert not errors, errors
    finally:
        ctx.close()


def draft(p, index, stop='La Pardieu Gare'):
    p.locator('#stop-search-input').fill(stop)
    flush(p)
    p.locator('.result-button').first.evaluate('e=>e.click()')
    flush(p)
    p.locator('select.nav-select').nth(1).select_option(index=index)
    flush(p)
    assert p.locator('.nav-confirm-button').is_enabled()


def startup():
    for mode in URLS:
        with page(config(hold=['X'], certified=True), mode) as p:
            advance(p, 100)
            assert len(calls(p)) == 1
            s = snap(p, 'net.hold=[];net.release()')
            assert s['markers'] == ['98764'], s
            renders = [json.loads(x) for x in p.evaluate('net.renders')]
            check('Q01.1', mode+' publication à 100 ms', bool(s['meta']) and not s['loading'], True)
            check('Q01.1', mode+' états publiés', len([x for x in renders if x[1]]), 1)
            check('Q01.1', mode+' avant poll', len(calls(p)), 1)
            check('Q01.1', mode+' état vide après résolution', not (s['meta'] or s['loading']), False)
    with page(config(certified=True)) as p:
        warm(p)
        p.evaluate("net.hold=['X'];net.calls=[]")
        advance(p, 10000)
        assert len(calls(p)) == 1
        draft(p, 2)
        p.locator('.nav-confirm-button').evaluate('e=>e.click()')
        before = snap(p)
        check('Q01.2', 'nouveau sens immédiatement en charge',
              bool(before['loading'] or before['meta'] or len(calls(p)) > 1), True)
        after = snap(p, 'net.release()')
        for label, s in [('substitution', before), ('résolution', after)]:
            check('Q01.2', label, ['Pardieu' in str(s['dirs']), s['real']], [False, 0])
    cfg = config(count=0)
    cfg['city'] = None
    with page(cfg) as p:
        check('Q01.3', 'sans ville', calls(p), [])
        for city in ['clermont-ferrand', 'lyon', 'bordeaux']:
            p.locator('.nav-field--city select').select_option(city)
            advance(p, 10100)
            check('Q01.3', city+' seule', calls(p), [])
    cfg = config()
    cfg['selections'][0].update(id='stop-group:disparu', stop=dict(id='stop-group:disparu', name='Disparu'))
    with page(cfg) as p:
        s = snap(p, "dispatchEvent(new Event('focus'))")
        check('Q02.1', 'focus', [s['markers'], s['real']], [[], 0])
        check('Q02.1', 'revalidation', bool(re.search('revalid|introuvable', p.locator('body').inner_text(), re.I)), True)
    with page(config(), observer=True) as p:
        p.locator('.nav-field--city select').select_option('bordeaux')
        flush(p)
        flush(p.observer)
        writes = p.observer.evaluate('writes')
        assert writes
        for key, value in writes:
            if key.endswith('::bordeaux'):
                check('Q03.1', 'favoris Bordeaux', len(json.loads(value)), 0)
            if key.endswith('lines-by-city'):
                check('Q03.1', 'lignes Bordeaux', json.loads(value)['cities'].get('bordeaux', {}).get('selectedLineIds', []), [])
    with page(config(count=0)) as p:
        draft(p, 1)
        p.locator('#stop-search-input').fill('Un autre arrêt')
        flush(p)
        check('Q04.1', 'confirmation désactivée', p.locator('.nav-confirm-button').is_disabled(), True)
    for fault in ['denied', 'json', 'quota']:
        with page(config(fault=fault)) as p:
            check('Q04.2', fault+' démarrage', p.locator('.nav-field--city').count(), 1)
            if fault != 'json':
                check('Q04.2', fault+' signal', bool(re.search('stockage|persist|enregistr', p.locator('body').inner_text(), re.I)), True)


def polling():
    cfg = two_lines()
    with page(cfg) as p:
        first = warm(p)
        p.evaluate("net.hold=['X','Y'];net.rows=net.rows.slice(0,1)")
        advance(p, 10000)
        advance(p, 100)
        s = snap(p, "net.release('X')")
        check('Q05.1', 'X à 100 ms', s['meta'] != first['meta'], True)
        s = advance(p, 7900)
        check('Q05.1', 'Y à 8 s', [calls(p, 'Y')[-1]['aborted'], s['warning']], [True, 1])
        check('Q05.1', 'aucun lot précédent', '98765' in s['markers'], False)
    with page(config(count=2, certified=True)) as p:
        warm(p)
        p.evaluate("net.hold=['X'];net.calls=[];net.rows=[]")
        advance(p, 10000)
        for event in ['focus', 'pageshow', 'online']:
            snap(p, f"dispatchEvent(new Event('{event}'))")
        remove = p.locator('button[aria-label^="Retirer"]')
        remove.first.evaluate('e=>e.click()')
        flush(p)
        check('Q05.2', 'mutualisation', len(calls(p)), 1)
        s = snap(p, 'net.release()')
        check('Q05.2', 'second abonné reçoit le lot vide', [bool(s['meta']), s['markers']], [True, []])
        advance(p, 10000)
        remove.first.evaluate('e=>e.click()')
        flush(p)
        check('Q05.2', 'annulation immédiate', calls(p)[-1]['aborted'], True)
        n = len(calls(p))
        advance(p, 20000)
        check('Q05.2', 'arrêt du poll', len(calls(p)), n)
    with page(config(hold=['catalog'])) as p:
        s = advance(p, 8000)
        check('Q05.3', 'à 8 s', [s['loading'], calls(p, 'catalog')[0]['aborted']], [0, True])
        advance(p, 1000)
        snap(p, 'net.hold=[];net.release()')
        check('Q05.3', 'aucun effet tardif', len(calls(p)), 0)
        snap(p, "dispatchEvent(new Event('focus'))")
        check('Q05.3', 'nouvel essai', len(calls(p, 'catalog')) >= 2, True)
    errors = set()
    for mode in [503, 403, 429, 'html', 'json', 'timeout']:
        with page(config(certified=True)) as p:
            warm(p)
            p.evaluate('m=>net.mode=m', mode)
            s = advance(p, 10000)
            if mode == 'timeout':
                s = advance(p, 8000)
            errors.add(tuple(p.locator('.inline-warning').all_text_contents()))
            check('Q16.1', str(mode)+' retrait', [len(s['markers']), s['real']], [0, 0])
            p.evaluate('net.mode=200;net.rows=[]')
            n = len(calls(p))
            s = advance(p, 10000)
            if mode == 429:
                check('Q16.1', 'Retry-After', len(calls(p)), n)
                s = advance(p, 50000)
            check('Q16.1', str(mode)+' vide', [s['markers'], s['real']], [[], 0])
    check('Q16.1', 'motifs distincts', len(errors), 6)
    with page(two_lines()) as p:
        first = warm(p)
        assert '98765' in first['markers'], (first, p.evaluate('net.calls'))
        p.evaluate("net.hold=['Y']")
        advance(p, 10000)
        s = advance(p, 8000)
        check('Q16.2', 'aucun Y sous la date de X', '98765' in s['markers'], False)
        check('Q16.2', 'X conservée', any(x != '98765' for x in s['markers']), True)


def expiry():
    with page(config(certified=True)) as p:
        warm(p)
        s = advance(p, 23499)
        check('Q17.3', 'avant franchissement possible', s['markers'], ['98764'])
        s = advance(p, 1)
        check('Q17.3', 'échéance avant prochain poll', s['markers'], [])
    with page(config(certified=True)) as p:
        warm(p)
        advance(p, 2000)
        p.context.set_offline(True)
        s = snap(p)
        for label in ['+12 s', '+360 s']:
            if label == '+360 s':
                p.clock.fast_forward(348000)
                s = snap(p)
            check('Q17.1', label, [len(s['markers']), s['real']], [0, 0])
    with page(config(certified=True)) as p:
        warm(p)
        snap(p, """net.hold=['X']; Object.defineProperty(document,'visibilityState',
            {configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'))""")
        p.clock.fast_forward(360000)
        s = p.evaluate("""()=>{delete document.visibilityState
          document.dispatchEvent(new Event('visibilitychange')); return snapshot()}""")
        check('Q17.2', 'première image', [len(s['markers']), s['real']], [0, 0])
    for offset in [-30000, 0]:
        with page(config(certified=True)) as p:
            warm(p)
            p.clock.fast_forward(70000)
            p.clock.set_system_time(instant(DATA['t2c']['lots'][0]['ms']+offset))
            s = snap(p, "dispatchEvent(new Event('pageshow'))")
            check('Q17.3', 'horloge '+str(offset), [len(s['markers']), s['real']], [0, 0])


def display():
    for width in [390, 1500]:
        for city in DATA:
            with page(config(city), width=width) as p:
                s = advance(p, 10000)
                check('Q23.2', f'{city} {width} diagramme actif', bool(calls(p) and s['meta'] and
                      p.locator('.combined-diagram .diagram-rail').count()), True)
                desc = ' '.join(p.locator('svg desc').all_text_contents())
                accessible = p.locator('body').aria_snapshot()
                label = f'{city} {width}'
                check('Q23.2', label+' bus', bool(re.search(r'\bbus\b', s['cards']+' '+accessible, re.I)), False)
                check('Q23.2', label+' réseau', 'TCL' in desc, False)
                check('Q23.2', label+' libellé exact', city.upper() in desc, True)
                check('Q23.2', label+' flèches', len(s['markers']), 0)
                if city == 'tbm':
                    assert p.evaluate('net.rows.some(r=>r.id===9377)')
                    check('Q18.1', label+' marqueur non prouvé', '9377' in s['markers'], False)
                    check('Q18.1', label+' extrapolation', [s['real'], 'approche' in s['cards']], [0, False])
        cfg = config()
        cfg['rows'] = []
        # 21:56:35.793 à Paris. Le départ est à +20 s au deuxième cycle.
        cfg['catalog']['theoreticalTimetables'] = dict(
            services=[dict(id='39', days='1111111', startDate='20261211', endDate='20261211')],
            exceptions={})
        stop = next(s for s in cfg['catalog']['stops'] if s['id'] == 'PAGAA')
        cfg['catalog']['theoreticalTimetables']['stopSchedules'] = {'A|0|'+stop['id']: [[0, [79026]]]}
        with page(cfg, width=width) as p:
            advance(p, 10000)
            advance(p, 207)
            cards = '.next-arrival-card' if width > 500 else '.mobile-arrivals-card__item'
            text = ' '.join(p.locator(cards).all_text_contents())
            check('Q18.2', str(width)+' théorique', ['Théorique' in text, 'approche' in text], [True, False])
            advance(p, 21000)
            text = ' '.join(p.locator(cards).all_text_contents())
            check('Q18.2', str(width)+' passé', ['Théorique' in text, 'approche' in text], [False, False])
        cfg = config()
        detail = json.loads((HERE / 'fixtures/details.json').read_text())['T2C-0-51532']
        # Rejouer les coordonnées calculées dans la liste consommée par l'application.
        row = detail['online']
        row['lastSeenAt'] = cfg['rows'][2]['lastSeenAt']
        row['activity']['position'] = detail['data']['position']
        cfg['rows'] = [row]
        with page(cfg, width=width) as p:
            s = advance(p, 10000)
            check('B39', str(width)+' point calculé', [s['markers'], s['real']], [[], 0])
            check('B39', str(width)+' arbre accessible', 'Temps réel' in p.locator('body').aria_snapshot(), False)
        # Citation réelle du tableau de Bordeaux et événement GTFS de test indépendant.
        # La liste de véhicules est bloquée, puis vide. La citation expire à +60 s.
        data = json.loads((HERE / 'fixtures/tbm-quai.json').read_text())['event']['stopDepartures']['departures']
        board = dict(ref='TBM:StopPoint:4585', stopId='stop-group:4585', direction='0', revision='r',
                     destination='Le Haillan Rostand', data=data, budget=60000)
        cfg = config('tbm', board=board, hold=['X'], now=int(datetime.fromisoformat(data['at']).timestamp()*1000)+1)
        cfg['rows'] = []
        cfg['selections'][0].update(id=board['stopId'], stop=dict(id=board['stopId'], name='Stade Chaban Delmas'))
        cfg['catalog']['theoreticalTimetables'] = dict(
            services=[dict(id='s', days='1111111', startDate='20261211', endDate='20261211')],
            exceptions={}, stopSchedules={}, events={'59|0|4585': [[0, 'test', 25, 81960, 81960]]})
        with page(cfg, width=width) as p:
            s = advance(p, 100)
            check('B39', str(width)+' acquisition', bool(calls(p)), True)
            a11y = p.locator('body').aria_snapshot()
            for label, text in [('cartes', s['cards']), ('accessibilité', a11y)]:
                for value in ('Prévision Bus Tracker', 'tableau de 22:38', '22:55', 'Théorique', '22:46'):
                    check('B39', str(width)+' '+label+' '+value, value in text, True)
            check('B39', str(width)+' prévision sans suivi', [s['markers'],s['real']], [[],0])
            snap(p, 'net.hold=[];net.release()')
            s = advance(p, 59899)
            check('B39', str(width)+' échéance du tableau', ['Prévision Bus Tracker' in s['cards'],
                  'Théorique' in s['cards']], [False, True])
        cfg = config(certified=True)
        cfg['rows'] = [deepcopy(cfg['rows'][0]) for _ in range(7)]
        for i, row in enumerate(cfg['rows']):
            row.update(id=i+1, ref=f'T2C::Vehicle:{i+1}')
            row['activity']['markerId'] = f'T2C::VehicleTracking:{i+1}'
        with page(cfg, width=width) as p:
            warm(p)
            selector = '.combined-diagram' if width > 500 else '.mobile-arrivals-card'
            positions = p.locator(selector+' .vehicle-marker').evaluate_all('els=>els.map(e=>e.style.transform)')
            check('Q23.1', str(width)+' aucun décalage longitudinal', len(set(x.split(',')[0] for x in positions)), 1)
            check('Q23.1', str(width)+' groupe accessible', '7 véhicules' in p.locator('body').aria_snapshot(), True)
        with page(two_lines(cycle=True), width=width) as p:
            advance(p, 10000)
            check('Q23.1', str(width)+' cycle non fusionné', p.locator('.combined-diagram .line-badge').count() == 2, False)


def worker():
    ctx = BROWSER.new_context(service_workers='allow')
    p = ctx.new_page()
    p.goto(URLS['production']+'observer.html')
    p.evaluate("""async()=>{await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready}""")
    p.reload()
    assert p.evaluate('!!navigator.serviceWorker.controller')
    request = """async path=>{try{
        const r=await fetch(path,{cache:'no-store'})
        return r.ok?(await r.json()).length:0
    }catch{return 0}}"""
    paths = ['/'+prefix+'/lines/23931/online-vehicles' for prefix in ['api/bus-tracker', 'bt']]
    for path in paths:
        assert p.evaluate(request, path) == 5
    # Une navigation contrôlée met la coquille en cache avant redémarrage.
    p.reload()
    assert p.evaluate("caches.match('/observer.html').then(Boolean)")
    ctx.set_offline(True)
    p.close()
    p = ctx.new_page()
    p.goto(URLS['production']+'observer.html')
    assert p.evaluate('!!navigator.serviceWorker.controller')
    for path in paths:
        check('Q24.2', path+' hors ligne', p.evaluate(request, path), 0)
        check('Q24.2', path+' persistance', p.evaluate('async path=>!!(await caches.match(path))', path), False)
    ctx.close()


def gps_changes():
    for city in DATA:
        cfg = two_lines(city=city)
        selection = cfg['selections'][0]
        stop = selection['stop']['name']
        if city == 'tbm':
            for line in cfg['catalog']['lines']:
                line['patterns'].extend(p for p in CATALOGS[city]['lines'][0]['patterns']
                                        if p['id'] == '59:1:077ab76603')
            direction = cfg['catalog']['lines'][0]['directions'][0]
            selection['directionName'] = direction['name']
            for item in selection['lines']:
                item['direction'] = direction
        selection['lines'] = selection['lines'][:1]
        cfg['hold'] = ['X']
        if city == 'tbm':
            # Deux preuves isolées sur la même ligne, à des abscisses distinctes.
            pair = deepcopy(cfg)
            other = pair['second'].pop()
            other['activity']['lineId'] = 42
            other.update(ref='test:Vehicle:98765')
            other['activity']['markerId'] = 'test:Marker:98765'
            pair['rows'].append(other)
            for width in (390, 1500):
                with page(pair, width=width) as p:
                    assert len(calls(p)) == 1 and not p.locator('.vehicle-marker').count()
                    s = snap(p, 'net.hold=[];net.release()')
                    assert sorted(s['markers']) == ['98764', '98765'], s
                    visible = p.locator('.vehicle-marker:visible')
                    assert visible.count() == 2
                    assert len(set(visible.evaluate_all('els=>els.map(e=>e.style.transform)'))) == 2
                    p.evaluate('net.rows=net.rows.slice(1)')
                    assert advance(p, 10000)['markers'] == ['98765']
                    p.evaluate('net.rows=[]')
                    assert not advance(p, 10000)['markers']
        with page(cfg) as p:
            assert not snap(p)['markers'] and calls(p)
            assert snap(p, 'net.hold=[];net.release()')['markers'] == ['98764']
            p.evaluate("net.hold=['X','Y']")
            advance(p, 10000)
            draft(p, 2, stop)
            p.locator('.nav-confirm-button').evaluate('e=>e.click()')
            assert p.locator(".watch-pill").count() == 1
            assert not snap(p)['markers']
            assert not snap(p, 'net.release()')['markers']
            draft(p, 1, stop)
            p.locator('.nav-confirm-button').evaluate('e=>e.click()')
            assert snap(p, 'net.release()')['markers'] == ['98764']
            advance(p, 10000)
            draft(p, 1, stop)
            p.locator('.nav-multiselect__trigger').evaluate('e=>e.click()')
            for box in p.locator('.nav-multiselect__option input').all():
                box.evaluate('e=>e.click()')
                flush(p)
            p.locator('.nav-confirm-button').evaluate('e=>e.click()')
            assert not snap(p)['markers'] and calls(p, 'Y')
            assert not snap(p, "net.release('X')")['markers']
            assert snap(p, "net.release('Y')")['markers'] == ['98765']

    for collision in ('none', 'vehicle', 'marker'):
        cfg = two_lines()
        if collision == 'vehicle':
            cfg['second'][0]['id'] = cfg['rows'][0]['id']
        if collision == 'marker':
            cfg['second'][0]['activity']['markerId'] = cfg['rows'][0]['activity']['markerId']
        with page(cfg) as p:
            s = snap(p)
            assert calls(p) and calls(p, 'Y') and s['meta']
            if collision == 'none':
                assert sorted(s['markers']) == ['98764', '98765'], s
            else:
                assert not p.locator('.vehicle-marker').count(), s
