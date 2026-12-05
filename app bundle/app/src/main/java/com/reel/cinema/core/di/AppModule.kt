package com.reel.cinema.core.di

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.preferencesDataStore
import androidx.room.Room
import androidx.work.WorkManager
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import com.reel.cinema.BuildConfig
import com.reel.cinema.core.database.CachedCatalogDao
import com.reel.cinema.core.database.DownloadDao
import com.reel.cinema.core.database.ReelDatabase
import com.reel.cinema.core.database.WatchHistoryDao
import com.reel.cinema.core.network.DynamicBaseUrlInterceptor
import com.reel.cinema.core.network.ReelApiService
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import java.util.concurrent.TimeUnit
import javax.inject.Singleton

private val Context.reelDataStore: DataStore<Preferences> by preferencesDataStore(name = "reel_settings")

@Module
@InstallIn(SingletonComponent::class)
object AppModule {

    @Provides
    @Singleton
    fun provideDataStore(@ApplicationContext context: Context): DataStore<Preferences> {
        return context.reelDataStore
    }

    @Provides
    @Singleton
    fun provideJson(): Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
        encodeDefaults = true
    }

    @Provides
    @Singleton
    fun provideOkHttpClient(
        dynamicBaseUrlInterceptor: DynamicBaseUrlInterceptor
    ): OkHttpClient {
        val builder = OkHttpClient.Builder()
            .connectTimeout(25, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            .addInterceptor(dynamicBaseUrlInterceptor)

        if (BuildConfig.DEBUG) {
            builder.addInterceptor(
                HttpLoggingInterceptor().apply {
                    level = HttpLoggingInterceptor.Level.BASIC
                }
            )
        }
        return builder.build()
    }

    @Provides
    @Singleton
    fun provideRetrofit(
        okHttpClient: OkHttpClient,
        json: Json
    ): Retrofit {
        val baseUrl = BuildConfig.DEFAULT_BACKEND_URL.trimEnd('/') + "/"
        val contentType = "application/json".toMediaType()
        return Retrofit.Builder()
            .baseUrl(baseUrl)
            .client(okHttpClient)
            .addConverterFactory(json.asConverterFactory(contentType))
            .build()
    }

    @Provides
    @Singleton
    fun provideReelApiService(retrofit: Retrofit): ReelApiService {
        return retrofit.create(ReelApiService::class.java)
    }

    @Provides
    @Singleton
    fun provideReelDatabase(@ApplicationContext context: Context): ReelDatabase {
        return Room.databaseBuilder(
            context,
            ReelDatabase::class.java,
            "reel_cinema.db"
        ).fallbackToDestructiveMigration().build()
    }

    @Provides
    fun provideDownloadDao(db: ReelDatabase): DownloadDao = db.downloadDao()

    @Provides
    fun provideWatchHistoryDao(db: ReelDatabase): WatchHistoryDao = db.watchHistoryDao()

    @Provides
    fun provideCachedCatalogDao(db: ReelDatabase): CachedCatalogDao = db.cachedCatalogDao()

    @Provides
    @Singleton
    fun provideWorkManager(@ApplicationContext context: Context): WorkManager {
        return WorkManager.getInstance(context)
    }
}
