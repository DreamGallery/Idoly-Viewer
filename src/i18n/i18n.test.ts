import assert from 'node:assert/strict';
import test from 'node:test';
import { feedback, setLocale, t } from './index';
import core from './core';
import errors from './errors';
import media from './media';
import story from './story';
import roster from './roster';
import workbench from './workbench';

test('each UI term has one owner and the same interpolation fields in every language', () => {
  const keys = new Set<string>();
  const fields = (value: string) => [...new Set(value.match(/\{\w+\}/g))].sort();
  for (const terms of [core, errors, media, roster, story, workbench]) {
    for (const [key, translations] of Object.entries(terms)) {
      assert.ok(!keys.has(key), key);
      keys.add(key);
      assert.equal(translations.length, 4);
      for (const value of translations) {
        assert.ok(value.trim(), key);
        assert.deepEqual(fields(value), fields(key), key);
      }
    }
  }
});

test('decorative headings switch to Japanese only in English, and inserted game text stays literal', () => {
  for (const locale of ['ja', 'zh-CN', 'zh-TW', 'en', 'ko'] as const) {
    setLocale(locale);
    assert.equal(t('STORY CONTENTS'), locale === 'en' ? 'ストーリー一覧' : 'STORY CONTENTS');
    const name = '$t(MENU) {chapter}';
    assert.ok(t('第 {chapter} 章 · {name}', { chapter: 4, name }).includes(name));
  }
});

test('saved Chinese API notices localize nested validator errors and retain their line identifiers', () => {
  setLocale('en');
  const message = feedback('译文检查未通过：12:text:1：第 2 行 24 字，超过 21 字上限；占位符或标签与原文不一致');
  assert.match(message, /Translation check failed: 12:text:1: Line 2 has 24 characters/);
  assert.match(message, /Placeholders or tags differ from the source/);
  assert.equal(feedback('原文或说话人不匹配：a\n原文或说话人不匹配：b'), 'Source or speaker mismatch: a\nSource or speaker mismatch: b');
});
