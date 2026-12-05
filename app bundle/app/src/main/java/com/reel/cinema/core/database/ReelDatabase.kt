package com.reel.cinema.core.database

import androidx.room.Database
import androidx.room.RoomDatabase

@Database(
    entities = [
        DownloadedMediaEntity::class,
        WatchHistoryEntity::class,
        CachedCatalogEntity::class
    ],
    version = 1,
    exportSchema = false
)
abstract class ReelDatabase : RoomDatabase() {
    abstract fun downloadDao(): DownloadDao
    abstract fun watchHistoryDao(): WatchHistoryDao
    abstract fun cachedCatalogDao(): CachedCatalogDao
}
