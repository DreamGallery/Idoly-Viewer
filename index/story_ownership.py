"""Resolve story categories from MasterDB relationships before CSV folders."""
import re


def story_assets(story):
    return story.get('advAssetIds', []) + [
        choice['advAssetId'] for choice in story.get('branchChoices', [])
        if choice.get('advAssetId')
    ]


class StoryOwnershipIndex:
    def __init__(self, tables):
        self.stories = {row['id']: row for row in tables['Story']}
        self.by_asset = {
            asset: row['id'] for row in tables['Story'] for asset in story_assets(row)
        }
        self.owners = {}

        def register(category, episode, priority, include_asset=True):
            story_id = episode['storyId']
            assets = story_assets(self.stories.get(story_id, {}))
            script_assets = set(assets)
            if include_asset and episode.get('assetId'):
                assets.append(episode['assetId'])
            for asset in assets:
                previous = self.owners.get(asset)
                exact = asset in script_assets
                if previous and (previous[0], previous[3]) > (priority, exact):
                    continue
                if previous and (previous[0], previous[3]) == (priority, exact) and previous[1] != category:
                    raise ValueError(f'Conflicting MasterDB categories for {asset}: {previous[1]}, {category}')
                self.owners[asset] = (priority, category, story_id, exact)

        # Permanent archives supersede event aliases. Dedicated main/group,
        # character, card and love relationships supersede archived copies.
        for event in tables['EventStory']:
            for episode in event['episodes']:
                register('event', episode, 0)
        extra_parts = {row['id']: row for row in tables['ExtraStoryPart']}
        for extra in tables['ExtraStory']:
            part = extra_parts.get(extra['extraStoryPartId'], {})
            category = 'hbd' if part.get('assetId', '').startswith('birthday-') else 'event'
            for episode in extra['episodes']:
                register(category, episode, 1)
        for part in tables['StoryPart']:
            category = 'group' if part['type'] == 2 else 'main'
            for chapter in part['chapters']:
                for episode in chapter['episodes']:
                    register(category, episode, 2)
        for character in tables['Character']:
            for episode in character.get('companyEnjoyStories', []):
                # These episodes' assetId values are display sequences, not scripts.
                register('bond', episode, 2, include_asset=False)
        for card in tables['Card']:
            for episode in card['stories']:
                register('card', episode, 2, include_asset=False)
        for episode in tables['LoveStoryEpisode']:
            register('love', episode, 2)

    def resolve(self, asset, fallback_category):
        owner = self.owners.get(asset)
        if owner:
            return owner[1], owner[2]
        return fallback_category, self.by_asset.get(asset)


class ActivityStories:
    """Character scenes launched by a game mode without a Story table row."""

    def __init__(self, tables):
        self.characters = {c['id']: c['assetId'] for c in tables['Character']
                           if c.get('companyEnjoyStories')}
        places = {p['id']: p for p in tables['ExcursionPlace']}
        self.destinations = {}
        for setting in tables['ExcursionPlaceSetting']:
            actor = self.characters.get(setting['characterId'])
            place = places.get(setting['excursionPlaceId'])
            if not actor or not place or not place.get('advAssetId') or not place.get('name'):
                continue
            key = (actor, place['advAssetId'])
            if self.destinations.setdefault(key, place)['id'] != place['id']:
                raise ValueError(f'Conflicting excursion destinations for {key}')
        self.outing_cast = {actor for actor, _ in self.destinations}

    def match(self, sid, cast, script):
        match = re.fullmatch(r'adv_event_(excursion|cmn)_([a-z0-9]+)_(\d{2})_(\d{2})', sid)
        if not match:
            return None
        family, actor, series, take = match.groups()
        # Keep unrelated common-event files pending. A matching path alone is
        # insufficient, even for the four surprises with no script title.
        voice = re.escape(f'sud_vo_{sid}-{actor}')
        if cast != [actor] or not re.search(rf'\[voice\b[^\]\n]*\bvoice={voice}\d+(?=\s|\])', script):
            return None
        if family == 'cmn':
            # HelpCategory / 合宿イベント / サプライズ. Only these three sets
            # are shared surprises. Limited event episodes keep their owners.
            if actor in self.characters.values() and series in ('01', '02', '03') and take == '01':
                return dict(kind='surprise', episode=int(series), label='サプライズ ' + str(int(series)))
            return None
        place = self.destinations.get((actor, series + '_' + take))
        if place:
            return dict(kind='excursion', episode=int(take), label=place['name'], placeId=place['id'])
        # All four locations share the same goodbye after choosing 帰る.
        if actor in self.outing_cast and (series, take) == ('01', '05'):
            return dict(kind='excursion', episode=5, label='帰り道')
        return None
