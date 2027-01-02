package com.example.traveler_api.sharding;

public record ShardConfigEntry(String host, int port, String database) {

    public String toJdbcUrl() {
        return "jdbc:postgresql://" + host + ":" + port + "/" + database;
    }
}