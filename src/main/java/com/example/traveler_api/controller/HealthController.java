package com.example.traveler_api.controller;

import com.example.traveler_api.sharding.ShardDataSourceManager;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import javax.sql.DataSource;
import java.sql.Connection;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;

@RestController
@Tag(name = "Health", description = "Operations for checking API and database shards health status")
public class HealthController {

    private record ShardHealth(String shardId, boolean up) {}

    private final ShardDataSourceManager shardDataSourceManager;
    private final ExecutorService shardExecutorService;

    public HealthController(
            ShardDataSourceManager shardDataSourceManager,
            @Qualifier("shardExecutorService") ExecutorService shardExecutorService) {
        this.shardDataSourceManager = shardDataSourceManager;
        this.shardExecutorService = shardExecutorService;
    }

    @GetMapping(value = "/health", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(summary = "Health check", description = "Check health status of the API and all 16 PostgreSQL shards")
    @ApiResponses(value = {
            @ApiResponse(responseCode = "200", description = "Service is healthy",
                    content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE, schema = @Schema(implementation = Map.class))),
            @ApiResponse(responseCode = "503", description = "One or more shards are unavailable",
                    content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE, schema = @Schema(implementation = Map.class)))
    })
    public ResponseEntity<Object> healthCheck() {
        List<String> shardIds = shardDataSourceManager.getShardIds();
        var checks = shardIds.stream()
                .map(shardId -> CompletableFuture.supplyAsync(() -> {
                    DataSource ds = shardDataSourceManager.getDataSource(shardId);
                    boolean up = false;
                    try (Connection connection = ds.getConnection()) {
                        up = connection.isValid(2);
                    } catch (Exception ignored) {
                        up = false;
                    }
                    return new ShardHealth(shardId, up);
                }, shardExecutorService))
                .toList();

        Map<String, String> shardStatuses = new LinkedHashMap<>();
        int healthyCount = 0;
        for (var future : checks) {
            ShardHealth result = future.join();
            if (result.up()) {
                healthyCount++;
                shardStatuses.put(result.shardId(), "up");
            } else {
                shardStatuses.put(result.shardId(), "down");
            }
        }

        boolean allHealthy = healthyCount == shardIds.size();
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", allHealthy ? "healthy" : "unhealthy");
        body.put("database", allHealthy ? "connected" : "degraded");
        body.put("healthy_shards", healthyCount);
        body.put("total_shards", shardIds.size());
        body.put("shards", shardStatuses);
        body.put("timestamp", Instant.now().toString());

        return ResponseEntity.status(allHealthy ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE).body(body);
    }
}