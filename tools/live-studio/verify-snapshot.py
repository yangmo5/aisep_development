import argparse
import json
import pathlib
import re
import sqlite3

parser = argparse.ArgumentParser()
parser.add_argument("--root", required=True, type=pathlib.Path)
args = parser.parse_args()
root = args.root.resolve()
snapshot = root.parent / "snapshot"
cases = json.loads((root / "verification-cases.json").read_text(encoding="utf-8"))["projects"]
paths = {}
for case in cases:
    project = case["id"]
    if not re.fullmatch(r"p_\d{8}_[a-f0-9]{6}", project):
        raise ValueError("Invalid project identifier")
    paths[case["label"]] = pathlib.Path("studio") / "projects" / project / "kernel" / "working.sqlite"
paths["native"] = pathlib.Path("native-app/data/app.sqlite")
paths["harness"] = pathlib.Path("harness-app/data/app.sqlite")


def read_database(file, immutable):
    if not immutable and any(pathlib.Path(str(file) + suffix).exists() for suffix in ("-wal", "-shm", "-journal")):
        raise RuntimeError("A live SQLite journal exists; retry after a safe stop.")
    uri = file.as_uri() + "?mode=ro" + ("&immutable=1" if immutable else "")
    db = sqlite3.connect(uri, uri=True)
    try:
        names = [r[0] for r in db.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND substr(name,1,1) <> '_' AND name NOT LIKE 'sqlite_%'")]
        result = {}
        for name in names:
            if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", name):
                raise ValueError("Unexpected table name")
            result[name] = db.execute('SELECT * FROM "' + name + '" ORDER BY _id').fetchall()
        has_accounts = db.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='_accounts'").fetchone()[0]
        accounts = set(db.execute("SELECT login,actor FROM _accounts").fetchall()) if has_accounts else set()
        return result, accounts
    finally:
        db.close()


for label, relative in paths.items():
    before, old_accounts = read_database(snapshot / relative, True)
    after, accounts = read_database(root / "data" / relative, False)
    if before != after or not old_accounts.issubset(accounts):
        raise RuntimeError(label + ": snapshot data or existing accounts differ.")
    print(label + ": snapshot business data and existing account identities preserved.")
print("Snapshot comparison: %d/%d." % (len(paths), len(paths)))
