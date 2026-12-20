CREATE TABLE inspections (
 inspection_id TEXT PRIMARY KEY,
 device_id TEXT NOT NULL CHECK(length(device_id) BETWEEN 1 AND 180),
 created_at TEXT NOT NULL,
 metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json) AND json_type(metadata_json,'$.inspectionId') IS 'text' AND json_extract(metadata_json,'$.inspectionId')=inspection_id AND json_type(metadata_json,'$.deviceId') IS 'text' AND json_extract(metadata_json,'$.deviceId')=device_id),
 metadata_hash TEXT NOT NULL CHECK(length(metadata_hash)=64),
 UNIQUE(inspection_id,device_id)
) STRICT;
CREATE TABLE review_snapshots (
 inspection_id TEXT NOT NULL REFERENCES inspections(inspection_id),
 revision INTEGER NOT NULL CHECK(revision>=0),
 state_json TEXT NOT NULL CHECK(json_valid(state_json) AND json_type(state_json,'$.inspectionId') IS 'text' AND json_extract(state_json,'$.inspectionId')=inspection_id AND json_type(state_json,'$.revision') IS 'integer' AND json_extract(state_json,'$.revision')=revision),
 state_hash TEXT NOT NULL CHECK(length(state_hash)=64),
 PRIMARY KEY(inspection_id,revision)
) STRICT;
CREATE TABLE review_heads (
 inspection_id TEXT PRIMARY KEY REFERENCES inspections(inspection_id),
 revision INTEGER NOT NULL CHECK(revision>=0),
 FOREIGN KEY(inspection_id,revision) REFERENCES review_snapshots(inspection_id,revision)
) STRICT;
CREATE TRIGGER review_heads_monotonic BEFORE UPDATE ON review_heads
 WHEN NEW.inspection_id<>OLD.inspection_id OR NEW.revision<=OLD.revision
 BEGIN SELECT RAISE(ABORT,'review head must advance'); END;
CREATE TABLE artifacts (
 inspection_id TEXT NOT NULL REFERENCES inspections(inspection_id),
 kind TEXT NOT NULL CHECK(kind IN ('evidence','evidence_outcome','image','image_outcome','assessment_attempt','note','grade','grade_failure','report','observation_archive')),
 artifact_id TEXT NOT NULL CHECK(length(artifact_id) BETWEEN 1 AND 512),
 value_json TEXT NOT NULL CHECK(json_valid(value_json)),
 value_hash TEXT NOT NULL CHECK(length(value_hash)=64),
 PRIMARY KEY(inspection_id,kind,artifact_id)
) STRICT;
CREATE TABLE originals (
 inspection_id TEXT NOT NULL REFERENCES inspections(inspection_id),
 image_id TEXT NOT NULL,
 name TEXT NOT NULL,
 mime_type TEXT NOT NULL CHECK(mime_type IN ('image/png','image/jpeg','image/webp','image/gif')),
 bytes BLOB NOT NULL CHECK(length(bytes)>0 AND length(bytes)<=20971520),
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 PRIMARY KEY(inspection_id,image_id)
) STRICT;
CREATE TABLE batches (
 batch_id TEXT PRIMARY KEY,
 created_at TEXT NOT NULL,
 record_json TEXT NOT NULL CHECK(json_valid(record_json) AND json_type(record_json,'$.batchId') IS 'text' AND json_extract(record_json,'$.batchId')=batch_id),
 record_hash TEXT NOT NULL CHECK(length(record_hash)=64)
) STRICT;
CREATE TABLE batch_members (
 batch_id TEXT NOT NULL REFERENCES batches(batch_id),
 member_id TEXT NOT NULL,
 inspection_id TEXT NOT NULL REFERENCES inspections(inspection_id),
 device_id TEXT NOT NULL,
 ordinal INTEGER NOT NULL CHECK(ordinal>=0),
 PRIMARY KEY(batch_id,member_id),
 UNIQUE(batch_id,inspection_id),
 UNIQUE(batch_id,ordinal),
 FOREIGN KEY(inspection_id,device_id) REFERENCES inspections(inspection_id,device_id)
) STRICT;
CREATE TABLE request_receipts (
 inspection_id TEXT NOT NULL REFERENCES inspections(inspection_id),
 operation_id TEXT NOT NULL,
 request_hash TEXT NOT NULL CHECK(length(request_hash)=64),
 result_revision INTEGER NOT NULL,
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 result_hash TEXT NOT NULL CHECK(length(result_hash)=64),
 PRIMARY KEY(inspection_id,operation_id),
 FOREIGN KEY(inspection_id,result_revision) REFERENCES review_snapshots(inspection_id,revision)
) STRICT;
CREATE TABLE legacy_imports (
 source_root TEXT PRIMARY KEY,
 manifest_hash TEXT NOT NULL CHECK(length(manifest_hash)=64),
 summary_json TEXT NOT NULL CHECK(json_valid(summary_json))
) STRICT;
CREATE INDEX artifacts_by_kind ON artifacts(kind,inspection_id);
CREATE INDEX members_by_inspection ON batch_members(inspection_id);
