#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d ./tests/check.XXXXXX)
trap 'rm -rf "$out"' EXIT
java -cp "$GRADLE_LIB/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect \
  -classpath "$(echo "$GRADLE_LIB"/kotlin-stdlib-[0-9]*.jar)" -d "$out" notification/PaymentNotificationParser.kt tests/ParserTest.kt
java -cp "$GRADLE_LIB/*:$out" ParserTestKt
