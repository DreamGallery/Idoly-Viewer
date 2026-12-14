"""Read complete or split Unity assets from a supplied base APK."""


def read_asset(archive, key):
    path = 'assets/bin/Data/' + key
    if path in archive.NameToInfo:
        return archive.read(path)
    prefix = path + '.split'
    parts = [name for name in archive.namelist() if name.startswith(prefix)]
    ordered = [prefix + str(i) for i in range(len(parts))]
    if not parts or set(parts) != set(ordered):
        raise ValueError(f'Missing or incomplete asset {key}')
    return b''.join(archive.read(name) for name in ordered)
