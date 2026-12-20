-- Preserve byte-exact source records as well as their queryable JSON values.
-- Existing v1 inspections, snapshots and original image rows remain untouched.
CREATE TABLE legacy_files (
 source_root TEXT NOT NULL REFERENCES legacy_imports(source_root),
 relative_path TEXT NOT NULL CHECK(length(relative_path)>0),
 bytes BLOB NOT NULL,
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 PRIMARY KEY(source_root,relative_path)
) STRICT;
