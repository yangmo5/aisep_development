import importlib.util
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('clone_seed', Path(__file__).with_name('clone-seed.py'))
clone_seed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(clone_seed)


class CloneSeedTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / 'seed'
        self.source.mkdir()
        with closing(sqlite3.connect(self.source / 'data.sqlite')) as database:
            with database:
                database.execute('CREATE TABLE value (number INTEGER)')
                database.execute('INSERT INTO value VALUES (7)')
        (self.source / 'data.txt').write_text('original', encoding='utf8')
        (self.source / 'token.txt').write_text('synthetic test value', encoding='utf8')
        self.target = self.root / 'copy'

    def test_checked_copy_omits_protected_names(self):
        result = clone_seed.clone(self.source, self.target)
        self.assertEqual(result['files'], 2)
        self.assertEqual(result['sqlite_databases'], 1)
        self.assertTrue(result['source_stable'] and result['copied_bytes_equal'])
        self.assertFalse((self.target / 'token.txt').exists())

    def test_sidecar_and_existing_target_stop_without_overwrite(self):
        (self.source / 'data.sqlite-wal').write_bytes(b'synthetic')
        with self.assertRaisesRegex(RuntimeError, 'sidecar'):
            clone_seed.clone(self.source, self.target)
        self.assertFalse(self.target.exists())
        (self.source / 'data.sqlite-wal').unlink()
        self.target.mkdir()
        marker = self.target / 'keep.txt'
        marker.write_text('keep', encoding='utf8')
        with self.assertRaisesRegex(RuntimeError, 'destination must be new'):
            clone_seed.clone(self.source, self.target)
        self.assertEqual(marker.read_text(encoding='utf8'), 'keep')

    def test_source_change_during_copy_is_rejected(self):
        original = clone_seed.shutil.copyfile
        changed = False

        def copy_then_change(source, target):
            nonlocal changed
            original(source, target)
            if not changed:
                (self.source / 'data.txt').write_text('changed', encoding='utf8')
                changed = True

        with patch.object(clone_seed.shutil, 'copyfile', side_effect=copy_then_change):
            with self.assertRaisesRegex(RuntimeError, 'Source changed'):
                clone_seed.clone(self.source, self.target)


if __name__ == '__main__':
    unittest.main()
