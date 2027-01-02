CREATE TABLE IF NOT EXISTS travel_plans (
    id UUID PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    description VARCHAR(255),
    start_date DATE,
    end_date DATE,
    budget NUMERIC(19, 2),
    currency VARCHAR(3) DEFAULT 'EUR',
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

    CONSTRAINT check_travel_plans_dates CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
    CONSTRAINT check_travel_plans_budget CHECK (budget IS NULL OR budget >= 0),
    CONSTRAINT check_travel_plans_version CHECK (version >= 1),
    CONSTRAINT check_travel_plans_currency CHECK (currency IS NULL OR LENGTH(currency) = 3)
);

CREATE TABLE IF NOT EXISTS locations (
    id UUID PRIMARY KEY,
    travel_plan_id UUID NOT NULL REFERENCES travel_plans(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    address TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    notes VARCHAR(255),
    arrival_date TIMESTAMP WITH TIME ZONE,
    departure_date TIMESTAMP WITH TIME ZONE,
    location_order INTEGER NOT NULL,
    estimated_cost NUMERIC(19, 2),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),

    CONSTRAINT uk_locations_plan_order UNIQUE (travel_plan_id, location_order),
    CONSTRAINT check_locations_lat CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
    CONSTRAINT check_locations_lng CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
    CONSTRAINT check_locations_dates CHECK (departure_date IS NULL OR arrival_date IS NULL OR departure_date >= arrival_date),
    CONSTRAINT check_locations_cost CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
    CONSTRAINT check_locations_order CHECK (location_order >= 1)
);

CREATE INDEX IF NOT EXISTS idx_travel_plans_updated ON travel_plans(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_locations_plan_order ON locations(travel_plan_id, location_order);