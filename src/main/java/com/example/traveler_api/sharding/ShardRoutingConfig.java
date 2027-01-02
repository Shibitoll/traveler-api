package com.example.traveler_api.sharding;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;

import javax.sql.DataSource;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

@Configuration
@EnableConfigurationProperties(ShardProperties.class)
public class ShardRoutingConfig {

    @Bean
    @Primary
    public DataSource dataSource(ShardDataSourceManager manager) {
        return new ShardRoutingDataSource(manager);
    }

    @Bean(name = "shardExecutorService", destroyMethod = "shutdown")
    public ExecutorService shardExecutorService() {
        AtomicInteger counter = new AtomicInteger(1);
        return Executors.newFixedThreadPool(16, r -> {
            Thread t = new Thread(r, "shard-sg-" + counter.getAndIncrement());
            t.setDaemon(true);
            return t;
        });
    }
}