-keepattributes *Annotation*
-keepattributes Signature
-keepattributes InnerClasses
-keepattributes EnclosingMethod

# Kotlinx Serialization
-keepclassmembers class kotlinx.serialization.json.** { *; }
-keepclasseswithmembers class * {
    @kotlinx.serialization.Serializable <methods>;
}
-keep class com.reel.cinema.core.network.FlexibleIdSerializer { *; }
-keep,includedescriptorclasses class com.reel.cinema.core.network.**$$serializer { *; }
-keepclassmembers class com.reel.cinema.core.network.** {
    *** Companion;
}

# Retrofit, OkHttp & Conscrypt/Platform warnings under R8
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn retrofit2.**
-dontwarn javax.annotation.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-keepclassmembers,allowshrinking,allowobfuscation interface * {
    @retrofit2.http.* <methods>;
}

# Room & Hilt WorkManager
-keep class * extends androidx.room.RoomDatabase
-keep class com.reel.cinema.core.database.** { *; }
-dontwarn androidx.room.paging.**
-keepclassmembers class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# LibVLC
-keep class org.videolan.libvlc.** { *; }
-dontwarn org.videolan.libvlc.**

# Media3 ExoPlayer + OkHttp DataSource
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**
