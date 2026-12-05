package com.reel.cinema.core.network

import com.reel.cinema.BuildConfig
import com.reel.cinema.core.datastore.AppPreferences
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.Response
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class DynamicBaseUrlInterceptor @Inject constructor(
    private val appPreferences: AppPreferences
) : Interceptor {

    @Volatile
    private var cachedBaseUrl: String = BuildConfig.DEFAULT_BACKEND_URL.trimEnd('/')

    fun updateCachedBaseUrl(url: String) {
        cachedBaseUrl = AppPreferences.normalizeBackendUrl(url)
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val original = chain.request()
        val configured = runCatching {
            runBlocking { appPreferences.getBackendBaseUrl() }
        }.getOrDefault(cachedBaseUrl)
        cachedBaseUrl = configured

        val targetHttpUrl = configured.toHttpUrlOrNull()
        val defaultHost = BuildConfig.DEFAULT_BACKEND_URL.toHttpUrlOrNull()?.host

        if (targetHttpUrl != null && (original.url.host == defaultHost || original.url.host == "reel.local")) {
            val rebuiltUrl = original.url.newBuilder()
                .scheme(targetHttpUrl.scheme)
                .host(targetHttpUrl.host)
                .port(targetHttpUrl.port)
                .build()
            return chain.proceed(
                original.newBuilder()
                    .url(rebuiltUrl)
                    .build()
            )
        }
        return chain.proceed(original)
    }
}
