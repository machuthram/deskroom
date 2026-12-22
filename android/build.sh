#!/usr/bin/env bash
# Builds the Deskroom Android app with Android's plain build tools, no Gradle: aapt2 → javac → d8 (or dx) → zipalign → apksigner.
# Needs a JDK, Python 3, the build tools on PATH and ANDROID_JAR (a platform's android.jar). Output: android/out/Deskroom.apk
#   VERSION                      the app's version, like 1.2.3; the newest one in CHANGELOG.md when unset
#   KEYSTORE, KEYSTORE_PASSWORD  the signing key. Without them a throwaway key signs it, which is fine for trying the app,
#                                but a phone with the released app refuses it: Android only updates apps signed with the same key.
set -euo pipefail
cd "$(dirname "$0")"
: "${ANDROID_JAR:?set ANDROID_JAR to a platform android.jar, such as \$ANDROID_HOME/platforms/android-34/android.jar}"
VERSION=${VERSION:-$(sed -nE 's/^## ([0-9]+\.[0-9]+\.[0-9]+).*/\1/p' ../CHANGELOG.md | head -1)}
[[ $VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "VERSION must look like 1.2.3, not '$VERSION'" >&2; exit 1; }
IFS=. read -r major minor patch <<< "$VERSION"
CODE=$((major * 10000 + minor * 100 + patch)) # 0.3.1 → 301: phones install an update only when this number grows

rm -rf out && mkdir -p out/classes out/gen
cp -r res out/res && mkdir -p out/res/drawable-nodpi && cp ../public/icon-512.png out/res/drawable-nodpi/icon.png
aapt2 compile --dir out/res -o out/res.zip
aapt2 link -o out/unsigned.apk -I "$ANDROID_JAR" --manifest AndroidManifest.xml -R out/res.zip --java out/gen \
  --version-code "$CODE" --version-name "$VERSION"
javac -Xlint:-options --release 8 -classpath "$ANDROID_JAR" -d out/classes $(find src out/gen -name '*.java')
java -cp out/classes io.github.machuthram.deskroom.Address # the address rules check themselves
if command -v d8 >/dev/null; then d8 --release --min-api 26 --lib "$ANDROID_JAR" --output out $(find out/classes -name '*.class')
else dx --dex --min-sdk-version=26 --output=out/classes.dex out/classes; fi
python3 -c 'import sys, zipfile
with zipfile.ZipFile(sys.argv[1], "a") as z: z.write(sys.argv[2], "classes.dex")' out/unsigned.apk out/classes.dex
zipalign -f 4 out/unsigned.apk out/aligned.apk

if [ -z "${KEYSTORE:-}" ]; then
  echo "No KEYSTORE set: signing with a throwaway key, for trying the app only"
  KEYSTORE=out/throwaway.jks KEYSTORE_PASSWORD=$(head -c 18 /dev/urandom | base64)
  export KEYSTORE_PASSWORD
  keytool -genkeypair -keystore "$KEYSTORE" -alias deskroom -keyalg RSA -keysize 3072 -validity 10000 -dname CN=Deskroom \
    -storepass:env KEYSTORE_PASSWORD -keypass:env KEYSTORE_PASSWORD >/dev/null
fi
apksigner sign --ks "$KEYSTORE" --ks-pass env:KEYSTORE_PASSWORD --key-pass env:KEYSTORE_PASSWORD --out out/Deskroom.apk out/aligned.apk
apksigner verify out/Deskroom.apk
echo "OK: android/out/Deskroom.apk, version $VERSION ($CODE)"
