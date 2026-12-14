"""Match supplemental clips to a known story, without assigning new episode numbers."""

# The introduction to these two releases already has an editable CSV. Keep the
# document, but file it with its route instead of an unrelated same-month event.
LOVE_INTROS = {
    'adv_event_2305_02_01': 'adv_love_2305_01_01',
    'adv_event_2505_01_01': 'adv_love_2505_01_01',
}


def placements():
    # Script families verified against the film's title card and cast. The
    # master loveId can differ from the release month, notably for サキュまほ.
    for release, name in (('2305_02', '一ノ瀬怜編'), ('2311_02', '伊吹渚編'),
                          ('2405_02', '早坂芽衣編'), ('2411_02', '鈴村優編'),
                          ('2505_01', 'サキュまほ'), ('2603_02', '神崎莉央編')):
        first = 'adv_love_' + release[:4] + '_01_01'
        prefix = 'adv_event_' + release
        if prefix + '_01' not in LOVE_INTROS:
            yield prefix + '_01', first, 'first', name + ' · 予告'
        yield prefix + '_02', first, 'last', name + ' · エンディング'

    # The 03 scripts play recordings of the 02 episodes. The third episode
    # has two editable halves and a LIVE between them. Do not interrupt it.
    for n in range(1, 6):
        anchor = f'adv_event_2404_02_{n:02}' + ('_02' if n == 3 else '')
        yield f'adv_event_2404_03_{n:02}', anchor, 'after', f'魚見プロ · 第{n}話 映像版'

    # Companion footage. Resolve reissues through the indexed story rather
    # than a dated group name, which can change between releases.
    yield 'adv_event_2406_03_02', 'adv_event_2406_03_01', 'last', '星空編 · 新章予告'
    yield 'adv_event_2410_02_01', 'adv_hbd_04_mna', 'last', '長瀬麻奈 · 誕生日記念映像'
    yield 'adv_event_2507_02_01', 'adv_event_2507_01_01', 'first', '貫く絶対勝利 · 予告'
    yield 'adv_event_2508_02_01', 'adv_event_2508_01_05', 'last', 'The ⅢX · Bittersweet Echo'
    yield 'adv_event_2606_04_01', 'adv_event_2606_01_05_02', 'last', 'The AiLE · Gratitude'


def add_supplements(links, films, directory):
    groups = {g['id']: g for g in links['groups']}
    claimed = {f['id']: f['group'] for f in links['episodes']}
    pending = {f['id']: f for f in films if f['id'] not in claimed}
    for key, anchor, position, title in placements():
        if key not in pending:
            continue
        entry = directory['stories'].get(anchor, {})
        owner = claimed.get(anchor) or entry.get('group')
        parent = ('event:love' if anchor.startswith('adv_love_') else
                  'hbd:mna' if anchor.startswith('adv_hbd_') else 'event:normal')
        if owner not in groups:
            node = directory['nodes'].get(owner)
            if (not node or not entry.get('indexVisible') or node['parent'] != parent
                    or anchor not in node['stories']):
                continue
            members = list(node['stories'])
            if anchor.startswith('adv_event_'):
                members.sort()  # Keep numbered parts together even in a nested CSV folder.
            groups[owner] = dict(id=owner, label=node['label'], parent=parent,
                                 sortTime=node.get('sortTime'), stories=members)
            links['groups'].append(groups[owner])
        members = groups[owner]['stories']
        if groups[owner].get('parent', 'event:normal') != parent or anchor not in members or key in members:
            continue
        index = 0 if position == 'first' else len(members) if position == 'last' else members.index(anchor) + 1
        members.insert(index, key)
        film = dict(pending.pop(key), title=title, group=owner)
        if anchor.startswith('adv_love_'):
            film['opening'] = anchor
        links['episodes'].append(film)
    # These video intros retain a CSV, so the editor must resolve the same
    # portrait opening as the textless clips without duplicating their entries.
    for intro, first in LOVE_INTROS.items():
        entry = directory['stories'].get(intro, {})
        owner = entry.get('group')
        if (entry.get('indexVisible') and owner == directory['stories'].get(first, {}).get('group')
                and directory['nodes'].get(owner, {}).get('parent') == 'event:love'):
            links.setdefault('openings', {})[intro] = first
    return sorted(pending)
