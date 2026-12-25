CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE travel_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL CHECK (LENGTH(TRIM(title)) > 0),
    description TEXT,
    start_date DATE,
    end_date DATE,
    budget NUMERIC(10, 2),
    currency VARCHAR(3) DEFAULT 'USD' CHECK (LENGTH(currency) = 3),
    is_public BOOLEAN NOT NULL DEFAULT FALSE,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

    CONSTRAINT check_dates CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
    CONSTRAINT check_budget CHECK (budget IS NULL OR budget >= 0)
);

CREATE TABLE locations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    travel_plan_id UUID NOT NULL REFERENCES travel_plans(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    address TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    location_order INTEGER NOT NULL CHECK (location_order > 0),
    arrival_date TIMESTAMP WITH TIME ZONE,
    departure_date TIMESTAMP WITH TIME ZONE,
    estimated_cost NUMERIC(10, 2),
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

    CONSTRAINT check_coordinates_lat CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
    CONSTRAINT check_coordinates_lng CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
    CONSTRAINT check_location_dates CHECK (departure_date IS NULL OR arrival_date IS NULL OR departure_date >= arrival_date),
    CONSTRAINT check_location_budget CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
    CONSTRAINT uk_locations_plan_order UNIQUE (travel_plan_id, location_order)
);

CREATE OR REPLACE FUNCTION assign_location_order()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.location_order IS NULL THEN
        SELECT COALESCE(MAX(location_order), 0) + 1
        INTO NEW.location_order
        FROM locations
        WHERE travel_plan_id = NEW.travel_plan_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER auto_assign_location_order
    BEFORE INSERT ON locations
    FOR EACH ROW EXECUTE FUNCTION assign_location_order();

CREATE INDEX idx_travel_plans_dates ON travel_plans(start_date, end_date) WHERE start_date IS NOT NULL;
CREATE INDEX idx_travel_plans_public ON travel_plans(is_public, updated_at DESC) WHERE is_public = true;
CREATE INDEX idx_travel_plans_updated ON travel_plans(updated_at DESC);

CREATE INDEX idx_locations_plan_order ON locations(travel_plan_id, location_order);
CREATE INDEX idx_locations_coordinates ON locations(latitude, longitude) WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_travel_plans_updated_at
    BEFORE UPDATE ON travel_plans
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();