#!/bin/bash
# Starts the app in an iPhone simulator and watches its page: the page's console and a
# status line every 5 seconds, then a screenshot. Fails if the page is not cross-origin
# isolated or has no file storage: these depend on the app (its server's headers).
#   ios/simulator-check.sh <WebBlender.app built for the simulator> [output folder]
set -euo pipefail

app="$1"
out="${2:-build/simulator}"
bundle_id=io.github.reiayanami0.webblender
mkdir -p "$out"

# The newest iPhone simulator: WebGPU needs iOS 26.
udid=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
best = None
for runtime, devices in json.load(sys.stdin)["devices"].items():
    match = re.search(r"iOS-(\d+)-(\d+)", runtime)
    phones = [d for d in devices if d["name"].startswith("iPhone")]
    if match and phones:
        version = (int(match.group(1)), int(match.group(2)))
        if best is None or version > best[0]:
            best = (version, phones[0])
if best is None:
    sys.exit("no iPhone simulator")
print("Simulator: %s, iOS %d.%d" % (best[1]["name"], *best[0]), file=sys.stderr)
print(best[1]["udid"])
')

xcrun simctl boot "$udid" 2>/dev/null || true
xcrun simctl bootstatus "$udid" -b >/dev/null
xcrun simctl install "$udid" "$app"

log="$out/console.log"
xcrun simctl launch --console --terminate-running-process "$udid" "$bundle_id" -WebBlenderSelfTest >"$log" 2>&1 &
app_pid=$!

# Up to 4 minutes for Blender to draw its interface.
for _ in $(seq 1 48); do
  sleep 5
  if grep -q 'drawn=true' "$log"; then break; fi
done
sleep 5
xcrun simctl io "$udid" screenshot "$out/screenshot.png" >/dev/null
xcrun simctl terminate "$udid" "$bundle_id" 2>/dev/null || true
kill "$app_pid" 2>/dev/null || true

echo "--- page console (last 150 lines) ---"
tail -n 150 "$log"
last=$(grep 'status: ' "$log" | tail -n 1 || true)
echo "--- last status ---"
echo "${last:-none}"

failed=0
for want in isolated=true secure=true opfs=true; do
  if [[ "$last" != *"$want"* ]]; then
    echo "::error::the page in the app does not have $want"
    failed=1
  fi
done
[[ "$last" == *"gpu=true"* ]] || echo "::warning::no WebGPU in this simulator: Blender needs iOS 26 on a real device"
[[ "$last" == *"drawn=true"* ]] || echo "::warning::Blender did not draw its interface in the simulator"
exit "$failed"
