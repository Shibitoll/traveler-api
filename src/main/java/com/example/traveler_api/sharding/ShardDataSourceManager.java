package com.example.traveler_api.sharding;

import com.fasterxml.jackson.databind.JavaType;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class ShardDataSourceManager {

    private static final Logger log = LoggerFactory.getLogger(ShardDataSourceManager.class);

    private final ShardProperties properties;
    private final ObjectMapper objectMapper;
    private final Map<String, HikariDataSource> dataSources = new ConcurrentHashMap<>();
    private final Map<String, ShardConfigEntry> configs = new ConcurrentHashMap<>();
    private volatile String defaultShardId;

    public ShardDataSourceManager(ShardProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        loadInitialMapping();
    }

    private void loadInitialMapping() {
        Map<String, ShardConfigEntry> parsed = readMappingFile();
        if (parsed.isEmpty()) {
            throw new IllegalStateException("Shard mapping file is empty: " + properties.getMappingPath());
        }

        Map<String, ShardConfigEntry> sorted = new TreeMap<>(parsed);
        for (Map.Entry<String, ShardConfigEntry> entry : sorted.entrySet()) {
            String shardId = entry.getKey();
            ShardConfigEntry cfg = entry.getValue();
            configs.put(shardId, cfg);
            dataSources.put(shardId, createPool(shardId, cfg));
        }
        this.defaultShardId = sorted.containsKey("db_0") ? "db_0" : sorted.keySet().iterator().next();
        log.info("Initialized {} shard HikariCP pools (default: {})", dataSources.size(), defaultShardId);
    }

    private Map<String, ShardConfigEntry> readMappingFile() {
        Path path = Path.of(properties.getMappingPath());
        if (!Files.exists(path)) {
            throw new IllegalStateException("Shard mapping file not found: " + path.toAbsolutePath());
        }
        try {
            byte[] content = Files.readAllBytes(path);
            JavaType mappingType = objectMapper.getTypeFactory()
                    .constructMapType(Map.class, String.class, ShardConfigEntry.class);
            return objectMapper.readValue(content, mappingType);
        } catch (IOException e) {
            throw new IllegalStateException("Failed to read shard mapping file: " + path.toAbsolutePath(), e);
        }
    }

    private HikariDataSource createPool(String shardId, ShardConfigEntry cfg) {
        HikariConfig hc = new HikariConfig();
        hc.setPoolName("HikariPool-" + shardId);
        hc.setJdbcUrl(cfg.toJdbcUrl());
        hc.setUsername(properties.getDbUsername());
        hc.setPassword(properties.getDbPassword());
        hc.setDriverClassName("org.postgresql.Driver");
        hc.setMaximumPoolSize(properties.getPool().getMaxSize());
        hc.setMinimumIdle(properties.getPool().getMinIdle());
        hc.setConnectionTimeout(properties.getPool().getConnectionTimeoutMs());
        hc.setIdleTimeout(300000);
        hc.setMaxLifetime(1200000);
        return new HikariDataSource(hc);
    }

    public DataSource getDataSource(String shardId) {
        HikariDataSource ds = dataSources.get(shardId);
        if (ds == null) {
            throw new IllegalStateException("No datasource configured for shard: " + shardId);
        }
        return ds;
    }

    public String getDefaultShardId() {
        return defaultShardId;
    }

    public List<String> getShardIds() {
        List<String> ids = new ArrayList<>(dataSources.keySet());
        Collections.sort(ids);
        return ids;
    }

    public Map<String, ShardConfigEntry> getAllConfigs() {
        return new TreeMap<>(configs);
    }

    public Map<Object, Object> getTargetDataSourcesSnapshot() {
        return new TreeMap<>(dataSources);
    }

    @PreDestroy
    public void closeAll() {
        for (Map.Entry<String, HikariDataSource> entry : dataSources.entrySet()) {
            try {
                entry.getValue().close();
            } catch (Exception e) {
                log.warn("Error closing pool for shard {}", entry.getKey(), e);
            }
        }
    }
}