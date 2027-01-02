package com.example.traveler_api.sharding;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "shard")
public class ShardProperties {

    private String mappingPath = "config/mapping.json";
    private String dbUsername = "postgres";
    private String dbPassword = "postgres";
    private Pool pool = new Pool();

    public String getMappingPath() { return mappingPath; }
    public void setMappingPath(String mappingPath) { this.mappingPath = mappingPath; }

    public String getDbUsername() { return dbUsername; }
    public void setDbUsername(String dbUsername) { this.dbUsername = dbUsername; }

    public String getDbPassword() { return dbPassword; }
    public void setDbPassword(String dbPassword) { this.dbPassword = dbPassword; }

    public Pool getPool() { return pool; }
    public void setPool(Pool pool) { this.pool = pool; }

    public static class Pool {
        private int maxSize = 5;
        private int minIdle = 1;
        private long connectionTimeoutMs = 10000;

        public int getMaxSize() { return maxSize; }
        public void setMaxSize(int maxSize) { this.maxSize = maxSize; }

        public int getMinIdle() { return minIdle; }
        public void setMinIdle(int minIdle) { this.minIdle = minIdle; }

        public long getConnectionTimeoutMs() { return connectionTimeoutMs; }
        public void setConnectionTimeoutMs(long connectionTimeoutMs) { this.connectionTimeoutMs = connectionTimeoutMs; }
    }
}