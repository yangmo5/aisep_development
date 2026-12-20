-- A durable request identity is independent of generated record identifiers.
-- Domain writes and their exact HTTP outcome use the same SQLite transaction.
CREATE TABLE http_receipts (
 actor_id TEXT NOT NULL CHECK(length(actor_id) BETWEEN 1 AND 180),
 method TEXT NOT NULL CHECK(method IN ('POST','PUT','PATCH','DELETE')),
 route TEXT NOT NULL CHECK(length(route) BETWEEN 1 AND 2000),
 idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 1 AND 200),
 request_fingerprint TEXT NOT NULL CHECK(length(request_fingerprint)=64),
 response_json TEXT NOT NULL CHECK(json_valid(response_json) AND json_type(response_json,'$.status') IS 'integer' AND json_extract(response_json,'$.status') BETWEEN 200 AND 599 AND json_type(response_json,'$.body') IS NOT NULL),
 response_hash TEXT NOT NULL CHECK(length(response_hash)=64),
 result_json TEXT NOT NULL CHECK(json_valid(result_json)),
 result_hash TEXT NOT NULL CHECK(length(result_hash)=64),
 PRIMARY KEY(actor_id,method,route,idempotency_key)
) STRICT;
