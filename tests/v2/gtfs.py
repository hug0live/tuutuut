"""Importer les micro-GTFS avec le générateur réel. Sa sortie est relative à __file__."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile


def generate(folder, city, variant):
    route = 'T1' if city == 'tcl' else 'A'
    files = {
        'agency': 'agency_timezone\nEurope/Paris\n',
        'routes': f'route_id,route_type,route_short_name,route_long_name\n{route},0,{route},Tram\n',
        'stops': 'stop_id,stop_name,stop_lat,stop_lon\nO,Origine,45,3\nP,Parc,45,3.01\nT,Terminus,45,3.02\n',
        'trips': 'route_id,trip_id,service_id,direction_id,trip_headsign\n',
        'stop_times': 'trip_id,stop_sequence,stop_id,arrival_time,departure_time,pickup_type,drop_off_type,timepoint\n',
        'calendar_dates': 'service_id,date,exception_type\n',
    }
    if variant != 'dates':
        files['calendar'] = ('service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n'
                             '39,1,1,1,1,1,1,1,20261210,20261212\n')
        files['calendar_dates'] += '39,20261211,2\n'
    else:
        files['calendar_dates'] += '39,20261211,1\n'
    if variant == 'frequency':
        files['frequencies'] = 'trip_id,start_time,end_time,headway_secs,exact_times\nC0,08:00:00,10:00:00,600,0\n'
    for i in range(2 if variant == 'rights' else 1):
        files['trips'] += f'{route},C{i},39,0,Terminus\n'
        files['stop_times'] += f'C{i},1,O,08:00:00,08:00:00,0,0,1\n'
        times = f'08:0{4+i}:00,08:06:00,{i},0,1' if variant != 'frequency' else ',,0,0,0'
        files['stop_times'] += f'C{i},2,P,{times}\nC{i},3,T,08:10:00,08:10:00,1,0,1\n'
    archive = folder / 'source.zip'
    with zipfile.ZipFile(archive, 'w') as stream:
        for name, body in files.items():
            stream.writestr(name + '.txt', body)
    script = folder / 'scripts/build_bus_catalog.py'
    result = subprocess.run([sys.executable, script, city], capture_output=True, text=True,
                            env={**os.environ, city.upper()+'_GTFS_ZIP': str(archive)})
    if result.returncode:
        if variant == 'dates' and 'no item named' in result.stderr and 'calendar.txt' in result.stderr:
            return {'importError': 'calendar.txt requis'}
        raise RuntimeError(result.stderr)
    return json.loads((folder / f'src/{city}BusCatalog.json').read_text())


with tempfile.TemporaryDirectory() as root:
    folder = Path(root)
    (folder / 'scripts').mkdir()
    shutil.copy('scripts/build_bus_catalog.py', folder / 'scripts')
    print(json.dumps({city: {key: generate(folder, city, key) for key in variants}
                      for city, variants in [('tcl', ['tram']), ('t2c', ['dates', 'rights', 'frequency']),
                                             ('tbm', ['dates', 'rights', 'frequency'])]}))
    # L'échec d'une mise à jour ne doit jamais écraser le dernier artefact.
    output = folder / 'src/tbmBusCatalog.json'
    before = output.read_bytes()
    source = folder / 'source.zip'
    with zipfile.ZipFile(source) as stream:
        original = {name: stream.read(name) for name in stream.namelist()}
    for defect in ('timezone', 'sequence', 'digest'):
        files = original.copy()
        env = {**os.environ, 'TBM_GTFS_ZIP': str(source)}
        if defect == 'timezone':
            files['agency.txt'] = b'agency_timezone\nAmerica/New_York\n'
        if defect == 'sequence':
            files['stop_times.txt'] = files['stop_times.txt'].replace(b'C0,2,P', b'C0,1,P')
        if defect == 'digest':
            env['TBM_GTFS_SHA256'] = '0' * 64
        with zipfile.ZipFile(source, 'w') as stream:
            for name, body in files.items():
                stream.writestr(name, body)
        result = subprocess.run([sys.executable, folder / 'scripts/build_bus_catalog.py', 'tbm'],
                                capture_output=True, env=env)
        assert result.returncode != 0, defect
        assert output.read_bytes() == before, defect
