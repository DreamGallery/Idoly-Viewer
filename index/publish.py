"""Content-addressed R2 publication, with progress and an atomic final pointer."""
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from itertools import islice
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import re
import time
from urllib.parse import quote, urlsplit

from .build import save
from .progress import PeriodicProgress, elapsed, size_text
from .voice_snapshot import MAX_CACHED_BANK, published_voices
from .public_text import original_csv, original_story
from .r2_inventory import inventory_for, verification_prefixes


MEDIA_FIELDS = frozenset((
    'url', 'image', 'avatar', 'chatAvatar', 'poster', 'cover', 'coverThumb',
    'audio', 'signature', 'emblem', 'wordmark',
))


def public_media_base(value):
    value = value.strip().rstrip('/')
    if not value:
        return ''
    try:
        url = urlsplit(value)
        valid = (url.scheme == 'https' and url.hostname and url.username is None and url.password is None
                 and value == 'https://' + url.netloc)
        url.port  # Reject malformed ports before syncing or uploading anything.
    except ValueError:
        valid = False
    if not valid or any(c.isspace() or ord(c) < 32 for c in value) or '\\' in value:
        raise ValueError('IDOLY_R2_PUBLIC_BASE_URL must be an HTTPS origin without a path, credentials, query or fragment')
    return value


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024*1024), b''):
            result.update(chunk)
    return result.hexdigest()


def connect(env=os.environ):
    import boto3
    from botocore.config import Config
    required = ['IDOLY_R2_ENDPOINT','IDOLY_R2_BUCKET','AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY']
    if any(not env.get(k) for k in required):
        raise ValueError('Fill R2 endpoint, bucket and access credentials in the updater environment file')
    endpoint = env['IDOLY_R2_ENDPOINT']
    if not endpoint.startswith('https://'):
        raise ValueError('R2 endpoint must use HTTPS')
    prefix = env.get('IDOLY_R2_PREFIX','idoly-v1')
    if not re.fullmatch(r'[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*',prefix):
        raise ValueError('R2 requires a dedicated, safe prefix')
    client = boto3.client('s3', endpoint_url=endpoint, region_name='auto',
        aws_access_key_id=env['AWS_ACCESS_KEY_ID'], aws_secret_access_key=env['AWS_SECRET_ACCESS_KEY'],
        config=Config(retries={'max_attempts':5,'mode':'standard'},
                      request_checksum_calculation='when_required',response_checksum_validation='when_required'))
    return client, env['IDOLY_R2_BUCKET'], prefix


def read_current(s3, bucket, prefix):
    from botocore.exceptions import ClientError
    try:
        response = s3.get_object(Bucket=bucket, Key=prefix+'/current.json')
    except ClientError as error:
        if error.response['Error']['Code'] in ('NoSuchKey','404'):
            return None, None
        raise
    value = json.loads(response['Body'].read())
    if not re.fullmatch('[A-Za-z0-9_-]+', value.get('release','')):
        raise ValueError('Invalid remote publication pointer')
    return value, response['ETag']


class Progress(PeriodicProgress):
    """Count finished files and transferred bytes separately, including retries."""
    interval = 30

    def __init__(self, label, total, *, mode='upload'):
        super().__init__(label, total)
        self.mode = mode
        self.uploaded = self.skipped = self.failed = self.bytes = 0
        self.completed = self.cached = 0

    def transfer(self, amount):
        with self.lock:
            self.bytes += amount

    def finish(self, status):
        with self.lock:
            self.done += 1
            setattr(self, status, getattr(self, status) + 1)

    def fields(self, state):
        if state == 'failed':
            yield 'failed'
        elif not self.total:
            return
        unit = 'file' if self.total == 1 else 'files'
        yield f'{self.done}/{self.total} {unit}'
        if self.mode == 'download':
            yield f'completed={self.completed} cached={self.cached} failed={self.failed}'
            yield 'downloaded=' + size_text(self.bytes)
        else:
            yield f'uploaded={self.uploaded} skipped={self.skipped} failed={self.failed}'
            yield 'transferred=' + size_text(self.bytes)


def snapshot_plan(stage, *, public_base='', prefix='idoly-v1'):
    public_base = public_media_base(public_base)
    if not re.fullmatch(r'[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*', prefix):
        raise ValueError('Invalid public resource prefix')
    files, jobs = {}, {}
    paths, media_urls = [], {}
    scanned = 0
    started = last_log = time.monotonic()
    def progress():
        nonlocal scanned, last_log
        scanned += 1
        now = time.monotonic()
        if now - last_log >= 60 or scanned == len(paths):
            print(f'R2: website files | {scanned}/{len(paths)} | elapsed {elapsed(now - started)}', flush=True)
            last_log = now
    for folder in ('web','story','adv','media'):
        for path in sorted((stage/folder).rglob('*')):
            if path.is_symlink():
                raise ValueError('Snapshot may not contain symbolic links')
            if not path.is_file(): continue
            relative = path.relative_to(stage).as_posix()
            if '\\' in relative or any(ord(c)<32 for c in relative):
                raise ValueError('Invalid snapshot filename')
            if relative.startswith('web/catalog/replay/') or re.fullmatch(r'media/voice/sud_vo_.*', relative):
                raise ValueError('Refusing an unindexed replay file or per-line voice')
            category = 'media' if folder=='media' or relative.startswith('web/images/') else 'text'
            paths.append((path, relative, category))
    # Media hashes do not depend on the index. Resolve them before serializing
    # JSON, so direct URLs and their enclosing text hashes stay immutable.
    for path, relative, category in paths:
        if category == 'media':
            sha = digest(path)
            filename = path.name
            if path.suffix == '.bank':
                if not re.fullmatch(r'media/voice/[a-f0-9]{32}\.bank', relative):
                    raise ValueError('Unexpected voice bank path')
                # R2 custom domains cache .bin by default. Keep the original bank
                # bytes and reserve the large variant for uncached Range reads.
                filename = 'voice.bin' if path.stat().st_size <= MAX_CACHED_BANK else 'voice-large.bin'
            key = f'{category}/{sha}/{filename}'
            files[relative] = key
            jobs[key] = (path,sha)
            logical_url = '/' + relative.removeprefix('web/') if relative.startswith('web/') else '/api/' + relative
            media_urls[logical_url] = (public_base + '/' + prefix if public_base else '') + '/' + quote(key, safe='/')
            progress()

    from .replay_snapshot import publication
    base = public_base + '/' + prefix if public_base else ''
    media_urls.update(published_voices(stage, files, base))
    replay = publication(stage, base, media_urls, files, jobs)

    def rewrite(value, field=''):
        if isinstance(value, list):
            return [rewrite(item, field) for item in value]
        if isinstance(value, dict):
            return {key: rewrite(item, key) for key, item in value.items()}
        if isinstance(value, str) and value.startswith(('/api/media/', '/images/')) and field != 'text':
            target = media_urls.get(value)
            if target is not None:
                return target
            if value.startswith('/api/media/voice/sud_vo_') and value.endswith('.ogg'):
                raise ValueError(f'Unresolved voice in {relative}: {value}')
            # Restrict checks to resource fields. Story dialogue and external
            # links are not part of the updater's local media inventory.
            if field in MEDIA_FIELDS or field.endswith(('Url', '_url')):
                raise ValueError(f'Unresolved media in {relative} ({field}): {value}')
        return value

    for path, relative, category in paths:
        if category == 'media':
            continue
        body = None
        if relative.startswith('story/'):
            if path.suffix != '.csv':
                raise ValueError('Only original CSV belongs in the public story directory')
            body = original_csv(path.read_bytes().decode('utf-8-sig')).encode()
        elif relative.startswith('web/') and path.suffix == '.json':
            value = json.loads(path.read_bytes())
            if replay and relative in ('web/data/catalog.json', 'web/data/roster.json'):
                value['replay'] = {'schema': 1}
            if relative == 'web/data/catalog.json':
                value['filterImages'] = {url:target for url,target in media_urls.items()
                                         if url.startswith(('/images/groups/', '/images/characters/chibi/', '/images/card-filters/'))}
            if relative.startswith('web/data/stories/'):
                value = original_story(value)
            if relative.startswith('web/catalog/') and '/chapters/' in relative:
                value['label'] = '原文'
            body = json.dumps(rewrite(value), ensure_ascii=False, separators=(',', ':')).encode()
        if body is not None:
            # Never rewrite an input file: snapshots may share hard links with
            # the extraction cache or a retained release.
            path = stage/'public-export'/relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
        sha = hashlib.sha256(body).hexdigest() if body is not None else digest(path)
        key = f'text/{sha}/{path.name}'
        files[relative] = key
        jobs[key] = (path, sha)
        progress()
    # More than 100k voice clips: a flat map can exhaust a small Worker isolate.
    shards={}
    for logical,key in files.items():
        shard=hashlib.sha256(logical.encode()).hexdigest()[:2]
        shards.setdefault(shard,{})[logical]=key
    for shard,entries in shards.items():save(stage/'maps'/(shard+'.json'),{'files':entries})
    save(stage/'file-map.json', {'schema_version':1,'text_policy':'original-only','files':{},'shards':{
        shard:f'releases/{stage.name}/maps/{shard}.json' for shard in sorted(shards)}})
    return files,jobs


_CONTENT_TYPES = {
    '.bank': 'application/octet-stream',
    '.webp': 'image/webp',
    '.wasm': 'application/wasm',
    '.js': 'text/javascript; charset=utf-8',
    '.flac': 'audio/flac',
    '.csv': 'text/csv; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
}


def _upload_args(path, key, sha):
    mime = _CONTENT_TYPES.get(path.suffix) or mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
    if path.name.endswith('.tar.gz'):
        mime = 'application/gzip'
    cache_control = 'no-store' if key.startswith('downloads/') else 'public, max-age=31536000, immutable'
    compressed = re.fullmatch(r'(?:text|media)/[a-f0-9]{64}/replay\.(\w+)\.gz', key)
    if compressed or path.suffix == '.bank':
        cache_control += ', no-transform'
    args = {'ContentType': mime, 'CacheControl': cache_control, 'Metadata': {'sha256': sha}}
    if compressed:
        args['ContentEncoding'] = 'gzip'
        args['ContentType'] = {'js': 'text/javascript; charset=utf-8', 'wasm': 'application/wasm',
                               'json': 'application/json; charset=utf-8', 'ktx': 'image/ktx'}.get(
                                   compressed[1], 'application/octet-stream')
    return args


def _batch_transfer(s3, workers):
    from boto3.s3.transfer import S3Transfer, TransferConfig

    # Client.upload_file creates a new transfer manager per file. Share one
    # request pool across PutObject, multipart setup, parts and completion.
    config = TransferConfig(max_concurrency=workers, preferred_transfer_client='classic')
    return S3Transfer(client=s3, config=config)


def upload_batch(s3, bucket, prefix, jobs, label, workers=4, inventory=None):
    # Only ListObjectsV2 pagination; never one HEAD request per file. Hash keys
    # are immutable and owned by this publisher; size detects truncated objects.
    if not jobs:
        return
    existing = inventory if inventory is not None else inventory_for(s3, bucket, prefix, jobs, workers=workers)
    pending = {}
    with Progress(label, len(jobs)) as progress:
        for key, (path, sha) in jobs.items():
            if key not in existing:
                pending[key] = (path, sha)
            elif existing[key] == path.stat().st_size:
                progress.finish('skipped')
            else:
                progress.finish('failed')
                raise ValueError('R2 immutable object size conflict: ' + key)
        if not pending:
            return

        def upload(key):
            path, sha = pending[key]
            try:
                transfer.upload_file(str(path), bucket, prefix + '/' + key,
                                     extra_args=_upload_args(path, key, sha), callback=progress.transfer)
            except Exception:
                progress.finish('failed')
                raise
            progress.finish('uploaded')

        # Each caller waits for one file. Keep the queue bounded so a failed
        # upload drains only the other active files, not the entire snapshot.
        with _batch_transfer(s3, workers) as transfer, ThreadPoolExecutor(max_workers=workers) as callers:
            keys = iter(pending)
            active = {callers.submit(upload, key) for key in islice(keys, workers)}
            while active:
                done, active = wait(active, return_when=FIRST_COMPLETED)
                for future in done:
                    future.result()
                active.update(callers.submit(upload, key) for key in islice(keys, len(done)))

    checked = inventory_for(s3, bucket, prefix, pending, workers=workers,
                            prefixes=verification_prefixes(pending, existing), phase='verification')
    for key, (path, _) in pending.items():
        if checked.get(key) != path.stat().st_size:
            raise ValueError('R2 upload size verification failed: ' + key)


def publish(s3,bucket,prefix,stage,versions,expected_etag,download_root,workers=4,*,public_base=''):
    release=stage.name
    if not re.fullmatch('[A-Za-z0-9_-]+',release): raise ValueError('Invalid release ID')
    print('R2: hashing local snapshot before upload',flush=True)
    _,jobs=snapshot_plan(stage,public_base=public_base,prefix=prefix)
    print('R2: original-only text; media '+('uses the configured public origin' if public_base else 'uses same-origin content hashes'),flush=True)
    upload_batch(s3,bucket,prefix,jobs,'R2: resources and text',workers)
    archives={}
    for item in versions['versions']:
        name=item['filename']
        if not re.fullmatch(r'idoly-resources-r\d+-[a-f0-9]{12}\.tar\.gz',name): raise ValueError('Invalid archive name')
        path=download_root/name
        if digest(path)!=item['sha256'] or path.stat().st_size!=item['bytes']: raise ValueError('Archive checksum mismatch')
        archives['downloads/'+name]=(path,item['sha256'])
    upload_batch(s3,bucket,prefix,archives,'R2: incremental archives',min(workers,2))
    maps={f'releases/{release}/maps/{path.name}':(path,digest(path)) for path in (stage/'maps').glob('*.json')}
    upload_batch(s3,bucket,prefix,maps,'R2: map shards',workers)
    mapping=stage/'file-map.json'
    upload_batch(s3,bucket,prefix,{f'releases/{release}/file-map.json':(mapping,digest(mapping))},'R2: release map',1)
    pointer={'schema_version':1,'text_policy':'original-only','release':release,'published_at':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'versions':versions}
    # Compare-and-swap also protects first publication against another updater.
    condition={'IfMatch':expected_etag} if expected_etag else {'IfNoneMatch':'*'}
    print('R2: all objects verified; switching current.json',flush=True)
    s3.put_object(Bucket=bucket,Key=prefix+'/current.json',Body=json.dumps(pointer).encode(),
                  ContentType='application/json',CacheControl='no-store',**condition)
    print('R2: publication complete '+release,flush=True)
    return pointer
