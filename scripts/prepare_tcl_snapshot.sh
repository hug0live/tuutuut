#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Snapshot fourni le 12/12/2026, empreinte vérifiée sur l'archive de référence.
name=tdg-81943-202612120118.zip
sha=5268ef680fb207cc453c368c43d7f7ebf63ddb66cbebe7bd9ccc1d4eb1f483a3
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
archive="${TCL_GTFS_ZIP:-$temp/$name}"
if [[ ! -f "$archive" ]]; then
  curl --fail --location --retry 2 --connect-timeout 15 --max-time 180 \
    "https://files.mobilitydatabase.org/tdg-81943/tdg-81943-202612120118/$name" \
    --output "$archive"
fi
export TCL_GTFS_ZIP="$archive" TCL_GTFS_SHA256="$sha" GTFS_COMPACT=1 GTFS_SERVICE_DATE=20261212
export TCL_GTFS_SOURCE="GTFS TCL · Google Maps / Mobility Database"
python3 scripts/build_bus_catalog.py tcl
