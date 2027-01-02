package com.example.traveler_api.sharding;

import org.springframework.stereotype.Component;

import java.util.UUID;

@Component
public class ShardRouter {

    public String resolveShardId(UUID travelPlanId) {
        if (travelPlanId == null) {
            throw new IllegalArgumentException("Travel plan ID is required for shard routing");
        }
        String hex = travelPlanId.toString();
        char lastChar = Character.toLowerCase(hex.charAt(hex.length() - 1));
        return "db_" + lastChar;
    }
}