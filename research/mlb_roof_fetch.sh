#!/bin/bash
# Hourly forecasts as they were issued (Open-Meteo's archive of its own forecasts) at the six parks whose roof moves, 2024-26 -> .cache/mlb_roof/<venue id>-<year>.json
cd "$(dirname "$0")/.cache/mlb_roof" || exit 1
while read -r id lat lon; do for y in 2024 2025 2026; do [ -s "$id-$y.json" ] || curl -sf "https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=$lat&longitude=$lon&start_date=$y-03-20&end_date=$y-10-02&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m,cloud_cover&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=GMT" -o "$id-$y.json" & done; wait; done <<'P'
32 43.02838 -87.97099
2392 29.756967 -95.355509
680 47.591333 -122.33251
4169 25.77796236 -80.21951795
5325 32.747299 -97.081818
14 43.64155 -79.38915
15 33.445302 -112.066687
P
