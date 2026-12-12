"""Rejeu Chromium hors ligne sur Vite dev. Le trafic BT reste dans Playwright."""
from datetime import datetime, timezone
from pathlib import Path
import json
import os
import shutil
import sys
from playwright.sync_api import sync_playwright

base = os.environ.get('VITE_TEST_URL', 'http://127.0.0.1:5183/')
fixtures = Path(__file__).parent / 'fixtures'
cases = [('tbm', 'bordeaux', '59', 'TCDELM1', 'Sens 0 · plusieurs destinations', 42),
         ('t2c', 'clermont-ferrand', 'A', 'UCAC', 'La Pardieu Gare', 23931)]
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
    for city, name, route, parent, direction, line in cases:
        if len(sys.argv)>1 and city!='tbm':
            continue
        event = (json.loads(Path(sys.argv[1]).read_text()) if len(sys.argv)>1 else
                 json.loads((fixtures / f'{city}-quai.json').read_text())['event'])
        board = event['stopDepartures']['departures']
        now = datetime.fromisoformat(board['at']).timestamp()+1
        ctx = browser.new_context(timezone_id='Europe/Paris', service_workers='block')
        ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base) else r.abort())
        sent=[]
        sockets=[]
        def intercept(ws):
            sockets.append(ws)
            def receive(raw):
                sent.append(json.loads(raw))
                ws.send('{"type":"hello","version":1}')
                ws.send(json.dumps(event))
            ws.on_message(receive)
        ctx.route_web_socket('wss://bus-tracker.fr/api/ws',intercept)
        p=ctx.new_page()
        p.on('pageerror',lambda e:print(e))
        p.clock.install(time=datetime.fromtimestamp(now-60,timezone.utc))
        p.clock.pause_at(datetime.fromtimestamp(now,timezone.utc))
        key='stop-group:parent:'+parent
        selection=dict(id=key,stop=dict(id=key,name=board['stop']['name']),directionKey=direction,
                       directionName=direction,lines=[dict(line=dict(id=route,shortName='A'),
                                                        direction=dict(id='0',name=direction))])
        p.add_init_script('localStorage.setItem("tuutuut::selected-city-id",'+json.dumps(name)+');localStorage.setItem("tuutuut::watch-selections::'+name+'",JSON.stringify('+json.dumps([selection])+'));')
        p.goto(base)
        card=p.locator('.next-arrival-card').first
        try:
            card.get_by_text('Prévision Bus Tracker',exact=True).wait_for(timeout=18000)
        except Exception:
            print(sent,p.locator('body').inner_text()[:600])
            raise
        assert sent==[dict(type='watch-stop',stop=dict(ref=board['stopPointRef'],direction='departures'))]
        row=next(r for r in board['departures'] if r['lineId']==line and r.get('realtime'))
        for selector in ['.next-arrival-card','.mobile-arrivals-card__item']:
            text=p.locator(selector).first.text_content()
            assert row['expectedTime'][11:16] in text and row['destination'] in text, text
        print(city,card.inner_text(),flush=True)
        assert not p.locator('.vehicle-marker,.next-arrival-card__source--realtime').count()
        if city=='t2c':
            p.clock.run_for(58000)
            assert 'Prévision Bus Tracker' in card.inner_text()
            p.clock.run_for(1001)
        else:
            sockets[0].close()
        card.get_by_text('Prévision Bus Tracker',exact=True).wait_for(state='detached',timeout=4000)
        assert 'Théorique' in card.inner_text(),card.inner_text()
        p.clock.run_for(11000)
        assert len(sent)==1 and not p.get_by_text('Prévision Bus Tracker',exact=True).count()
        ctx.close()
    browser.close()
