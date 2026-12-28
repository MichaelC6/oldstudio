#!/bin/sh
# Builds "Old Studio Analytics.app" (Safari Web Extension wrapper) without Xcode,
# using the Command Line Tools' swiftc. Output: safari/build/ and dist/*.zip
set -eu
cd "$(dirname "$0")"
ROOT=$(cd .. && pwd)
VERSION=$(python3 -c "import json;print(json.load(open('web/manifest.json'))['version'])")
APP_NAME="Old Studio Analytics"
APP_ID="com.michaelc6.oldstudio"
EXT_ID="$APP_ID.extension"
MIN_OS=12.0
SDK=$(xcrun --sdk macosx --show-sdk-path)

OUT=build
APP="$OUT/$APP_NAME.app"
APPEX="$APP/Contents/PlugIns/$APP_NAME Extension.appex"
rm -rf "$OUT" && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$APPEX/Contents/MacOS" "$APPEX/Contents/Resources"

universal() { # $1 output, rest: swiftc args
  out=$1; shift
  for arch in arm64 x86_64; do
    swiftc -O -sdk "$SDK" -target "$arch-apple-macos$MIN_OS" "$@" -o "$out.$arch"
  done
  lipo -create "$out.arm64" "$out.x86_64" -output "$out" && rm "$out.arm64" "$out.x86_64"
}

# Extension binary (entry point NSExtensionMain).
universal "$APPEX/Contents/MacOS/$APP_NAME Extension" \
  -module-name OldStudioExtension -parse-as-library -application-extension \
  -Xlinker -e -Xlinker _NSExtensionMain -framework SafariServices src/ExtensionHandler.swift

# Host app binary.
universal "$APP/Contents/MacOS/$APP_NAME" \
  -module-name OldStudioApp -parse-as-library -framework AppKit -framework SafariServices src/HostApp.swift

# Web extension payload.
cp web/manifest.json web/background.js "$APPEX/Contents/Resources/"
cp "$ROOT/extension/inject.js" "$ROOT/extension/THIRD_PARTY_NOTICES.txt" "$APPEX/Contents/Resources/"
cp -R "$ROOT/extension/icons" "$APPEX/Contents/Resources/"

# App icon.
ICONSET=$(mktemp -d)/AppIcon.iconset && mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$ROOT/extension/icons/icon128.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  d=$((s*2)); sips -z $d $d "$ROOT/extension/icons/icon128.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

cat > "$APPEX/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleExecutable</key><string>$APP_NAME Extension</string>
  <key>CFBundleIdentifier</key><string>$EXT_ID</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$APP_NAME Extension</string>
  <key>CFBundlePackageType</key><string>XPC!</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>$MIN_OS</string>
  <key>NSHumanReadableDescription</key><string>Restores the classic YouTube Studio Analytics pages.</string>
  <key>NSExtension</key><dict>
    <key>NSExtensionPointIdentifier</key><string>com.apple.Safari.web-extension</string>
    <key>NSExtensionPrincipalClass</key><string>SafariWebExtensionHandler</string>
  </dict>
</dict></plist>
PLIST

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleExecutable</key><string>$APP_NAME</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundleIdentifier</key><string>$APP_ID</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>LSMinimumSystemVersion</key><string>$MIN_OS</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
PLIST

# Ad-hoc sign (inside-out). Safari treats this as an unsigned extension.
codesign --force --sign - --options runtime --entitlements src/sandbox.entitlements "$APPEX"
codesign --force --sign - --options runtime --entitlements src/sandbox.entitlements "$APP"
codesign --verify --deep --strict "$APP"

# Friend-ready zip: app + instructions.
PKG=$(mktemp -d)/"Old Studio Analytics for Safari"
mkdir -p "$PKG"
ditto "$APP" "$PKG/$APP_NAME.app"
cp INSTALL.txt "$PKG/READ ME FIRST - How to install.txt"
mkdir -p "$ROOT/dist"
ZIP="$ROOT/dist/old-studio-analytics-safari-$VERSION.zip"
rm -f "$ZIP"
(cd "$(dirname "$PKG")" && ditto -c -k --sequesterRsrc --keepParent "$(basename "$PKG")" "$ZIP")
echo "$ZIP"
