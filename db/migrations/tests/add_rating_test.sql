ALTER TABLE travel_plans
    ADD COLUMN rating NUMERIC(3, 2)
    CHECK (rating IS NULL OR (rating >= 0 AND rating <= 5));