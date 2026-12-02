-- QR signs: printed codes and every scan of them.
--
-- A sign encodes https://redcreekoutdoors.com/q/<slug>. The public site Worker
-- (worker/qr.ts) looks the slug up here, logs the scan in qr_scans and sends
-- the person to dest. The Back Office (office/src/qr.ts) makes and edits codes
-- and reads the scans. Codes are never deleted, only disabled: the sign may
-- still be hanging at a feed store.

CREATE TABLE qr_codes (
  slug TEXT PRIMARY KEY,              -- what the sign encodes after /q/
  label TEXT NOT NULL,                -- what it's for, in plain words
  placed TEXT,                        -- where the sign hangs (internal only)
  dest TEXT NOT NULL,                 -- a path on the site or an https link
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT,
  updated_by TEXT
);

-- One row per scan. No IP address is stored. A phone sending Global Privacy
-- Control gets no postcode or coordinates either. Crawlers are kept with
-- bot = 1 and left out of every count.
CREATE TABLE qr_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,                -- ms since epoch
  slug TEXT NOT NULL,
  city TEXT,
  region TEXT,
  country TEXT,
  postal TEXT,
  lat REAL,
  lon REAL,
  org TEXT,                           -- the phone's network, e.g. a carrier
  device TEXT,
  bot INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX qr_scans_slug_ts ON qr_scans (slug, ts);
