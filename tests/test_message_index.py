import json
from pathlib import Path
import tempfile
import unittest

from index.message_index import add_phone_durations, graph_root, message_index, phone_cues, write_message_snapshot


class MessageIndexTests(unittest.TestCase):
    def test_duration_uses_decoded_audio_without_changing_draft_fingerprints(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder)
            path = output / 'messages' / 'message-one.json'
            path.parent.mkdir()
            thread = {'sourceSha256': 'original-thread-hash', 'phones': [
                {'id': 'call', 'assetId': 'call', 'audioUrl': '/api/media/voice/call.flac',
                 'sourceSha256': 'original-phone-hash',
                 'cues': [{'startMs': 0, 'endMs': 1000, 'text': 'short ASR excerpt'}]},
                {'id': 'unknown', 'assetId': 'unknown', 'audioUrl': '/api/media/voice/unknown.flac'},
                {'id': 'missing', 'assetId': 'missing', 'audioUrl': None},
            ]}
            path.write_text(json.dumps(thread))
            add_phone_durations(output, {'sud_vo_phone_call': 63250,
                                         'sud_vo_phone_missing': 1000})
            saved = json.loads(path.read_text())
            self.assertEqual(saved['phones'][0]['durationMs'], 63250)
            self.assertEqual(saved['sourceSha256'], thread['sourceSha256'])
            self.assertEqual(saved['phones'][0]['sourceSha256'], thread['phones'][0]['sourceSha256'])
            self.assertNotIn('durationMs', saved['phones'][1])
            self.assertNotIn('durationMs', saved['phones'][2])
            before = path.stat().st_mtime_ns
            add_phone_durations(output, {'sud_vo_phone_call': 63250})
            self.assertEqual(path.stat().st_mtime_ns, before)

    def test_graph_rejects_missing_duplicate_and_cyclic_details(self):
        self.assertEqual(graph_root([
            {'messageDetailId': '10', 'nextMessageDetailIds': []},
            {'messageDetailId': '1', 'nextMessageDetailIds': ['10']},
        ]), '1')
        bad = [
            [{'messageDetailId': '1', 'nextMessageDetailIds': ['2']}],
            [{'messageDetailId': '1'}, {'messageDetailId': '1'}],
            [{'messageDetailId': '1', 'nextMessageDetailIds': ['1']}],
        ]
        for rows in bad:
            with self.assertRaises(ValueError):
                graph_root(rows)

    def test_real_graph_relationships_bind_calls_and_keep_only_original_subtitles(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for language, text in [('orig', '原文'), ('zh-Hans', '秘密译文')]:
                path = root / 'phone' / language / 'ai' / 'tel-one.json'
                path.parent.mkdir(parents=True)
                path.write_text(json.dumps([{'startMs': 0, 'endMs': 1000, 'text': text}]))
            assets = {name: {'md5': name} for name in (
                'img_message_icon_ai', 'img_chr_icon_ai', 'img_chr_full_ai_idol-00',
                'img_message_stamp_cat-ok', 'img_chr_adv_koh-00',
                'sud_vo_phone_tel-one', 'sud_vo_phone_tel-two')}
            messages = [{'id': 'message-one', 'messageGroupId': 'group', 'name': '对话', 'details': [
                {'messageDetailId': '1', 'characterId': 'char-ai', 'text': 'こんにちは',
                 'stampAssetId': 'cat-ok', 'nextMessageDetailIds': ['2']},
                {'messageDetailId': '2', 'telephoneId': 'tel-one'},
            ]}]
            phones = [
                {'id': 'tel-one', 'assetId': 'tel-one', 'characterId': 'char-ai', 'messageGroupId': 'group',
                 'unlockConditionId': 'cd-ms-read-message-one'},
                {'id': 'tel-two', 'assetId': 'tel-two', 'characterId': 'char-ai', 'messageGroupId': 'group'},
            ]
            index, threads, media = message_index(messages,
                [{'id': 'group', 'name': '愛', 'assetId': 'ai', 'characterIds': ['char-ai']}],
                phones, [{'id': 'char-ai', 'assetId': 'ai', 'name': '愛'}], assets, root, voice_extension='.m4a')
            self.assertEqual(len(threads['message-one']['phones']), 1)
            self.assertEqual(threads['message-one']['phones'][0]['cues'][0]['text'], '原文')
            self.assertTrue(threads['message-one']['phones'][0]['audioUrl'].endswith('.m4a'))
            self.assertEqual(threads['tel-two']['messages'], [])
            self.assertEqual(index['contacts'][0]['kind'], 'character')
            self.assertIn('koh-00', index['speakers']['']['avatar'])
            self.assertEqual(index['speakers']['user'], index['speakers'][''])
            self.assertIn('img_chr_icon_ai', index['speakers']['char-ai']['chatAvatar'])
            self.assertIn('img_message_icon_ai', index['speakers']['char-ai']['avatar'])
            self.assertIn('img_chr_icon_ai', media['images'])
            self.assertIn('img_chr_full_ai_idol-00', index['speakers']['char-ai']['portraitUrl'])
            self.assertIn('img_chr_full_ai_idol-00', media['images'])
            background = 'img_chr_full_ai_idol-00__phone_rgba_v1'
            self.assertTrue(index['speakers']['char-ai']['backgroundPortraitUrl'].endswith(background + '.webp'))
            self.assertEqual(media['imageSources'][background], 'img_chr_full_ai_idol-00')
            self.assertIn(background, media['images'])
            self.assertNotIn(background, media['assets'])
            self.assertIn('img_message_stamp_cat-ok', media['images'])
            self.assertNotIn('秘密译文', json.dumps([index, threads], ensure_ascii=False))
            # Replaced game audio must invalidate saved subtitle timings even
            # when the filename and ASR text have not changed.
            assets['sud_vo_phone_tel-one']['md5'] = 'new-audio-version'
            _, updated, _ = message_index(messages,
                [{'id': 'group', 'name': '愛', 'assetId': 'ai', 'characterIds': ['char-ai']}],
                phones, [{'id': 'char-ai', 'assetId': 'ai', 'name': '愛'}], assets, root, voice_extension='.m4a')
            self.assertNotEqual(updated['message-one']['phones'][0]['sourceSha256'],
                                threads['message-one']['phones'][0]['sourceSha256'])
            self.assertNotEqual(updated['message-one']['sourceSha256'], threads['message-one']['sourceSha256'])

    def test_overlapping_or_negative_phone_cues_are_not_published(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'tel.json'
            for cues in [
                [{'startMs': -1, 'endMs': 100, 'text': 'a'}],
                [{'startMs': 0, 'endMs': 100, 'text': 'a'}, {'startMs': 99, 'endMs': 200, 'text': 'b'}],
                [{'startMs': 100, 'endMs': 100, 'text': 'a'}],
            ]:
                path.write_text(json.dumps(cues))
                with self.assertRaises(ValueError):
                    phone_cues(path)

    def test_call_portrait_uses_the_master_setting_motif(self):
        assets = {name: {} for name in ('img_chr_full_ai_idol-00', 'img_chr_full_ai_casl-01')}
        index, _, media = message_index([], [], [], [{'id': 'char-ai', 'assetId': 'ai',
            'enName': 'AI KOMIYAMA', 'facePositionX': 60.0, 'facePositionY': 500.0, 'color': 'FF9900'}],
                                        assets, Path('.'), character_motif='casl-01')
        self.assertTrue(index['speakers']['char-ai']['portraitUrl'].endswith('img_chr_full_ai_casl-01.webp'))
        self.assertEqual(index['speakers']['char-ai']['enName'], 'AI KOMIYAMA')
        self.assertEqual(index['speakers']['char-ai']['facePositionX'], 60.0)
        self.assertEqual(index['speakers']['char-ai']['facePositionY'], 500.0)
        self.assertEqual(index['speakers']['char-ai']['color'], '#FF9900')
        self.assertEqual(media['images'], ['img_chr_full_ai_casl-01'])
        self.assertNotIn('backgroundPortraitUrl', index['speakers']['char-ai'])

    def test_fixed_ui_artwork_gets_immutable_media_urls_in_publication(self):
        from index.publish import snapshot_plan
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            master = root / 'master'
            master.mkdir()
            for name in ('Message', 'MessageGroup', 'Telephone', 'Character'):
                (master / (name + '.json')).write_text('[]')
            (master / 'Setting.json').write_text('[{"id":"1","characterMotifAssetId":"idol-00"}]')
            stage = root / 'release'
            output = stage / 'web/data'
            artwork = stage / 'web/images/message-ui'
            artwork.mkdir(parents=True)
            (artwork / 'icon_phone.png').write_bytes(b'original-game-png')
            (artwork / 'metadata.json').write_text('{}')
            index, _ = write_message_snapshot(master, root, output,
                {'assetBundleList': [], 'revision': 1, 'urlFormat': 'https://game.example/{o}'})
            self.assertEqual(index['uiImages'], {'icon_phone.png': '/images/message-ui/icon_phone.png'})
            # Runtime keeps decoder configuration outside the public web tree.
            (output / 'media-plan.json').unlink()
            files, jobs = snapshot_plan(stage, public_base='https://media.example', prefix='game')
            public_index = json.loads(jobs[files['web/data/messages.json']][0].read_text())
            key = files['web/images/message-ui/icon_phone.png']
            self.assertEqual(public_index['uiImages']['icon_phone.png'], 'https://media.example/game/' + key)


if __name__ == '__main__':
    unittest.main()
