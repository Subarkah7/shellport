-- Paket awal (docs/SYNC-PLAN.md › M14). Harga & batas bisa diubah admin kapan saja.
-- Gratis: semua fitur lokal, tanpa sync. Pro: sync antar perangkat, trial 14 hari.
INSERT INTO plans (code, name, sync_enabled, max_devices, max_hosts, max_keys, max_snippets, max_forwards, trial_days, price_cents, currency, interval)
VALUES
  ('free', 'Gratis', false, NULL, NULL, NULL, NULL, NULL, NULL, 0, 'IDR', NULL),
  ('pro', 'Pro', true, 5, 500, 100, 500, 100, 14, 0, 'IDR', 'month')
ON CONFLICT (code) DO NOTHING;
