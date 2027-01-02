package com.example.traveler_api.exception;

import com.example.traveler_api.dto.ConflictResponse;
import com.example.traveler_api.dto.ErrorResponse;
import com.example.traveler_api.entity.TravelPlan;
import com.example.traveler_api.repository.TravelPlanRepository;
import com.example.traveler_api.sharding.ShardExecutor;
import io.swagger.v3.oas.annotations.Hidden;
import jakarta.persistence.OptimisticLockException;
import org.hibernate.StaleObjectStateException;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import java.time.OffsetDateTime;
import java.util.UUID;

@Hidden
@RestControllerAdvice
public class GlobalExceptionHandler {

    private final TravelPlanRepository travelPlanRepository;
    private final ShardExecutor shardExecutor;

    public GlobalExceptionHandler(TravelPlanRepository travelPlanRepository, ShardExecutor shardExecutor) {
        this.travelPlanRepository = travelPlanRepository;
        this.shardExecutor = shardExecutor;
    }

    @ExceptionHandler({IllegalArgumentException.class, HttpMessageNotReadableException.class, MethodArgumentNotValidException.class})
    public ResponseEntity<ErrorResponse> handleBadRequest(Exception ex) {
        String msg = ex.getMessage();
        if (msg == null || msg.trim().isEmpty()) {
            msg = "Validation error";
        } else if (!msg.toLowerCase().contains("validation error")) {
            msg = "Validation error: " + msg;
        }

        ErrorResponse response = new ErrorResponse(
                msg,
                OffsetDateTime.now().toString()
        );
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(response);
    }

    @ExceptionHandler(ResourceNotFoundException.class)
    public ResponseEntity<ErrorResponse> handleNotFound(ResourceNotFoundException ex) {
        ErrorResponse response = new ErrorResponse(
                ex.getMessage() != null ? ex.getMessage() : "Resource not found",
                OffsetDateTime.now().toString()
        );
        return ResponseEntity.status(HttpStatus.NOT_FOUND).body(response);
    }

    @ExceptionHandler(OptimisticLockingConflictException.class)
    public ResponseEntity<ConflictResponse> handleConflict(OptimisticLockingConflictException ex) {
        ConflictResponse response = new ConflictResponse(
                ex.getMessage() != null ? ex.getMessage() : "Conflict: Travel plan was modified by another user",
                ex.getCurrentVersion()
        );
        return ResponseEntity.status(HttpStatus.CONFLICT).body(response);
    }

    @ExceptionHandler({
            OptimisticLockingFailureException.class,
            OptimisticLockException.class,
            StaleObjectStateException.class,
            PessimisticLockingFailureException.class,
            CannotAcquireLockException.class
    })
    public ResponseEntity<ConflictResponse> handleJpaOptimisticConflict(Exception ex) {
        Integer currentVersion = null;

        if (ex instanceof ObjectOptimisticLockingFailureException ole && ole.getIdentifier() instanceof UUID id) {
            try {
                currentVersion = shardExecutor.executeForPlan(id, true, () ->
                        travelPlanRepository.findById(id)
                                .map(TravelPlan::getVersion)
                                .orElse(null)
                );
            } catch (Exception ignored) {
                currentVersion = null;
            }
        }

        ConflictResponse response = new ConflictResponse(
                "Conflict: Resource was modified concurrently by another user",
                currentVersion
        );
        return ResponseEntity.status(HttpStatus.CONFLICT).body(response);
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<?> handleDataIntegrityViolation(DataIntegrityViolationException ex) {
        String message = ex.getMostSpecificCause() != null ? ex.getMostSpecificCause().getMessage() : "";
        if (message.contains("uk_locations_plan_order") || message.contains("location_order")) {
            ConflictResponse response = new ConflictResponse(
                    "Conflict: Duplicate visit_order within travel plan",
                    null
            );
            return ResponseEntity.status(HttpStatus.CONFLICT).body(response);
        }

        ErrorResponse response = new ErrorResponse(
                "Validation error: Data integrity violation",
                OffsetDateTime.now().toString()
        );
        return ResponseEntity.status(HttpStatus.BAD_REQUEST).body(response);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> handleGeneral(Exception ex) {
        ErrorResponse response = new ErrorResponse(
                "Internal server error",
                OffsetDateTime.now().toString()
        );
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(response);
    }
}