"""Verify a local Octo snapshot and optionally fetch only absent original files."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import shutil
import threading

import requests

from .game_archive import download_raw, safe_name
from .progress import AssetProgress, size_text
from .publish import Progress


def objects(manifest):
    rows = {}
    for kind in ('assetBundleList', 'resourceList'):
        for item in manifest[kind]:
            if item.get('state') == 4:
                continue
            key = item['md5']
            safe_name(item['name'])
            if not re.fullmatch('[0-9a-f]{32}', key) or not isinstance(item['size'], int) or item['size'] < 0:
                raise ValueError('Invalid manifest entry')
            if key in rows and rows[key][1]['size'] != item['size']:
                raise ValueError('Inconsistent object length')
            rows.setdefault(key, (kind, item))
    return rows


def check(path, item):
    if path.is_symlink() or path.parent.is_symlink():
        raise ValueError('Unexpected symlink in media cache')
    if not path.exists():
        return False
    if path.stat().st_size != item['size']:
        raise ValueError('Length mismatch')
    digest = hashlib.md5()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    if digest.hexdigest() != item['md5']:
        raise ValueError('Checksum mismatch')
    return True


def sync(manifest, cache, *, fetch=False, workers=6, exclude=(), first=()):
    rows = objects(manifest)
    cache.mkdir(parents=True, exist_ok=True)
    local = threading.local()
    clients = []
    failures = {}
    missing = []
    existing = 0
    reserved = set(exclude)
    order = {name: i for i, name in enumerate(first)}
    targets = [row for key, row in rows.items() if key not in reserved]
    targets.sort(key=lambda pair: order.get(pair[1]['name'], len(order)))
    with AssetProgress(f"Assets: cache check r{manifest['revision']}", len(targets)) as progress:
        for kind, item in progress.track(targets):
            try:
                if check(cache / item['md5'] / 'source.bundle', item):
                    existing += 1
                else:
                    missing.append((kind, item))
            except (ValueError, OSError) as error:
                failures[item['name']] = str(error)
        need = sum(row['size'] for _, row in missing)
        progress.summary = 'all verified'
        if missing or failures:
            progress.summary = f"{existing} verified, {len(missing)} missing ({size_text(need)}), {len(failures)} invalid"
        if len(targets) < len(rows):
            progress.summary += f", {len(rows)-len(targets)} excluded"
    if not fetch or not missing:
        return failures, missing
    if shutil.disk_usage(cache).free < need:
        raise RuntimeError('Insufficient disk space for missing objects')

    def transfer(row):
        kind, item = row
        if not hasattr(local, 'session'):
            local.session = requests.Session()
            clients.append(local.session)
        try:
            download_raw(manifest, kind, item, cache, on_download=progress.transfer, session=local.session)
        except (RuntimeError, ValueError, OSError) as e:
            progress.finish('failed')
            return item, str(e)
        progress.finish('completed')
        return item, None

    try:
        with Progress('Assets: download', len(missing), mode='download') as progress, \
                ThreadPoolExecutor(max_workers=workers) as pool:
            for item, error in pool.map(transfer, missing):
                if error:
                    failures[item['name']] = error
    finally:
        for client in clients:
            client.close()
    return failures, []


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', nargs='?', type=Path, default=Path('.local/OctoManifest.json'))
    parser.add_argument('--cache', type=Path, default=Path('.local/media'))
    parser.add_argument('--fetch', action='store_true')
    parser.add_argument('--workers', type=int, default=6, choices=range(1, 17))
    parser.add_argument('--skip-in-progress', type=Path, help='JSON list of hashes being imported locally')
    parser.add_argument('--first', type=Path, help='JSON list of priority asset names')
    args = parser.parse_args()
    failures, missing = sync(json.loads(args.manifest.read_bytes()), args.cache,
                             fetch=args.fetch, workers=args.workers,
                             exclude=json.loads(args.skip_in_progress.read_bytes()) if args.skip_in_progress else (),
                             first=json.loads(args.first.read_bytes()) if args.first else ())
    for name, reason in list(failures.items())[:20]:
        print(name, reason)
    if missing or failures:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
