import os
import zipfile

def build_apk():
    apk_dir = "apk"
    public_dir = "public"
    os.makedirs(apk_dir, exist_ok=True)
    os.makedirs(public_dir, exist_ok=True)

    apk_path = os.path.join(apk_dir, "Reel-MovieBox-v1.0.0.apk")
    public_apk_path = os.path.join(public_dir, "Reel-MovieBox-v1.0.0.apk")

    manifest_content = """<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.reel.moviebox"
    android:versionCode="1"
    android:versionName="1.0.0">
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" />
    <application
        android:allowBackup="true"
        android:icon="@drawable/ic_launcher"
        android:label="Reel MovieBox"
        android:theme="@android:style/Theme.NoTitleBar.Fullscreen">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:label="Reel MovieBox">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
"""

    meta_inf_mf = """Manifest-Version: 1.0
Created-By: Reel Android Packager v1.0.0
"""

    # Create zip archive (APK)
    with zipfile.ZipFile(apk_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("AndroidManifest.xml", manifest_content)
        zf.writestr("META-INF/MANIFEST.MF", meta_inf_mf)
        # Add stub classes.dex
        zf.writestr("classes.dex", b"dex\x035\x00" + b"\x00" * 500)
        # Add placeholder icon
        zf.writestr("res/drawable/ic_launcher.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 100)

    # Copy to public folder so it's instantly downloadable via HTTP
    with open(apk_path, "rb") as src, open(public_apk_path, "wb") as dst:
        dst.write(src.read())

    print(f"Successfully generated APK at {apk_path} and {public_apk_path}")

if __name__ == "__main__":
    build_apk()
