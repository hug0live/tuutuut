import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

data={
'agency.txt': 'agency_id,agency_name,agency_url,agency_timezone\n1,TEST,https://example.org,Europe/Paris\n',
'routes.txt':'route_id,route_short_name,route_long_name,route_type\nR,T1,Trajet test,0\n',
'trips.txt':'route_id,service_id,trip_id,trip_headsign,direction_id\nR,S,C,Terminal,0\n',
'stops.txt':'stop_id,stop_name,stop_lat,stop_lon\nA,Alpha,45.0,4.0\nB,Beta,45.1,4.1\n',
'calendar.txt':'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nS,1,1,1,1,1,1,1,20261201,20261231\n',
'stop_times.txt':'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type,drop_off_type,timepoint\nC,10:10:00,10:10:00,A,1,0,0,1\nC,10:20:00,10:20:00,B,2,0,0,1\n'}

times = data['stop_times.txt']


class ImportTest(unittest.TestCase):
    def generate(self, overrides=None, reject=False, day=None):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            (root/'scripts').mkdir()
            (root/'src').mkdir()
            script = Path('scripts/build_bus_catalog.py')
            shutil.copyfile(script, root/script)
            archive = root/'tiny.zip'
            previous = root/'src/tclBusCatalog.json'
            previous.write_bytes(b'previous')
            with zipfile.ZipFile(archive, 'w') as stream:
                for key, value in {**data, **(overrides or {})}.items():
                    if value is not None:
                        stream.writestr(key, value)
            env = dict(os.environ, TCL_GTFS_ZIP=str(archive))
            env.pop('TCL_GTFS_SHA256', None)
            env.pop('GTFS_SERVICE_DATE', None)
            env.pop('GTFS_COMPACT', None)
            if day:
                env['GTFS_SERVICE_DATE'] = day
            proc = subprocess.run([sys.executable, '-B', script, 'tcl'], cwd=root,
                                  env=env, capture_output=True, text=True)
            if reject:
                self.assertNotEqual(proc.returncode, 0)
                self.assertIn('ValueError', proc.stderr)
                self.assertEqual(previous.read_bytes(), b'previous')
                return
            self.assertEqual(proc.returncode, 0, proc.stderr)
            return json.loads(previous.read_text())

    def test_refresh_retains_last_good_catalog(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            (root/'src').mkdir()
            (root/'scripts').mkdir()
            for script in ('prepare_tcl_snapshot.sh','build_bus_catalog.py'):
                shutil.copy(Path('scripts')/script, root/'scripts')
            archive = root/'tiny.zip'
            with zipfile.ZipFile(archive,'w') as stream:
                for file, body in data.items():
                    stream.writestr(file,body)
            env = dict(os.environ,TCL_GTFS_ZIP=str(archive),GTFS_SERVICE_DATE='20261215')
            env.pop('TCL_GTFS_SHA256',None)
            def refresh():
                subprocess.run(['bash','scripts/prepare_tcl_snapshot.sh'],cwd=root,env=env,
                               check=True,capture_output=True)
            refresh()
            output = root/'src/tclBusCatalog.json'
            good = output.read_bytes()
            self.assertEqual(json.loads(good)['lines'][0]['shortName'],'T1')
            output.unlink()
            env['GTFS_SERVICE_DATE']='20270115'
            refresh()
            self.assertEqual(good, output.read_bytes())
            archive.write_bytes(b'bad zip')
            refresh()
            self.assertEqual(good, output.read_bytes())

    def test_tram(self):
        catalog = self.generate()
        self.assertEqual(catalog['lines'][0]['shortName'], 'T1')
        self.assertEqual(catalog['theoreticalTimetables']['events']['R|0|B'], [[0,'C',2,37200,37200]])

    def test_no_pickup(self):
        catalog = self.generate({'stop_times.txt': times.replace('B,2,0,0', 'B,2,1,0')})
        self.assertEqual(catalog['theoreticalTimetables']['events']['R|0|B'], [[0,'C',2,None,37200]])

    def test_next_day(self):
        catalog = self.generate({'stop_times.txt': times.replace('10:20','25:20')})
        self.assertEqual(catalog['theoreticalTimetables']['events']['R|0|B'][0][3], 91200)

    def test_active_tram(self):
        self.generate(day='20261212')

    def test_expired_catalog(self):
        self.generate(reject=True, day='20270101')

    def test_no_t1(self):
        self.generate({'routes.txt': data['routes.txt'].replace('T1','T2')}, True, day='20261212')

    def test_bus_named_t1(self):
        self.generate({'routes.txt': data['routes.txt'].replace('test,0','test,3')}, True, day='20261212')

    def test_removed_tram(self):
        self.generate({'calendar_dates.txt': 'service_id,date,exception_type\nS,20261212,2\n'},
                      True, day='20261212')

    def test_bad_sequence(self):
        self.generate({'stop_times.txt': times.replace('B,2', 'B,1')}, True)

    def test_backwards(self):
        self.generate({'stop_times.txt': times.replace('10:20', '10:05')}, True)

    def test_dwell(self):
        self.generate({'stop_times.txt': times.replace('10:20:00,10:20','10:20:00,10:15')}, True)

    def test_restricted_backwards(self):
        self.generate({'stop_times.txt': times.replace('10:20','10:05').replace('B,2,0,0','B,2,1,1')}, True)

    def test_no_timezone(self):
        self.generate({'agency.txt': None}, True)

    def test_coordinates(self):
        self.generate({'stops.txt': data['stops.txt'].replace('45.1,4.1','121,230')}, True)

    def test_bad_time(self):
        self.generate({'stop_times.txt': times.replace('10:20','10:61')}, True)

    def test_invalid_calendar(self):
        self.generate({'calendar.txt': data['calendar.txt'].replace('S,1','S,9')}, True)


if __name__ == '__main__':
    unittest.main()
