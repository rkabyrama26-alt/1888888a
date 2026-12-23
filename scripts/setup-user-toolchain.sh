#!/usr/bin/env bash
set -euo pipefail

RAW_TOOLCHAIN_ROOT="${ANDROID_TOOLCHAIN_ROOT:-${HOME}/.android-toolchain}"
case "${RAW_TOOLCHAIN_ROOT}" in
  /*) TOOLCHAIN_ROOT="${RAW_TOOLCHAIN_ROOT}" ;;
  *) TOOLCHAIN_ROOT="${HOME}/.android-toolchain" ;;
esac
case "${TOOLCHAIN_ROOT}" in
  "${PWD}"|"${PWD}/"*) TOOLCHAIN_ROOT="${HOME}/.android-toolchain" ;;
esac
JDK_DIR="${TOOLCHAIN_ROOT}/jdk-17"
GRADLE_DIR="${TOOLCHAIN_ROOT}/gradle"
ANDROID_SDK_DIR="${TOOLCHAIN_ROOT}/android-sdk"
FLUTTER_DIR="${TOOLCHAIN_ROOT}/flutter"
DL_DIR="${TOOLCHAIN_ROOT}/.dl-cache"

mkdir -p "${TOOLCHAIN_ROOT}" "${TOOLCHAIN_ROOT}/gradle-cache" "${TOOLCHAIN_ROOT}/android-home" "${DL_DIR}"

extract_zip() {
  local zip_file="$1"
  local dest_dir="$2"
  mkdir -p "${dest_dir}"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q -o "${zip_file}" -d "${dest_dir}"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -m zipfile -e "${zip_file}" "${dest_dir}"
  elif [ -x "${JDK_DIR}/bin/jar" ]; then
    (cd "${dest_dir}" && "${JDK_DIR}/bin/jar" xf "${zip_file}")
  else
    echo "ERROR: No zip extractor available (unzip, python3, or jar)." >&2
    return 1
  fi
}

NEED_JDK=0
NEED_GRADLE=0
NEED_CMDLINE=0
NEED_SDK_PACKAGES=0

if [ "${SKIP_JDK_SDK:-0}" != "1" ]; then
  if [ ! -x "${JDK_DIR}/bin/javac" ] || [ ! -x "${JDK_DIR}/bin/keytool" ] || [ ! -x "${JDK_DIR}/bin/jar" ]; then
    NEED_JDK=1
  fi

  if [ ! -f "${ANDROID_SDK_DIR}/platforms/android-34/android.jar" ] || [ ! -x "${ANDROID_SDK_DIR}/build-tools/34.0.0/apksigner" ] || [ ! -x "${ANDROID_SDK_DIR}/build-tools/34.0.0/aapt2" ]; then
    NEED_SDK_PACKAGES=1
    if [ ! -x "${ANDROID_SDK_DIR}/cmdline-tools/latest/bin/sdkmanager" ]; then
      NEED_CMDLINE=1
    fi
  fi
fi

if [ "${SKIP_GRADLE:-0}" != "1" ] && [ ! -x "${GRADLE_DIR}/bin/gradle" ]; then
  NEED_GRADLE=1
fi

TMP_JDK="${DL_DIR}/temurin-jdk17.tar.gz"
TMP_GRADLE="${DL_DIR}/gradle-8.7-bin.zip"
TMP_CMD="${DL_DIR}/android-cmdline-tools.zip"

PIDS=()
if [ "${NEED_JDK}" = "1" ]; then
  echo "==> Downloading Eclipse Temurin OpenJDK 17..."
  rm -rf "${JDK_DIR}" "${TOOLCHAIN_ROOT}/jdk-tmp" "${TMP_JDK}"
  curl --connect-timeout 20 --max-time 600 --retry 4 --retry-delay 2 -fsSL -L "https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse" -o "${TMP_JDK}" &
  PIDS+=($!)
fi

if [ "${NEED_CMDLINE}" = "1" ]; then
  echo "==> Downloading Android SDK Command-Line Tools..."
  mkdir -p "${ANDROID_SDK_DIR}/cmdline-tools"
  rm -rf "${TMP_CMD}" "${ANDROID_SDK_DIR}/cmdline-tools/latest" "${ANDROID_SDK_DIR}/cmdline-tools/cmdline-tools"
  curl --connect-timeout 20 --max-time 600 --retry 4 --retry-delay 2 -fsSL -L "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" -o "${TMP_CMD}" &
  PIDS+=($!)
fi

if [ "${NEED_GRADLE}" = "1" ]; then
  echo "==> Downloading Gradle 8.7..."
  rm -rf "${GRADLE_DIR}" "${TOOLCHAIN_ROOT}/gradle-tmp" "${TMP_GRADLE}"
  curl --connect-timeout 20 --max-time 600 --retry 4 --retry-delay 2 -fsSL -L "https://services.gradle.org/distributions/gradle-8.7-bin.zip" -o "${TMP_GRADLE}" &
  PIDS+=($!)
fi

for pid in "${PIDS[@]+"${PIDS[@]}"}"; do
  wait "${pid}"
done

if [ "${NEED_JDK}" = "1" ]; then
  echo "==> Installing Eclipse Temurin OpenJDK 17 into ${JDK_DIR}..."
  mkdir -p "${TOOLCHAIN_ROOT}/jdk-tmp"
  tar -xzf "${TMP_JDK}" -C "${TOOLCHAIN_ROOT}/jdk-tmp"
  EXTRACTED_JDK="$(find "${TOOLCHAIN_ROOT}/jdk-tmp" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  mv "${EXTRACTED_JDK}" "${JDK_DIR}"
  rm -rf "${TOOLCHAIN_ROOT}/jdk-tmp" "${TMP_JDK}"
fi

if [ -x "${JDK_DIR}/bin/javac" ]; then
  export JAVA_HOME="${JDK_DIR}"
  export PATH="${JDK_DIR}/bin:${PATH}"
fi

if [ "${NEED_CMDLINE}" = "1" ]; then
  echo "==> Extracting Android SDK Command-Line Tools..."
  extract_zip "${TMP_CMD}" "${ANDROID_SDK_DIR}/cmdline-tools"
  mv "${ANDROID_SDK_DIR}/cmdline-tools/cmdline-tools" "${ANDROID_SDK_DIR}/cmdline-tools/latest"
  chmod +x "${ANDROID_SDK_DIR}/cmdline-tools/latest/bin/"*
  rm -f "${TMP_CMD}"
fi

if [ "${NEED_SDK_PACKAGES}" = "1" ]; then
  echo "==> Installing Android SDK 34 & Build-Tools 34.0.0 into ${ANDROID_SDK_DIR}..."
  SDKMANAGER="${ANDROID_SDK_DIR}/cmdline-tools/latest/bin/sdkmanager"
  yes | "${SDKMANAGER}" --sdk_root="${ANDROID_SDK_DIR}" --licenses >/dev/null 2>&1 || true
  "${SDKMANAGER}" --sdk_root="${ANDROID_SDK_DIR}" \
    "platforms;android-34" \
    "build-tools;34.0.0" </dev/null
  mkdir -p "${ANDROID_SDK_DIR}/platform-tools"
  chmod +x "${ANDROID_SDK_DIR}/build-tools/34.0.0/"* 2>/dev/null || true
fi

if [ "${NEED_GRADLE}" = "1" ]; then
  echo "==> Installing Gradle 8.7 into ${GRADLE_DIR}..."
  extract_zip "${TMP_GRADLE}" "${TOOLCHAIN_ROOT}/gradle-tmp"
  mv "${TOOLCHAIN_ROOT}/gradle-tmp/gradle-8.7" "${GRADLE_DIR}"
  chmod +x "${GRADLE_DIR}/bin/gradle"
  rm -rf "${TOOLCHAIN_ROOT}/gradle-tmp" "${TMP_GRADLE}"
fi

if [ "${INSTALL_FLUTTER:-0}" = "1" ] && [ ! -x "${FLUTTER_DIR}/bin/flutter" ]; then
  echo "==> Installing Flutter SDK (stable) into ${FLUTTER_DIR}..."
  rm -rf "${FLUTTER_DIR}"
  git clone --depth 1 --branch stable https://github.com/flutter/flutter.git "${FLUTTER_DIR}"
  git config --global --add safe.directory "${FLUTTER_DIR}"
  export FLUTTER_SUPPRESS_ANALYTICS=true
  export CI=true
  "${FLUTTER_DIR}/bin/flutter" --suppress-analytics config --no-analytics --android-sdk "${ANDROID_SDK_DIR}" </dev/null
  "${FLUTTER_DIR}/bin/flutter" --suppress-analytics precache --android --no-ios --no-web --no-linux --no-windows --no-macos </dev/null
fi

rm -rf "${DL_DIR}"
echo "==> User-space Android toolchain setup complete!"
if [ -x "${JDK_DIR}/bin/javac" ]; then
  "${JDK_DIR}/bin/javac" -version
fi
if [ -x "${GRADLE_DIR}/bin/gradle" ]; then
  "${GRADLE_DIR}/bin/gradle" --version | head -n 5
fi
if [ -f "${ANDROID_SDK_DIR}/platforms/android-34/android.jar" ]; then
  ls -la "${ANDROID_SDK_DIR}/platforms/android-34/android.jar" "${ANDROID_SDK_DIR}/build-tools/34.0.0/apksigner" "${ANDROID_SDK_DIR}/build-tools/34.0.0/aapt2"
fi
