from __future__ import annotations

import csv
import hashlib
import json
import os
import sys
import tempfile
from datetime import datetime
import zipfile
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path

NETWORKS = {
    "tcl": ("TCL_GTFS_ZIP", "/tmp/lyon_tcl_gtfs.zip", {"0", "3", "11"}, "GTFS TCL officiel"),
    "t2c": ("T2C_GTFS_ZIP", "/tmp/t2c_gtfs.zip", {"0", "3"}, "GTFS T2C officiel"),
    "tbm": ("TBM_GTFS_ZIP", "/tmp/tbm_gtfs.zip", {"0", "3", "4"}, "GTFS TBM officiel"),
}


@dataclass(frozen=True)
class TripRecord:
    route_id: str
    direction_id: str
    headsign: str
    service_id: str


def parse_gtfs_time_to_seconds(value: str) -> int:
    hours, minutes, seconds = (int(part) for part in value.split(":", 2))
    if hours < 0 or not 0 <= minutes < 60 or not 0 <= seconds < 60:
        raise ValueError(f"Heure GTFS incorrecte {value}")
    return hours * 3600 + minutes * 60 + seconds


def iter_csv_rows(archive: zipfile.ZipFile, filename: str):
    with archive.open(filename) as handle:
        yield from csv.DictReader((line.decode("utf-8-sig") for line in handle))


def main() -> int:
    if len(sys.argv) != 2 or sys.argv[1] not in NETWORKS:
        print(f"Usage: {Path(sys.argv[0]).name} {'|'.join(NETWORKS)}", file=sys.stderr)
        return 2

    network = sys.argv[1]
    env_name, default_path, route_types, source_label = NETWORKS[network]
    gtfs_path = Path(os.environ.get(env_name, default_path))
    output_path = Path(__file__).resolve().parents[1] / "src" / f"{network}BusCatalog.json"

    if not gtfs_path.exists():
        print(f"GTFS file not found: {gtfs_path}", file=sys.stderr)
        return 1

    with gtfs_path.open("rb") as source, zipfile.ZipFile(source) as archive:
        source.seek(0)
        digest = hashlib.sha256()
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
        archive_sha256 = digest.hexdigest()
        expected = os.environ.get(f"{network.upper()}_GTFS_SHA256")
        if expected is not None and archive_sha256 != expected.lower():
            raise ValueError("Empreinte GTFS incorrecte")
        zones = {r["agency_timezone"] for r in iter_csv_rows(archive, "agency.txt")} if "agency.txt" in archive.namelist() else set()
        if zones and zones != {"Europe/Paris"}:
            raise ValueError(f"Fuseau non pris en charge {zones}")
        routes: dict[str, dict[str, str]] = {}

        for row in iter_csv_rows(archive, "routes.txt"):
            if row["route_type"] in route_types:
                if row["route_id"] in routes or "|" in row["route_id"]:
                    raise ValueError("Identifiant de ligne ambigu")
                routes[row["route_id"]] = row

        trips: dict[str, TripRecord] = {}

        for row in iter_csv_rows(archive, "trips.txt"):
            route_id = row["route_id"]

            if route_id not in routes:
                continue

            if row["trip_id"] in trips:
                raise ValueError("Identifiant de course dupliqué")
            if row.get("direction_id") not in {"0", "1"} or not row.get("trip_headsign", "").strip():
                continue
            trips[row["trip_id"]] = TripRecord(
                route_id=route_id,
                direction_id=row["direction_id"],
                headsign=row["trip_headsign"].strip(),
                service_id=row["service_id"],
            )

        trip_stop_sequences: dict[str, list[tuple[int, str]]] = defaultdict(list)
        theoretical_schedule_by_key: dict[tuple[str, str, str, str], list[int]] = defaultdict(list)

        event_rows = defaultdict(list)
        frequency_trips = {r["trip_id"] for r in iter_csv_rows(archive, "frequencies.txt")} if "frequencies.txt" in archive.namelist() else set()
        for row in iter_csv_rows(archive, "stop_times.txt"):
            trip_id = row["trip_id"]

            if trip_id not in trips:
                continue

            trip = trips[trip_id]
            trip_stop_sequences[trip_id].append((int(row["stop_sequence"]), row["stop_id"]))

            # A template trip is not a departure at its template time.
            if trip_id in frequency_trips or row.get("timepoint") == "0":
                continue
            departure = row.get("departure_time") if row.get("pickup_type") in (None, "", "0") else None
            arrival = row.get("arrival_time") if row.get("drop_off_type") in (None, "", "0") else None
            key = (trip.route_id, trip.direction_id, row["stop_id"], trip.service_id)
            event_rows[key].append((trip_id, int(row["stop_sequence"]),
                                    parse_gtfs_time_to_seconds(departure) if departure else None,
                                    parse_gtfs_time_to_seconds(arrival) if arrival else None))
            if departure:
                theoretical_schedule_by_key[key].append(parse_gtfs_time_to_seconds(departure))

        pattern_counter: Counter[tuple[str, str, str, tuple[str, ...]]] = Counter()
        used_stop_ids: set[str] = set()

        for trip_id, stop_entries in trip_stop_sequences.items():
            stop_entries.sort(key=lambda item: item[0])
            stop_ids = tuple(stop_id for _, stop_id in stop_entries)

            sequences = [seq for seq, _ in stop_entries]
            if len(stop_ids) < 2 or len(set(sequences)) != len(sequences) or sequences[0] < 0:
                raise ValueError(f"Séquence d'arrêts invalide {trip_id}")

            trip = trips[trip_id]
            key = (trip.route_id, trip.direction_id, trip.headsign, stop_ids)
            pattern_counter[key] += 1
            used_stop_ids.update(stop_ids)

        stops: dict[str, dict[str, object]] = {}

        parents = set()
        for row in iter_csv_rows(archive, "stops.txt"):
            if row.get("location_type") == "1":
                parents.add(row["stop_id"])
            stop_id = row["stop_id"]

            if stop_id not in used_stop_ids:
                continue

            if stop_id in stops or "|" in stop_id or stop_id.startswith("parent:"):
                raise ValueError("Identifiant de quai ambigu")
            stops[stop_id] = {
                "id": stop_id,
                "name": row["stop_name"].strip(),
                **({"parentStation": row["parent_station"]} if row.get("parent_station") else {}),
                "lat": float(row["stop_lat"]) if row.get("stop_lat") else None,
                "lon": float(row["stop_lon"]) if row.get("stop_lon") else None,
            }

        if not stops or used_stop_ids.difference(stops):
            raise ValueError("Arrêts manquants")
        if any(s["parentStation"] not in parents for s in stops.values() if "parentStation" in s):
            raise ValueError("Station parente inconnue")
        lines: list[dict[str, object]] = []
        patterns_by_route: dict[str, list[dict[str, object]]] = defaultdict(list)
        used_service_ids = {service_id for _, _, _, service_id in event_rows.keys()}

        for (route_id, direction_id, headsign, stop_ids), trip_count in pattern_counter.items():
            pattern_signature = f"{headsign}|{';'.join(stop_ids)}"
            patterns_by_route[route_id].append(
                {
                    "id": f"{route_id}:{direction_id}:{hashlib.sha1(pattern_signature.encode('utf-8')).hexdigest()[:10]}",
                    "directionId": direction_id,
                    "directionName": headsign,
                    "headsign": headsign,
                    "tripCount": trip_count,
                    "stopIds": list(stop_ids),
                }
            )

        for route_id, route_row in sorted(
            routes.items(),
            key=lambda item: (item[1].get("route_sort_order", ""), item[1]["route_short_name"])
            if network == "t2c"
            else item[1]["route_short_name"],
        ):
            route_patterns = patterns_by_route.get(route_id, [])

            if not route_patterns:
                continue

            directions = []
            seen_direction_ids: set[str] = set()

            for direction_id in sorted({pattern["directionId"] for pattern in route_patterns}):
                if direction_id in seen_direction_ids:
                    continue

                names = {p["headsign"] for p in route_patterns if p["directionId"] == direction_id}
                # Une direction GTFS peut contenir plusieurs destinations.
                direction_name = next(iter(names)) if len(names) == 1 else f"Sens {direction_id} · plusieurs destinations"

                directions.append(
                    {
                        "id": direction_id,
                        "name": direction_name,
                    }
                )
                seen_direction_ids.add(direction_id)

            route_patterns.sort(
                key=lambda pattern: (
                    pattern["directionId"],
                    -int(pattern["tripCount"]),
                    -len(pattern["stopIds"]),
                    str(pattern["headsign"]),
                )
            )

            lines.append(
                {
                    "id": route_id,
                    "shortName": route_row["route_short_name"].strip(),
                    "longName": route_row["route_long_name"].strip(),
                    "color": f"#{route_row['route_color']}" if route_row.get("route_color") else None,
                    "textColor": f"#{route_row['route_text_color']}" if route_row.get("route_text_color") else None,
                    "directions": directions,
                    "patterns": route_patterns,
                }
            )

        services: list[dict[str, object]] = []
        service_index_by_id: dict[str, int] = {}

        for row in (iter_csv_rows(archive, "calendar.txt") if "calendar.txt" in archive.namelist() else []):
            service_id = row["service_id"]

            if service_id not in used_service_ids:
                continue

            if service_id in service_index_by_id or row["start_date"] > row["end_date"]:
                raise ValueError("Calendrier de service invalide")
            for key in ("start_date", "end_date"):
                datetime.strptime(row[key], "%Y%m%d")
            service_index_by_id[service_id] = len(services)
            services.append(
                {
                    "id": service_id,
                    "days": "".join(
                        [
                            row["monday"],
                            row["tuesday"],
                            row["wednesday"],
                            row["thursday"],
                            row["friday"],
                            row["saturday"],
                            row["sunday"],
                        ]
                    ),
                    "startDate": row["start_date"],
                    "endDate": row["end_date"],
                }
            )

        exceptions: dict[str, dict[str, list[int]]] = defaultdict(lambda: {"add": [], "remove": []})

        for row in (iter_csv_rows(archive, "calendar_dates.txt") if "calendar_dates.txt" in archive.namelist() else []):
            service_id = row["service_id"]

            if service_id not in used_service_ids:
                continue
            if service_id not in service_index_by_id:
                service_index_by_id[service_id] = len(services)
                services.append(dict(id=service_id, days="0000000", startDate=row["date"], endDate=row["date"]))

            datetime.strptime(row["date"], "%Y%m%d")
            service_index = service_index_by_id[service_id]
            if row["exception_type"] not in {"1", "2"} or any(
                service_index in bucket for bucket in exceptions[row["date"]].values()
            ):
                raise ValueError("Exception de calendrier invalide")
            exception_bucket = "add" if row["exception_type"] == "1" else "remove"
            exceptions[row["date"]][exception_bucket].append(service_index)

        events = defaultdict(list)
        for (route, direction, stop, service), rows in event_rows.items():
            index = service_index_by_id[service]
            events[f"{route}|{direction}|{stop}"].extend([index, *r] for r in rows)

        stop_schedules: dict[str, list[list[object]]] = defaultdict(list)

        for (route_id, direction_id, stop_id, service_id), departures in theoretical_schedule_by_key.items():
            service_index = service_index_by_id.get(service_id)

            if service_index is None:
                continue

            schedule_key = f"{route_id}|{direction_id}|{stop_id}"
            stop_schedules[schedule_key].append(
                [service_index, sorted(set(departures))]
            )

    catalog = {
        "source": {
            "type": "official_gtfs_snapshot",
            "label": source_label,
            "generatedFrom": gtfs_path.name,
            "archiveSha256": archive_sha256,
            "timezone": next(iter(zones), None),
        },
        "stops": sorted(stops.values(), key=lambda stop: (str(stop["name"]).lower(), str(stop["id"]))),
        "lines": lines,
        "theoreticalTimetables": {
            "services": services,
            "exceptions": exceptions,
            "stopSchedules": stop_schedules,
            "events": events,
        },
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    # Ne jamais laisser un instantané partiel si une validation ou écriture échoue.
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output_path.parent,
                                     delete=False) as target:
        pending = Path(target.name)
        try:
            json.dump(catalog, target, ensure_ascii=False, indent=2, allow_nan=False)
            target.flush()
            os.fsync(target.fileno())
            target.close()
            pending.chmod(0o644)
            pending.replace(output_path)
        finally:
            pending.unlink(missing_ok=True)

    print(f"Wrote {output_path}")
    print(f"Stops: {len(catalog['stops'])}")
    print(f"Lines: {len(catalog['lines'])}")
    print(f"Patterns: {sum(len(line['patterns']) for line in catalog['lines'])}")
    print(f"Theoretical timetable keys: {len(stop_schedules)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
