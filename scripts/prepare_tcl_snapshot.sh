#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
export GTFS_COMPACT=1
GTFS_SERVICE_DATE=${GTFS_SERVICE_DATE:-$(TZ=Europe/Paris date +%Y%m%d)}
export GTFS_SERVICE_DATE
cache=node_modules/.cache/tuutuut-gtfs
mkdir -p "$cache"

refresh() {
  local city=$1 resource=$2 var=${1^^}_GTFS_ZIP
  local output="src/${city}BusCatalog.json" backup="$cache/$city.json"
  local archive=${!var:-$temp/$city.zip}
  if { [[ -n ${!var:-} ]] || curl --fail --silent --show-error --location --retry 2 \
       --connect-timeout 15 --max-time 180 "https://transport.data.gouv.fr/resources/$resource/download" -o "$archive"; } &&
     env "$var=$archive" python3 scripts/build_bus_catalog.py "$city"; then
    cp "$output" "$backup.tmp"
    mv "$backup.tmp" "$backup"
    sha256sum "$backup" > "$backup.sha256"
    return
  fi
  echo "GTFS $city : échec de mise à jour, conservation du dernier catalogue valide" >&2
  if [[ -s $backup ]] && sha256sum --check "$backup.sha256"; then
    cp "$backup" "$output"
  elif [[ ! -s $output ]]; then
    return 1
  fi
}

refresh tcl 81943
if [[ ${1:-} == --all ]]; then
  refresh t2c 84309
  refresh tbm 83024
fi
