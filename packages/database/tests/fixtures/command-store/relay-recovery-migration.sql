-- Apply as one transaction after acceptance migration. Stop old claimers and pruning first.
BEGIN;
LOCK TABLE netscript_command_outbox IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
 PERFORM acceptance_identity, accepted_at FROM netscript_command_outbox LIMIT 0;
 IF EXISTS (SELECT FROM netscript_command_outbox
   WHERE claim_until IS NOT NULL OR (attempt_count > 0 AND terminal_at IS NULL AND published_at IS NULL))
 THEN RAISE EXCEPTION 'Drain or reconcile old claims before enabling relay recovery';
 END IF;
END $$;

ALTER TABLE netscript_command_outbox
 ADD COLUMN failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
 ADD COLUMN recovery_count integer NOT NULL DEFAULT 0 CHECK (recovery_count >= 0),
 ADD COLUMN parked_at timestamptz(3),
 ADD COLUMN terminal_policy text,
 ADD COLUMN notification_at timestamptz(3),
 ADD COLUMN notification_attempts integer NOT NULL DEFAULT 0 CHECK (notification_attempts >= 0),
 ADD CONSTRAINT command_outbox_recovery_v1 CHECK (
  (parked_at IS NULL OR (claim_token IS NULL AND published_at IS NULL AND terminal_at IS NULL))
  AND (terminal_policy IS NULL) = (notification_at IS NULL)
  AND (terminal_policy IS NULL OR (terminal_at IS NOT NULL AND published_at IS NULL
    AND last_failure IS NOT NULL AND octet_length(terminal_policy) BETWEEN 1 AND 128))
 );
CREATE INDEX command_outbox_delivery_due ON netscript_command_outbox
 (greatest(available_at, claim_until), id)
 WHERE published_at IS NULL AND terminal_at IS NULL AND parked_at IS NULL;
CREATE INDEX command_outbox_notification_due ON netscript_command_outbox
 (terminal_policy, greatest(notification_at, claim_until), id)
 WHERE terminal_policy IS NOT NULL;
COMMIT;
