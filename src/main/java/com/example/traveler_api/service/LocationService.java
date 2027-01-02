package com.example.traveler_api.service;

import com.example.traveler_api.entity.Location;
import com.example.traveler_api.entity.TravelPlan;
import com.example.traveler_api.exception.OptimisticLockingConflictException;
import com.example.traveler_api.exception.ResourceNotFoundException;
import com.example.traveler_api.repository.LocationRepository;
import com.example.traveler_api.repository.TravelPlanRepository;
import com.example.traveler_api.sharding.ShardDataSourceManager;
import com.example.traveler_api.sharding.ShardExecutor;
import com.example.traveler_api.sharding.ShardRouter;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.stereotype.Service;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;

@Service
public class LocationService {

    private final LocationRepository locationRepository;
    private final TravelPlanRepository travelPlanRepository;
    private final ShardDataSourceManager shardDataSourceManager;
    private final ShardExecutor shardExecutor;
    private final ShardRouter shardRouter;
    private final ExecutorService shardExecutorService;

    public LocationService(
            LocationRepository locationRepository,
            TravelPlanRepository travelPlanRepository,
            ShardDataSourceManager shardDataSourceManager,
            ShardExecutor shardExecutor,
            ShardRouter shardRouter,
            @Qualifier("shardExecutorService") ExecutorService shardExecutorService) {
        this.locationRepository = locationRepository;
        this.travelPlanRepository = travelPlanRepository;
        this.shardDataSourceManager = shardDataSourceManager;
        this.shardExecutor = shardExecutor;
        this.shardRouter = shardRouter;
        this.shardExecutorService = shardExecutorService;
    }

    @CacheEvict(value = "travelPlans", key = "#planId")
    public Location addLocationToPlan(UUID planId, Location location) {
        if (location == null) {
            throw new IllegalArgumentException("Location body cannot be null");
        }

        validateLocationFields(location);

        return shardExecutor.executeForPlan(planId, false, () -> {
            TravelPlan plan = travelPlanRepository.findByIdWithOptimisticForceIncrement(planId)
                    .orElseThrow(() -> new ResourceNotFoundException("Travel plan not found with id: " + planId));

            if (location.getParentVersion() != null && !location.getParentVersion().equals(plan.getVersion())) {
                throw new OptimisticLockingConflictException(
                        "Conflict: Parent plan version mismatch. Expected version: " + plan.getVersion(),
                        plan.getVersion()
                );
            }

            if (location.getLocationOrder() == null) {
                Integer maxOrder = locationRepository.findMaxOrderByTravelPlanId(planId);
                location.setLocationOrder((maxOrder != null ? maxOrder : 0) + 1);
            } else if (locationRepository.existsByTravelPlanIdAndLocationOrder(planId, location.getLocationOrder())) {
                throw new IllegalArgumentException(
                        "Duplicate visit_order: location with visit_order " + location.getLocationOrder() + " already exists in this travel plan"
                );
            }

            location.setTravelPlan(plan);
            Location saved = locationRepository.saveAndFlush(location);
            saved.setBodyTravelPlanId(planId);
            return saved;
        });
    }

    @CacheEvict(value = "travelPlans", key = "#result.bodyTravelPlanId")
    public Location updateLocation(UUID locationId, Location updatedData) {
        if (updatedData == null) {
            throw new IllegalArgumentException("Location body cannot be null");
        }

        validateLocationFields(updatedData);

        UUID planId = resolvePlanIdForLocation(locationId, updatedData.getBodyTravelPlanId())
                .orElseThrow(() -> new ResourceNotFoundException("Location not found with id: " + locationId));

        return shardExecutor.executeForPlan(planId, false, () -> {
            Location existingLocation = locationRepository.findById(locationId)
                    .orElseThrow(() -> new ResourceNotFoundException("Location not found with id: " + locationId));

            UUID owningPlanId = existingLocation.getTravelPlan().getId();
            TravelPlan parentPlan = travelPlanRepository.findByIdWithOptimisticForceIncrement(owningPlanId)
                    .orElseThrow(() -> new ResourceNotFoundException("Travel plan not found with id: " + owningPlanId));

            if (updatedData.getParentVersion() != null && !updatedData.getParentVersion().equals(parentPlan.getVersion())) {
                throw new OptimisticLockingConflictException(
                        "Conflict: Parent plan version mismatch. Expected version: " + parentPlan.getVersion(),
                        parentPlan.getVersion()
                );
            }

            if (updatedData.getLocationOrder() != null) {
                if (locationRepository.existsByTravelPlanIdAndLocationOrderAndIdNot(
                        owningPlanId, updatedData.getLocationOrder(), locationId)) {
                    throw new IllegalArgumentException(
                            "Duplicate visit_order: location with visit_order " + updatedData.getLocationOrder() + " already exists in this travel plan"
                    );
                }
                existingLocation.setLocationOrder(updatedData.getLocationOrder());
            }

            if (updatedData.getName() != null) existingLocation.setName(updatedData.getName());
            if (updatedData.getAddress() != null) existingLocation.setAddress(updatedData.getAddress());
            if (updatedData.getLatitude() != null) existingLocation.setLatitude(updatedData.getLatitude());
            if (updatedData.getLongitude() != null) existingLocation.setLongitude(updatedData.getLongitude());
            if (updatedData.getArrivalDate() != null) existingLocation.setArrivalDate(updatedData.getArrivalDate());
            if (updatedData.getDepartureDate() != null) existingLocation.setDepartureDate(updatedData.getDepartureDate());
            if (updatedData.getNotes() != null) existingLocation.setNotes(updatedData.getNotes());
            if (updatedData.getEstimatedCost() != null) existingLocation.setEstimatedCost(updatedData.getEstimatedCost());

            Location saved = locationRepository.saveAndFlush(existingLocation);
            saved.setBodyTravelPlanId(owningPlanId);
            return saved;
        });
    }

    @CacheEvict(value = "travelPlans", allEntries = true)
    public void deleteLocation(UUID locationId, Integer parentVersion) {
        UUID planId = findPlanIdByLocationId(locationId)
                .orElseThrow(() -> new ResourceNotFoundException("Location not found with id: " + locationId));

        shardExecutor.executeForPlan(planId, false, () -> {
            Location location = locationRepository.findById(locationId)
                    .orElseThrow(() -> new ResourceNotFoundException("Location not found with id: " + locationId));

            UUID owningPlanId = location.getTravelPlan().getId();
            TravelPlan parentPlan = travelPlanRepository.findByIdWithOptimisticForceIncrement(owningPlanId)
                    .orElseThrow(() -> new ResourceNotFoundException("Travel plan not found with id: " + owningPlanId));

            if (parentVersion != null && !parentVersion.equals(parentPlan.getVersion())) {
                throw new OptimisticLockingConflictException(
                        "Conflict: Parent plan version mismatch. Expected version: " + parentPlan.getVersion(),
                        parentPlan.getVersion()
                );
            }

            locationRepository.delete(location);
            locationRepository.flush();
            return null;
        });
    }

    private Optional<UUID> resolvePlanIdForLocation(UUID locationId, UUID hintPlanId) {
        if (hintPlanId != null) {
            String shardId = shardRouter.resolveShardId(hintPlanId);
            Optional<UUID> found = queryPlanIdOnShard(shardId, locationId);
            if (found.isPresent()) {
                return found;
            }
        }
        return findPlanIdByLocationId(locationId);
    }

    private Optional<UUID> findPlanIdByLocationId(UUID locationId) {
        List<String> shardIds = shardDataSourceManager.getShardIds();
        List<CompletableFuture<Optional<UUID>>> futures = shardIds.stream()
                .map(shardId -> CompletableFuture.supplyAsync(
                        () -> queryPlanIdOnShard(shardId, locationId),
                        shardExecutorService))
                .toList();

        Optional<UUID> result = Optional.empty();
        for (CompletableFuture<Optional<UUID>> future : futures) {
            try {
                Optional<UUID> candidate = future.join();
                if (candidate.isPresent() && result.isEmpty()) {
                    result = candidate;
                }
            } catch (CompletionException e) {
                if (e.getCause() instanceof RuntimeException re) {
                    throw re;
                }
                throw new RuntimeException("Scatter-gather location lookup failed", e.getCause());
            }
        }
        return result;
    }

    private Optional<UUID> queryPlanIdOnShard(String shardId, UUID locationId) {
        DataSource ds = shardDataSourceManager.getDataSource(shardId);
        try (Connection conn = ds.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT travel_plan_id FROM locations WHERE id = ?")) {
            ps.setObject(1, locationId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    return Optional.of(rs.getObject(1, UUID.class));
                }
            }
            return Optional.empty();
        } catch (SQLException e) {
            throw new IllegalStateException("Failed to query shard " + shardId + " for location " + locationId, e);
        }
    }

    private void validateLocationFields(Location loc) {
        if (loc.getName() == null || loc.getName().trim().isEmpty()) {
            throw new IllegalArgumentException("Location name is required and cannot be blank");
        }
        if (loc.getName().length() > 255) {
            throw new IllegalArgumentException("Location name length cannot exceed 255 characters");
        }
        if (loc.getNotes() != null && loc.getNotes().length() > 255) {
            throw new IllegalArgumentException("Location notes length cannot exceed 255 characters");
        }
        if (loc.getLocationOrder() != null && loc.getLocationOrder() < 1) {
            throw new IllegalArgumentException("Location visit_order must be >= 1");
        }
        if (loc.getEstimatedCost() != null) {
            if (loc.getEstimatedCost().compareTo(BigDecimal.ZERO) < 0) {
                throw new IllegalArgumentException("Location cost must be positive or zero");
            }
            if (loc.getEstimatedCost().stripTrailingZeros().scale() > 2) {
                throw new IllegalArgumentException("Location cost cannot have more than 2 decimal places");
            }
        }
        if (loc.getLatitude() != null && (loc.getLatitude() < -90.0 || loc.getLatitude() > 90.0)) {
            throw new IllegalArgumentException("Latitude must be between -90 and 90");
        }
        if (loc.getLongitude() != null && (loc.getLongitude() < -180.0 || loc.getLongitude() > 180.0)) {
            throw new IllegalArgumentException("Longitude must be between -180 and 180");
        }
        if ((loc.getLatitude() != null && loc.getLongitude() == null) || (loc.getLatitude() == null && loc.getLongitude() != null)) {
            throw new IllegalArgumentException("Latitude and longitude must be provided together");
        }
        if (loc.getDepartureDate() != null && loc.getArrivalDate() == null) {
            throw new IllegalArgumentException("Arrival date is required if departure date is provided");
        }
        if (loc.getArrivalDate() != null && loc.getDepartureDate() != null) {
            if (loc.getDepartureDate().isBefore(loc.getArrivalDate())) {
                throw new IllegalArgumentException("Departure date must be after or equal to arrival date");
            }
        }
    }
}