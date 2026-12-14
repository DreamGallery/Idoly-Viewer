import unittest

from index.replay_sd import ACTIONS, wardrobe


class MiniWardrobeTests(unittest.TestCase):
    def catalog(self, default):
        actor = 'char-ngs'
        person = dict(id=actor, sdPersonalityType=2, defaultLiveCostumeId=default)

        def costume(key, order, model, **kwargs):
            return dict(id=key, name=key, order=order, sdAssetId=model, characterId=actor, **kwargs)

        return wardrobe([dict(id='ngs')], [person], [
            costume('wrong', 0, 'ktn-schl-00'),
            costume('private', 1, 'ngs-mizg-00', isUserUnavailable=True),
            costume('malformed', 2, 'ngs-../../a'),
            costume('dress', 5, 'ngs-wedd-00'),
            costume('same', 6, 'ngs-wedd-00'),
            costume('school', 3, 'ngs-schl-00'),
        ])['ngs']

    def test_game_order_unique_models_and_default_alias(self):
        catalog = self.catalog('same')
        self.assertEqual(catalog['personality'], 'PURE')
        self.assertEqual(list(catalog['outfits'].items()), [('ngs-schl-00', 'school'), ('ngs-wedd-00', 'dress')])
        self.assertEqual(catalog['default'], 'ngs-wedd-00')
        self.assertEqual(self.catalog('private')['default'], 'ngs-schl-00')

    def test_common_actions_cover_all_five_personalities(self):
        self.assertIn('cmn/bow', ACTIONS)
        self.assertIn('cmn/yell', ACTIONS)
        for action in ('loop_run', 'stop', 'glad'):
            for style in ('STYLISH', 'ELEGANT', 'PURE', 'LIVELY', 'CAREFREE'):
                self.assertIn(f'cmn/{action}--{style}', ACTIONS)
