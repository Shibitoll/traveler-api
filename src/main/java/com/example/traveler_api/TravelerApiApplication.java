package com.example.traveler_api;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.cache.annotation.EnableCaching;

@EnableCaching
@SpringBootApplication
public class TravelerApiApplication {

    public static void main(String[] args) {
        SpringApplication.run(TravelerApiApplication.class, args);
    }

}