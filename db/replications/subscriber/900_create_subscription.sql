CREATE SUBSCRIPTION tp_sub
    CONNECTION 'host=postgres port=5432 dbname=traveler_db user=repuser password=reppass'
    PUBLICATION tp_pub
    WITH (slot_name = 'tp_sub_slot', create_slot = true, copy_data = true, enabled = true);