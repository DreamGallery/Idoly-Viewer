import unittest

from index.hometalk import convert


class HomeTalkActorTests(unittest.TestCase):
    def test_arrival_uses_the_actor_profile_without_changing_the_translation_map(self):
        talk = {'homeTalkId': 'home-sample', 'characterId': 'char-sample',
                'callPatternId': 'call-1', 'characterTalks': [
                    {'voiceAssetId': 'sud_vo_home_sample_1', 'motionAssetId': 'gesture',
                     'additionMotionAssetId': 'smile', 'text': 'ok'}]}
        call = {'characterId': 'char-sample', 'patternId': 'call-1',
                'characterArrivalText': 'hello', 'characterArrivalVoiceAssetId': 'sud_vo_home_sample_start'}
        profile = {'id': 'char-sample', 'height': '155cm', 'talkArrivalMotionAssetId': 'approach',
                   'talkArrivalAdditionMotionAssetId': 'greeting'}
        manifest = {'revision': 1, 'urlFormat': '', 'assetBundleList': []}
        old, old_map, old_plan = convert([talk], [call], {}, manifest)
        new, new_map, new_plan = convert([talk], [call], {}, manifest, [profile])
        self.assertEqual((new_map, new_plan), (old_map, old_plan))
        self.assertEqual(new[0]['height'], '155cm')
        self.assertEqual([line['id'] for line in new[0]['lines']], [line['id'] for line in old[0]['lines']])
        self.assertEqual([(row['motion'], row['face']) for row in new[0]['lines']],
                         [('', ''), ('approach', 'greeting'), ('', ''), ('gesture', 'smile')])

