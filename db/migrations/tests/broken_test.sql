ALTER TABLE travel_plans
    ADD COLUMN broken_col VARCHAR(50);

DO $$
BEGIN
    IF current_database() = 'db_f' THEN
        RAISE EXCEPTION 'Simulated migration failure on shard %', current_database();
    END IF;
END $$;