package com.example.traveler_api.sharding;

import org.springframework.jdbc.datasource.lookup.AbstractRoutingDataSource;

import javax.sql.DataSource;

public class ShardRoutingDataSource extends AbstractRoutingDataSource {

    private final ShardDataSourceManager manager;

    public ShardRoutingDataSource(ShardDataSourceManager manager) {
        this.manager = manager;
        setTargetDataSources(manager.getTargetDataSourcesSnapshot());
        setDefaultTargetDataSource(manager.getDataSource(manager.getDefaultShardId()));
    }

    @Override
    protected Object determineCurrentLookupKey() {
        return ShardContext.getCurrentShard();
    }

    @Override
    protected DataSource determineTargetDataSource() {
        String shardId = ShardContext.getCurrentShard();
        return manager.getDataSource(shardId != null ? shardId : manager.getDefaultShardId());
    }
}