-- Additive migration: preserve all existing collections, accounts and settings.
CREATE TABLE parking_stays(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 reference_no TEXT NOT NULL UNIQUE,
 area_id INTEGER NOT NULL REFERENCES parking_areas(id),
 vehicle_type TEXT NOT NULL,
 identifier_type TEXT NOT NULL CHECK(identifier_type IN ('Plate','OtherID')),
 identifier TEXT NOT NULL, identifier_key TEXT NOT NULL,
 vehicle_notes TEXT NOT NULL DEFAULT '',
 checked_in_at TEXT NOT NULL, entry_staff_id INTEGER NOT NULL, entry_shift_id INTEGER NOT NULL,
 base_fee INTEGER NOT NULL CHECK(base_fee>0), interval_seconds INTEGER NOT NULL DEFAULT 10800 CHECK(interval_seconds>0),
 interval_fee INTEGER NOT NULL DEFAULT 500 CHECK(interval_fee>=0),
 status TEXT NOT NULL DEFAULT 'Parked' CHECK(status IN ('Parked','Paid')),
 checked_out_at TEXT, checkout_staff_id INTEGER, checkout_shift_id INTEGER,
 duration_seconds INTEGER, charged_intervals INTEGER, surcharge INTEGER, total INTEGER, payment INTEGER, change_amount INTEGER,
 collection_id INTEGER UNIQUE REFERENCES parking_collections(id),
 lost_ticket INTEGER NOT NULL DEFAULT 0 CHECK(lost_ticket IN (0,1)),
 checkin_request_key TEXT NOT NULL UNIQUE, checkout_request_key TEXT UNIQUE,
 last_action_key TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 CHECK(checked_out_at IS NULL OR checked_out_at>=checked_in_at)
);
CREATE UNIQUE INDEX parking_one_active_vehicle ON parking_stays(identifier_key) WHERE status='Parked';
CREATE INDEX parking_stays_area_status_time ON parking_stays(area_id,status,checked_in_at);
CREATE TABLE parking_stay_audit(
 id INTEGER PRIMARY KEY AUTOINCREMENT,stay_id INTEGER NOT NULL REFERENCES parking_stays(id),
 actor_id INTEGER NOT NULL,actor_name TEXT NOT NULL,action_name TEXT NOT NULL,details TEXT NOT NULL,created_at TEXT NOT NULL
);
CREATE INDEX parking_stay_audit_history ON parking_stay_audit(stay_id,id);

