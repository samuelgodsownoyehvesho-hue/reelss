# Reel — Native Android Movie & TV App + Cinema Web Platform

Reel pairs a Next.js 15 cinema backend & web app with a **100% genuine native Android application** (Kotlin, Jetpack Compose, Material 3, Android 7.0+ / API 24–35) stored inside the [`app bundle/`](./app%20bundle/) folder.

---

## 📱 Direct Android Downloads

[![Download Reel APK](https://img.shields.io/badge/Download_APK-Google_Drive-34A853?style=for-the-badge&logo=googledrive&logoColor=white)](https://drive.google.com/file/d/1ViMAaSi8NC-wBiZpe645EV6wnLiQPcpK/view?usp=sharing)
[![GitHub Releases](https://img.shields.io/badge/GitHub_Releases-Latest_APK-E50914?style=for-the-badge&logo=android&logoColor=white)](https://github.com/samuelgodsownoyehvesho-hue/reelss/releases/latest)

| Package Type | Download Link | Notes |
| :--- | :--- | :--- |
| **Direct APK (Google Drive)** | [⬇️ **Download Reel APK (`app-debug.apk`)**](https://drive.google.com/file/d/1ViMAaSi8NC-wBiZpe645EV6wnLiQPcpK/view?usp=sharing) | Ready-to-install APK on any Android 7.0+ device |
| **GitHub Releases (`.apk`)** | [📦 Latest GitHub Release APK](https://github.com/samuelgodsownoyehvesho-hue/reelss/releases/latest/download/app-release.apk) | Direct install from GitHub Releases |
| **All Releases & History** | [🏷️ View All Releases](https://github.com/samuelgodsownoyehvesho-hue/reelss/releases) | Release notes, changelog & assets |
| **App Bundle (`.aab`)** | [⚙️ GitHub Actions Latest AAB Artifact](https://github.com/samuelgodsownoyehvesho-hue/reelss/actions/workflows/build-bundle.yml) | For Google Play Store distribution |
| **Source Project** | [`app bundle/`](./app%20bundle/) | Complete native Android Studio project |

---

## Native Android Features (Android 7.0+ / API 24–35)

- **True Native Kotlin + Jetpack Compose Architecture:** Hilt DI, Retrofit + OkHttp + Kotlinx Serialization, Room offline database, DataStore preferences, Coil 3, and 5 Material 3 bottom tabs (`Home`, `Movies`, `TV Series`, `Downloads`, `Settings`).
- **Dual-Engine Cinema Video Player:**
  - **Primary:** AndroidX Media3 ExoPlayer (`media3-exoplayer`, HLS/DASH, `OkHttpDataSource`, `MediaSession` lock screen controls).
  - **Complementary Codec Fallback:** `LibVLC` (`org.videolan.android:libvlc-all:3.6.0`) with auto-fallback and manual one-tap switcher for broader container/audio compatibility (H.264, H.265/HEVC, VP9, AV1 where hardware/device-supported; AAC, MP3, AC3, E-AC3, FLAC, Opus; MKV/AVI/MP4).
  - **Player Controls:** Subtitles (`.srt`/`.vtt`/`.ttml` + external document picker), audio track selection, `0.5x–2.0x` playback speed, left/right brightness & volume swipe gestures, double-tap `±10s` seek, lock controls, landscape/portrait fullscreen, and Picture-in-Picture on Android 8.0+ (gracefully skipped on Android 7).
- **Native Background Download Manager & Organized Offline Vault:**
  - WorkManager + `dataSync` foreground service with HTTP `Range` pause/resume, network retry, `StatFs` storage checks, MP4 header verification, and real-time speed/ETA notifications.
  - Saves directly into your phone's **`Movies/Reel/`** library (`MediaStore` on Android 10+; `Environment.DIRECTORY_MOVIES/Reel` + `MediaScannerConnection` on Android 7–9) so standard phone Gallery and external video players play them directly.
  - **Optional Data Saver (`<= 200 MB`):** Uses the backend `/api/datasaver` FFmpeg encoding pipeline before saving the compact MP4 offline.
  - **Organized Offline Vault:** Hierarchical **TV Series → Season X → Ordered Episodes** grouping plus Movies, storage breakdown, search, offline playback, external player launch, and single-episode or full-season deletion.

---

## How to Build the Android App Bundle (`.aab`)

### Prerequisites
- **JDK 17** (Eclipse Temurin or Android Studio embedded JDK)
- **Android Studio Ladybug / Meerkat** (recommended) **or** Android SDK CLI with **API 35 Platform** and **Build-Tools 35.0.0**
- Internet access on first build to download Gradle 8.11.1 & Maven dependencies (Media3, LibVLC, Compose, Hilt, Room)

### Option A: Build with Android Studio (Easiest)
1. Clone the repository:
   ```bash
   git clone https://github.com/samuelgodsownoyehvesho-hue/reelss.git
   ```
2. Open Android Studio → **Open** → select the `reelss/app bundle` folder.
3. Let Android Studio sync Gradle automatically.
4. Go to **Build → Generate Signed Bundle / APK...** → choose **Android App Bundle** → select or create a `.jks` keystore → choose **release** → **Create**.
5. Output `.aab` path:
   ```text
   app bundle/app/build/outputs/bundle/release/app-release.aab
   ```

### Option B: Build from Command Line (Windows, macOS, Linux)

1. Navigate into the Android project directory (**quote the folder name because of the space**):

   **macOS / Linux:**
   ```bash
   cd "app bundle"
   chmod +x gradlew
   ```
   **Windows PowerShell:**
   ```powershell
   cd "app bundle"
   ```

2. *(Optional)* Configure release signing by copying `keystore.properties.example` to `keystore.properties`:
   ```properties
   storeFile=app/release.jks
   storePassword=YOUR_STORE_PASSWORD
   keyAlias=YOUR_KEY_ALIAS
   keyPassword=YOUR_KEY_PASSWORD
   ```
   *(Do **not** commit `keystore.properties` or `.jks` files to Git.)*

3. Bootstrap Gradle wrapper once if `gradle/wrapper/gradle-wrapper.jar` is not yet present (requires local `gradle` 8.11+ or use `gradle` directly):
   ```bash
   gradle wrapper --gradle-version 8.11.1
   ```

4. Build the release Android App Bundle (`.aab`):
   ```bash
   ./gradlew bundleRelease
   ```
   *(On Windows: `.\gradlew.bat bundleRelease`)*

5. Your compiled `.aab` is generated at:
   ```text
   app bundle/app/build/outputs/bundle/release/app-release.aab
   ```

> **Tip:** To test installing a `.aab` onto a connected Android 7+ phone before uploading to Google Play, use Google's `bundletool`:
> ```bash
> bundletool build-apks --bundle=app/build/outputs/bundle/release/app-release.aab --output=reel.apks --connected-device
> bundletool install-apks --apks=reel.apks
> ```

### Option C: Build Automatically on GitHub Actions
1. Push your repository to `main` on GitHub (`https://github.com/samuelgodsownoyehvesho-hue/reelss`).
2. Open **Actions → Build Android App Bundle (.aab) → Run workflow**.
3. Download **`reel-android-app-bundle`** from the finished workflow run's **Artifacts** section.
4. *(Optional)* Add `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD` under **Settings → Secrets and variables → Actions** for signed release bundles.

---

## Backend Website Setup (Next.js 15)

The native Android app connects to the existing Reel Next.js APIs (`/api/catalog`, `/api/title-detail`, `/api/search`, `/api/series`, `/api/seasons/[id]/[season]`, `/api/moviebox`, `/api/stream`, `/api/download`, `/api/datasaver`, `/api/watchlist`, `/api/progress`, `/api/health`).

```bash
cp .env.example .env.local
npm install
npm run db:migrate
npm run dev
```

You can change the backend server URL at any time inside the Android app under **Settings → Reel Backend Server** and verify connectivity with **Test Server**.
