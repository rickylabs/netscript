-- Stop writers, runners and maintenance. Resolve parked effects and pending callbacks first.
BEGIN;
LOCK TABLE netscript_command_outbox IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
 IF EXISTS (SELECT FROM netscript_command_outbox
   WHERE claim_until IS NOT NULL OR terminal_policy IS NOT NULL OR parked_at IS NOT NULL
     OR (attempt_count > 0 AND terminal_at IS NULL AND published_at IS NULL))
 THEN RAISE EXCEPTION 'Drain or reconcile relay recovery before rollback';
 END IF;
END $$;
ALTER TABLE netscript_command_outbox
 DROP CONSTRAINT command_outbox_recovery_v1,
 DROP COLUMN failure_count, DROP COLUMN recovery_count, DROP COLUMN parked_at,
 DROP COLUMN terminal_policy, DROP COLUMN notification_at, DROP COLUMN notification_attempts;
COMMIT;
