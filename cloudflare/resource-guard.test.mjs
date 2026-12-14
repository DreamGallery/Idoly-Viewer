import assert from 'node:assert/strict';
import test from 'node:test';
import { resourceGuard } from '../scripts/r2-guard.mjs';

test('R2 custom rule is restricted to one explicit resource host', () => {
  const host = 'assets.example.com';
  for (const value of [undefined, '', '*', '*.example.com', 'assets.example.com:123', 'https://' + host,
    'assets.example.com/path', 'assets.example.com" or true', 'a..com', 'assets.example.com.']) {
    assert.throws(() => resourceGuard(value), /hostname/);
  }
  for (const value of [null, '', '/foo', 'foo/', 'foo//bar', 'foo/..', 'foo"', 'foo?']) {
    assert.throws(() => resourceGuard(host, value), /prefix/);
  }
  const expression = resourceGuard(host);
  assert.ok(expression.startsWith('(http.host eq "assets.example.com" and ('));
  assert.match(expression, /not \(http.request.method in \{"GET" "HEAD" "OPTIONS"\}\)/);
  assert.match(expression, /http.request.uri.query ne ""/);
  assert.doesNotMatch(expression, /\b(?:headers|matches|referer|cookies|rate_limit)\b/i);
});

test('R2 guard follows the configured prefix, forwards both archive names and all playback types', () => {
  for (const prefix of ['idoly-v1', 'private-team/reader_v2']) {
    const rule = resourceGuard('assets.example.com', prefix);
    const media = '/' + prefix + '/media/';
    const downloads = '/' + prefix + '/downloads/';
    const delimiter = media.length + 64;
    assert.ok(rule.includes('starts_with(http.request.uri.path, "' + media + '")'));
    assert.ok(rule.includes(`substring(http.request.uri.path, ${delimiter}, ${delimiter + 1}) eq "/"`));
    assert.ok(rule.includes(`substring(http.request.uri.path, ${media.length}, ${delimiter}) contains "/"`));
    assert.ok(rule.includes(`substring(http.request.uri.path, ${delimiter + 1}) contains "/"`));
    assert.ok(rule.includes(`substring(http.request.uri.path, ${downloads.length}) contains "/"`));
    for (const name of ['idoly', 'campus']) {
      assert.ok(rule.includes('strict wildcard "' + downloads + name + '-resources-r*.tar.gz"'));
    }
    const extensions = rule.match(/\.path\.extension in \{([^}]+)\}/)[1];
    for (const ext of ['bin', 'gz', 'flac', 'm4a', 'mp3', 'ogg', 'mp4', 'webp', 'png']) {
      assert.ok(extensions.includes('"' + ext + '"'));
    }
    assert.doesNotMatch(extensions, /json|js|txt|csv|wasm/);
    assert.ok(rule.length <= 4096);
  }
});
