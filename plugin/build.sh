#!/usr/bin/env bash
# Builds plugin/dist/JuniperHelper.jar and runs its tests. Needs JDK 21.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf build && mkdir -p build/stubs build/classes build/test dist
javac -q --release 21 -d build/stubs $(find stubs -name '*.java') 2>/dev/null || javac --release 21 -d build/stubs $(find stubs -name '*.java')
javac --release 21 -Xlint:all -cp build/stubs -d build/classes $(find src -name '*.java')
cp resources/plugin.yml build/classes/
javac --release 21 -cp build/classes -d build/test test/CoreTest.java test/BridgeTest.java
java -cp build/classes:build/test CoreTest
java -cp build/classes:build/test BridgeTest
(cd build/classes && jar --create --file ../../dist/JuniperHelper.jar --date=2026-11-28T00:00:00Z plugin.yml juniper)
echo "built dist/JuniperHelper.jar ($(stat -c %s dist/JuniperHelper.jar) bytes)"
