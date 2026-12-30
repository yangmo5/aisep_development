"""Copy a stopped seed into a new directory and verify both sides.

This intentionally refuses SQLite sidecars and links. Never point it at a
running database; its checks detect changes during the copy, not idle writers.
"""
from pathlib import Path
import hashlib
import json
import os
import shutil
import sqlite3
import sys


def excluded(name):
    n = name.lower()
    return (n in {'.env', '.npmrc', '.netrc', '.anonymous-user-id', 'node_modules', '.git',
                  'credentials', 'secrets', 'credentials.json', 'secrets.json',
                  'password.txt', 'token.txt', 'id_rsa', 'id_ed25519', '.cache', '.vite'}
            or n.startswith('.env.') or n.endswith(('.pem', '.p12', '.pfx', '.key')))


def digest(file):
    h = hashlib.sha256()
    with file.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def inventory(root):
    result = {}
    for folder, dirs, names in os.walk(root, followlinks=False):
        folder = Path(folder)
        for name in dirs + names:
            if (folder / name).is_symlink():
                raise RuntimeError('A link was found; copy refused.')
        dirs[:] = [name for name in dirs if not excluded(name)]
        for name in names:
            if excluded(name):
                continue
            if name.lower().endswith(('-wal', '-shm', '-journal')):
                raise RuntimeError('SQLite sidecar found; stop the writer before copying.')
            item = folder / name
            if not item.is_file():
                raise RuntimeError('Non-regular file found; copy refused.')
            stat = item.stat()
            result[str(item.relative_to(root))] = (stat.st_size, stat.st_mtime_ns, digest(item))
    return result


def clone(source, target):
    source, target = source.resolve(strict=True), target.resolve()
    if not source.is_dir() or target.exists():
        raise RuntimeError('Source must be a directory and destination must be new.')
    if source == target or source in target.parents or target in source.parents:
        raise RuntimeError('Source and destination must not overlap.')
    before = inventory(source)
    target.mkdir(parents=True, exist_ok=False)
    for rel in before:
        output = target / rel
        output.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / rel, output)
    if inventory(source) != before:
        raise RuntimeError('Source changed during copy; destination is not usable.')
    for rel, (_, _, expected) in before.items():
        if digest(target / rel) != expected:
            raise RuntimeError('Copied bytes differ; destination is not usable.')
    count = 0
    for rel in before:
        if rel.lower().endswith(('.db', '.sqlite', '.sqlite3')):
            database = target / rel
            connection = sqlite3.connect(database.as_uri() + '?mode=ro', uri=True, timeout=5)
            try:
                if connection.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
                    raise RuntimeError('SQLite integrity check failed.')
            finally:
                connection.close()
            count += 1
    return {'files': len(before), 'sqlite_databases': count,
            'source_stable': True, 'copied_bytes_equal': True,
            'sqlite_sidecars': 0, 'sqlite_integrity': 'ok'}


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: python clone-seed.py SOURCE NEW_DESTINATION')
    try:
        print(json.dumps(clone(Path(sys.argv[1]), Path(sys.argv[2]))))
    except Exception as error:
        raise SystemExit('Copy stopped: ' + str(error))
