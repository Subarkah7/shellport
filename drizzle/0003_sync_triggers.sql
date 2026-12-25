-- Sync outbox (M11, docs/SYNC-PLAN.md): setiap perubahan entitas yang di-sync tercatat di
-- sync_changes dan updated_at diperbarui (epoch ms). Entitas yang sedang diterapkan engine dari
-- server (baris di sync_applying) tidak dicatat; efek turunannya (cascade/SET NULL) tetap dicatat.
-- last_connected_at & pending_refs sengaja tidak memicu (data khusus perangkat).
UPDATE `groups` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE updated_at = 0;
--> statement-breakpoint
CREATE TRIGGER sync_groups_ai AFTER INSERT ON `groups` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'group' AND entity_key = NEW.id)
BEGIN
  UPDATE `groups` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = 0;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('group', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_groups_au AFTER UPDATE OF name, parent_id, sort_order, color ON `groups` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'group' AND entity_key = NEW.id)
BEGIN
  UPDATE `groups` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = OLD.updated_at;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('group', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_groups_ad AFTER DELETE ON `groups` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'group' AND entity_key = OLD.id)
BEGIN
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('group', OLD.id, 'delete', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
UPDATE `ssh_keys` SET updated_at = created_at WHERE updated_at = 0;
--> statement-breakpoint
CREATE TRIGGER sync_ssh_keys_ai AFTER INSERT ON `ssh_keys` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'key' AND entity_key = NEW.id)
BEGIN
  UPDATE `ssh_keys` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = 0;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('key', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_ssh_keys_au AFTER UPDATE OF label, type, public_key, fingerprint, private_key_enc, passphrase_enc, sync_enabled ON `ssh_keys` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'key' AND entity_key = NEW.id)
BEGIN
  UPDATE `ssh_keys` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = OLD.updated_at;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('key', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_ssh_keys_ad AFTER DELETE ON `ssh_keys` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'key' AND entity_key = OLD.id)
BEGIN
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('key', OLD.id, 'delete', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_hosts_ai AFTER INSERT ON `hosts` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'host' AND entity_key = NEW.id)
BEGIN
  UPDATE `hosts` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = 0;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('host', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_hosts_au AFTER UPDATE OF group_id, label, hostname, port, username, auth_type, password_enc, key_id, jump_host_id, tags, color ON `hosts` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'host' AND entity_key = NEW.id)
BEGIN
  UPDATE `hosts` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = OLD.updated_at;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('host', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_hosts_ad AFTER DELETE ON `hosts` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'host' AND entity_key = OLD.id)
BEGIN
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('host', OLD.id, 'delete', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
UPDATE `known_hosts` SET updated_at = first_seen_at WHERE updated_at = 0;
--> statement-breakpoint
CREATE TRIGGER sync_known_hosts_ai AFTER INSERT ON `known_hosts` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'knownHost' AND entity_key = NEW.hostname || ':' || NEW.port || ':' || NEW.key_type)
BEGIN
  UPDATE `known_hosts` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = 0;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('knownHost', NEW.hostname || ':' || NEW.port || ':' || NEW.key_type, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_known_hosts_au AFTER UPDATE OF hostname, port, key_type, fingerprint_sha256 ON `known_hosts` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'knownHost' AND entity_key = NEW.hostname || ':' || NEW.port || ':' || NEW.key_type)
BEGIN
  UPDATE `known_hosts` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = OLD.updated_at;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at)
    SELECT 'knownHost', OLD.hostname || ':' || OLD.port || ':' || OLD.key_type, 'delete', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE OLD.hostname || ':' || OLD.port || ':' || OLD.key_type <> NEW.hostname || ':' || NEW.port || ':' || NEW.key_type
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('knownHost', NEW.hostname || ':' || NEW.port || ':' || NEW.key_type, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_known_hosts_ad AFTER DELETE ON `known_hosts` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'knownHost' AND entity_key = OLD.hostname || ':' || OLD.port || ':' || OLD.key_type)
BEGIN
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('knownHost', OLD.hostname || ':' || OLD.port || ':' || OLD.key_type, 'delete', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
UPDATE `port_forwards` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE updated_at = 0;
--> statement-breakpoint
CREATE TRIGGER sync_port_forwards_ai AFTER INSERT ON `port_forwards` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'forward' AND entity_key = NEW.id)
BEGIN
  UPDATE `port_forwards` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = 0;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('forward', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_port_forwards_au AFTER UPDATE OF host_id, label, type, bind_address, bind_port, dest_host, dest_port ON `port_forwards` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'forward' AND entity_key = NEW.id)
BEGIN
  UPDATE `port_forwards` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = OLD.updated_at;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('forward', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_port_forwards_ad AFTER DELETE ON `port_forwards` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'forward' AND entity_key = OLD.id)
BEGIN
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('forward', OLD.id, 'delete', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
UPDATE `snippets` SET updated_at = created_at WHERE updated_at = 0;
--> statement-breakpoint
CREATE TRIGGER sync_snippets_ai AFTER INSERT ON `snippets` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'snippet' AND entity_key = NEW.id)
BEGIN
  UPDATE `snippets` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = 0;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('snippet', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_snippets_au AFTER UPDATE OF label, command, tags ON `snippets` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'snippet' AND entity_key = NEW.id)
BEGIN
  UPDATE `snippets` SET updated_at = CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER) WHERE rowid = NEW.rowid AND NEW.updated_at = OLD.updated_at;
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('snippet', NEW.id, 'upsert', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
CREATE TRIGGER sync_snippets_ad AFTER DELETE ON `snippets` WHEN NOT EXISTS (SELECT 1 FROM sync_applying WHERE entity_type = 'snippet' AND entity_key = OLD.id)
BEGIN
  INSERT INTO sync_changes (entity_type, entity_key, op, changed_at) VALUES ('snippet', OLD.id, 'delete', CAST(ROUND((julianday('now') - 2440587.5) * 86400000) AS INTEGER))
    ON CONFLICT (entity_type, entity_key) DO UPDATE SET op = excluded.op, changed_at = excluded.changed_at;
END;
--> statement-breakpoint
INSERT INTO sync_state (id, cursor) VALUES (1, 0) ON CONFLICT DO NOTHING;
