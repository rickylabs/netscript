DO $netscript$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = current_schema()
      AND tablename = 'netscript_command_outbox'
      AND indexname = 'command_outbox_due'
      AND indexdef ILIKE '%(available_at, id)%WHERE%published_at IS NULL%terminal_at IS NULL%'
  ) THEN
    DROP INDEX IF EXISTS command_outbox_due;
    CREATE INDEX command_outbox_due ON netscript_command_outbox (available_at, id) WHERE published_at IS NULL AND terminal_at IS NULL;
  END IF;
END
$netscript$;
