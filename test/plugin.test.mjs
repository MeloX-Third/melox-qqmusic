import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'), context);
const plugin = context.meloxPlugin;

test('search retains source identity and capped paging', async () => {
  const result = await plugin.search('音乐', 2, 30, { http: { async request({ url, body }) {
    assert.equal(new URL(url).origin, 'https://u.y.qq.com');
    const { req_0: request } = JSON.parse(body);
    assert.equal(request.param.page_num, 2);
    assert.equal(request.param.num_per_page, 20);
    return { status: 200, body: JSON.stringify({ code: 0, req_0: { code: 0, data: { meta: { sum: 45 }, body: { song: {list: [{mid: 'abc', name: 'Song', interval: 5}]}} } } }) };
  } } });
  assert.equal(result.items[0].id, 'abc');
  assert.equal(result.items[0].durationMs, 5000);
  assert.equal(result.hasMore, true);
});

test('lyrics decodes UTF-8 in the isolated script and attaches translation', async () => {
  const lyric = Buffer.from('[00:01.50]原文').toString('base64');
  const trans = Buffer.from('[00:01.50]译文').toString('base64');
  const result = await plugin.lyrics({ id: 'abc' }, { http: { async request() {
    return { status: 200, body: `callback(${JSON.stringify({ lyric, trans })});` };
  } } });
  assert.equal(result.lines[0].timeMs, 1500);
  assert.equal(result.lines[0].text, '原文');
  assert.equal(result.lines[0].translation, '译文');
});

function playbackReply(purl, sip = []) {
  return { status: 200, body: JSON.stringify({ code: 0, req_0: { code: 0, data: {
    sip, midurlinfo: [{ result: 0, purl }],
  } } }) };
}

test('playback falls back to the available tier and reports its actual quality', async () => {
  const requested = [];
  const result = await plugin.resolvePlayback({ id: 'abc' }, 'hiResolution', { http: { async request({ body, headers }) {
    assert.equal(headers['Content-Type'], 'application/json');
    assert.equal(headers.Cookie, undefined);
    const { req_0 } = JSON.parse(body);
    const filename = req_0.param.filename[0];
    requested.push(filename);
    return playbackReply(requested.length === 2 ? filename + '?key=fixture' : '', ['http://dl.stream.qqmusic.qq.com/']);
  } } });
  assert.deepEqual(requested, ['F000abcabc.flac', 'M800abcabc.mp3']);
  assert.equal(result.url, 'https://dl.stream.qqmusic.qq.com/M800abcabc.mp3?key=fixture');
  assert.equal(result.actualQuality, 'high');
  assert.equal(result.bitrate, 320000);
});

test('playback rejects unexpected origins and handles unavailable tracks', async () => {
  for (const url of ['https://isure.stream.qqmusic.qq.com.example.org/track.mp3', '//example.org/track.mp3', '']) {
    const result = await plugin.resolvePlayback({ id: 'abc' }, 'standard', { http: { async request() {
      return playbackReply(url);
    } } });
    assert.equal(result.type, 'unavailable');
  }
});
