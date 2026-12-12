"""Extrait les tracés et occurrences du pilote TBM A depuis l'archive GTFS vérifiée."""
import csv
import hashlib
import io
import json
from pathlib import Path
import sys
import zipfile

archive = Path(sys.argv[1])
revision = hashlib.sha256(archive.read_bytes()).hexdigest()
if revision != '04f6cc70fc4987703695992fea4ca57b0e4f228014af51deb2edcec27b3e4c24':
    raise ValueError('Révision TBM à requalifier')

with zipfile.ZipFile(archive) as source:
    def rows(name):
        with source.open(name + '.txt') as stream:
            yield from csv.DictReader(io.TextIOWrapper(stream, encoding='utf-8-sig'))

    trips = {r['trip_id']: r['shape_id'] for r in rows('trips')
             if r['route_id'] == '59' and r['trip_id'].startswith('t_')}
    points = {shape: [] for shape in sorted(set(trips.values()))}
    for r in rows('shapes'):
        if r['shape_id'] in points:
            points[r['shape_id']].append([int(r['shape_pt_sequence']), float(r['shape_pt_lat']),
                                          float(r['shape_pt_lon']), float(r['shape_dist_traveled'])])
    calls = {trip: [] for trip in trips}
    for r in rows('stop_times'):
        if r['trip_id'] in trips:
            calls[r['trip_id']].append([int(r['stop_sequence']), r['stop_id'], float(r['shape_dist_traveled'])])
    shapes = {}
    for trip, shape in trips.items():
        stops = sorted(calls[trip])
        if not stops or [r[0] for r in stops] != list(range(1, len(stops)+1)):
            raise ValueError(trip)
        if shape not in shapes:
            shapes[shape] = dict(points=[p[1:] for p in sorted(points[shape])], stops=stops)
        if shapes[shape]['stops'] != stops:
            raise ValueError(shape)

Path('src/engine/tbmGps.json').write_text(json.dumps(dict(revision=revision, trips=trips, shapes=shapes),
                                                    separators=(',', ':'), allow_nan=False) + '\n')
