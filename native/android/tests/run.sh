#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d ./tests/check.XXXXXX)
trap 'rm -rf "$out"' EXIT
java -cp "$GRADLE_LIB/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect \
  -classpath "$(echo "$GRADLE_LIB"/kotlin-stdlib-[0-9]*.jar)" -d "$out" \
  notification/PaymentNotificationParser.kt tests/ParserTest.kt \
  bridge/WebViewRendering.kt tests/WebViewRenderingTest.kt \
  bridge/ExportBuffer.kt tests/ExportBufferTest.kt
java -cp "$GRADLE_LIB/*:$out" ParserTestKt
java -cp "$GRADLE_LIB/*:$out" WebViewRenderingTestKt
java -Xmx32m -cp "$GRADLE_LIB/*:$out" ExportBufferTestKt

if [ -n "${ANDROID_JAR:-}" ] && [ -n "${JSON_JAR:-}" ]; then
  cp="$JSON_JAR:$ANDROID_JAR:$out"
  java -cp "$GRADLE_LIB/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect \
    -classpath "$cp:$(echo "$GRADLE_LIB"/kotlin-stdlib-[0-9]*.jar)" -d "$out" \
    notification/PaymentNotificationService.kt tests/PendingPaymentsTest.kt \
    widget/LedgerWidgetSnapshot.kt tests/WidgetTest.kt
  java -cp "$cp:$GRADLE_LIB/*" PendingPaymentsTestKt
  java -cp "$cp:$GRADLE_LIB/*" WidgetTestKt
fi
