-- Technical worker recovery fields, no extra business table or progress counters.
ALTER TABLE publishing_task_items ADD COLUMN lease_owner TEXT,
  ADD COLUMN lease_expires_at TIMESTAMPTZ(3), ADD COLUMN lease_heartbeat_at TIMESTAMPTZ(3);
CREATE INDEX items_expired_lease ON publishing_task_items(lease_expires_at) WHERE status = 'PROCESSING';
ALTER TABLE publishing_task_items ADD CONSTRAINT lease_shape CHECK
  ((lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL));
