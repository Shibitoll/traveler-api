package com.example.traveler_api.sharding;

public final class ShardContext {

    private static final ThreadLocal<String> CURRENT_SHARD = new ThreadLocal<>();

    private ShardContext() {
    }

    public static void setCurrentShard(String shardId) {
        CURRENT_SHARD.set(shardId);
    }

    public static String getCurrentShard() {
        return CURRENT_SHARD.get();
    }

    public static void clear() {
        CURRENT_SHARD.remove();
    }
}