#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive
ANDROID_SDK_DIR="${ANDROID_SDK_ROOT:-/opt/android-sdk}"
GRADLE_DIR="${GRADLE_HOME:-/opt/gradle}"
FLUTTER_DIR="${FLUTTER_HOME:-/opt/flutter}"

echo "==> Installing OpenJDK 17 & CLI prerequisites..."
apt-get update -qq
apt-get install -y -qq --no-install-recommends \
  openjdk-17-jdk-headless \
  curl \
  unzip \
  zip \
  git \
  xz-utils \
  ca-certificates

if [ ! -x "${GRADLE_DIR}/bin/gradle" ]; then
  echo "==> Installing Gradle 8.7..."
  rm -rf /tmp/gradle.zip /opt/gradle-8.7 "${GRADLE_DIR}"
  curl -fsSL "https://services.gradle.org/distributions/gradle-8.7-bin.zip" -o /tmp/gradle.zip
  unzip -q /tmp/gradle.zip -d /opt
  mv /opt/gradle-8.7 "${GRADLE_DIR}"
  rm -f /tmp/gradle.zip
fi

if [ ! -f "${ANDROID_SDK_DIR}/platforms/android-34/android.jar" ] || [ ! -x "${ANDROID_SDK_DIR}/build-tools/34.0.0/apksigner" ]; then
  echo "==> Installing Android SDK 34 & Build-Tools 34.0.0..."
  mkdir -p "${ANDROID_SDK_DIR}/cmdline-tools"
  if [ ! -x "${ANDROID_SDK_DIR}/cmdline-tools/latest/bin/sdkmanager" ]; then
    rm -rf /tmp/cmdline-tools.zip "${ANDROID_SDK_DIR}/cmdline-tools/latest" "${ANDROID_SDK_DIR}/cmdline-tools/cmdline-tools"
    curl -fsSL "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" -o /tmp/cmdline-tools.zip
    unzip -q /tmp/cmdline-tools.zip -d "${ANDROID_SDK_DIR}/cmdline-tools"
    mv "${ANDROID_SDK_DIR}/cmdline-tools/cmdline-tools" "${ANDROID_SDK_DIR}/cmdline-tools/latest"
    rm -f /tmp/cmdline-tools.zip
  fi

  SDKMANAGER="${ANDROID_SDK_DIR}/cmdline-tools/latest/bin/sdkmanager"
  yes | "${SDKMANAGER}" --sdk_root="${ANDROID_SDK_DIR}" --licenses >/dev/null 2>&1 || true
  "${SDKMANAGER}" --sdk_root="${ANDROID_SDK_DIR}" \
    "platform-tools" \
    "platforms;android-34" \
    "build-tools;34.0.0" </dev/null
fi

if [ "${INSTALL_FLUTTER:-0}" = "1" ] && [ ! -x "${FLUTTER_DIR}/bin/flutter" ]; then
  echo "==> Installing Flutter SDK (stable)..."
  rm -rf "${FLUTTER_DIR}"
  git clone --depth 1 --branch stable https://github.com/flutter/flutter.git "${FLUTTER_DIR}"
  git config --global --add safe.directory "${FLUTTER_DIR}"
  export PATH="${FLUTTER_DIR}/bin:${PATH}"
  export FLUTTER_SUPPRESS_ANALYTICS=true
  export CI=true
  "${FLUTTER_DIR}/bin/flutter" --suppress-analytics config --no-analytics --android-sdk "${ANDROID_SDK_DIR}" </dev/null
  "${FLUTTER_DIR}/bin/flutter" --suppress-analytics precache --android --no-ios --no-web --no-linux --no-windows --no-macos </dev/null
fi

echo "==> Toolchain setup complete!"
java -version
"${GRADLE_DIR}/bin/gradle" --version | head -n 5
ls -la "${ANDROID_SDK_DIR}/platforms/android-34/android.jar" "${ANDROID_SDK_DIR}/build-tools/34.0.0/apksigner"
