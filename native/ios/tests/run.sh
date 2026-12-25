#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d "${TMPDIR:-/tmp}/ledger-ios-export.XXXXXX")
trap 'rm -rf "$out"' EXIT
# Exercise the actual provider callbacks using synthetic contexts and a temporary file.
cp tests/WidgetGalleryTest.swift "$out/Gallery.swift"
sed -n '/^private struct Entry: TimelineEntry/,/^private struct Bento: View/ {
    /^private struct Bento: View/d
    s/LedgerSnapshot\.url/WidgetGalleryTest.url/g
    p
}' LedgerWidgets/LedgerBentoWidget.swift >> "$out/Gallery.swift"
swiftc -O -swift-version 6 -strict-concurrency=complete -warnings-as-errors \
    LedgerWidgets/LedgerBentoWidget.swift tests/WidgetTest.swift "$out/Gallery.swift" -o "$out/widget"
"$out/widget" "$out"
# Run the real picker delegate and writer with controllable UIKit callbacks on macOS.
sed -e 's/^import UIKit$/import Foundation/' -e '/^import Capacitor$/d' -e 's/^import WebKit$/import CoreGraphics/' \
    Plugins/LedgerExportDialogs.swift > "$out/LedgerExportDialogs.swift"
# FileManager.temporaryDirectory can ignore TMPDIR on macOS. Isolate startup cleanup.
sed 's/FileManager\.default\.temporaryDirectory/URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)/' \
    Plugins/LedgerExportWriter.swift > "$out/LedgerExportWriter.swift"
grep -qF 'CommandLine.arguments[1]' "$out/LedgerExportWriter.swift"
swiftc -O -swift-version 6 -strict-concurrency=complete -warnings-as-errors \
    "$out/LedgerExportWriter.swift" "$out/LedgerExportDialogs.swift" \
    tests/ExportTestUI.swift tests/ExportDialogsTest.swift -o "$out/check"
"$out/check" "$out"
# Exercise the App Group pending share store directly.
swiftc -O -swift-version 6 -strict-concurrency=complete -warnings-as-errors \
    LedgerShareExtension/SharePayloadStore.swift tests/SharePayloadStoreTest.swift -o "$out/share"
"$out/share" "$out"
