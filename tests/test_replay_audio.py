from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from index import replay_audio as mod


class ReplayAudioTest(unittest.TestCase):
    def test_timeline(self):
        story = '\r\n'.join([
            '[voice voice=sud_vo_adv_demo-koh004-1 actorId=koh]',
            '[voice actorId=mna voice=sud_vo_adv_demo-mna001.wav]',
            '[voice clip={"_duration":0.0}]',
            '[bgmplay bgm=sud_bgm_adv_example-01]',
            '[bgmstop]',
            '[se volume=0.5 se=sud_se_adv_pen-01]'])
        self.assertEqual(list(mod.audio_names(story)), [
            'sud_vo_adv_demo-koh004-1', 'sud_vo_adv_demo-mna001',
            'sud_bgm_adv_example-01', 'sud_se_adv_pen-01'])
        self.assertEqual(mod.bank_for('sud_vo_adv_demo-koh004-1', {'sud_vo_adv_demo'}),
                         'sud_vo_adv_demo')
        for raw in ('[voice voice=sud_vo_adv_../demo]', '[voice clip={"_duration":1}]',
                    '[bgm bgm=../sud_bgm_adv_pen-01]'):
            with self.assertRaises(ValueError):
                list(mod.audio_names(raw))

    def test_per_story(self):
        with TemporaryDirectory() as tmp:
            base = Path(tmp)
            name = 'sud_vo_adv_demo-ai001'
            sound = 'sud_bgm_adv_demo-01'
            for sid in ('adv_demo_01', 'adv_demo_02'):
                mod.save(base/'stories'/(sid+'.json'), {
                    'script': f'[voice voice={name}]\n[bgm bgm={sound}]', 'sourceHash': sid})
                mod.save(base/'media'/(sid+'.json'), {
                    'voices': {'lines': [{'clips': [{'label': name}]}] if sid.endswith('1') else []},
                    'source_script_sha256': sid})
            needed, bridge, banks = mod.references(base, {name: 'sud_vo_adv_demo'})
            self.assertEqual(needed, {sound})
            self.assertEqual(bridge, {name})
            self.assertEqual(banks, {'sud_vo_adv_demo': {name}})


if __name__ == '__main__':
    unittest.main()
