import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
const context = vm.createContext({});
for (const path of ['vendor/fflate.js', 'src/qrc-blocks.js', 'src/index.js']) {
  vm.runInContext(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'), context);
}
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

const withQrc = data => ({ status: 200, body: JSON.stringify({ code: 0, req_0: { code: 0, data } }) });

test('QRC decodes encrypted words and aligns timed annotations', async () => {
  const encrypted = 'd6a2be95d6447372e4af33418888e8181de593ceb49bb10b8036fdfc3ac9cde73bf6986dccdfd64d';
  const result = await plugin.lyrics({ id: 'abc' }, { http: { async request({ url, body }) {
    assert.equal(new URL(url).hostname, 'u.y.qq.com');
    assert.equal(JSON.parse(body).req_0.param.songMid, 'abc');
    return withQrc({ lyric: encrypted, trans: '[00:01.00]Hello', roma: '[1000,1000]ni hao' });
  } } });
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { lines: [{ timeMs: 1000, durationMs: 1000,
    text: '你好', translation: 'Hello', romanization: 'ni hao', syllables: [
      { text: '你', startTimeMs: 1000, endTimeMs: 1400 },
      { text: '好', startTimeMs: 1400, endTimeMs: 2000 },
    ] }] });
});

test('corrupt QRC falls back to the line-synced endpoint', async () => {
  const calls = [];
  const result = await plugin.lyrics({ id: 'abc' }, { http: { async request({ url }) {
    const domain = new URL(url).hostname;
    calls.push(domain);
    return domain === 'u.y.qq.com' ? withQrc({ lyric: '0000000000000000' })
      : { status: 200, body: JSON.stringify({ lyric: Buffer.from('[00:01.00]Hello').toString('base64') }) };
  } } });
  assert.deepEqual(calls, ['u.y.qq.com', 'c.y.qq.com']);
  assert.equal(result.lines[0].text, 'Hello');
});

test('catalog pages preserve stable IDs and playlist member order including repeats', async () => {
  const host = { http: { async request({ body }) {
    const { method, param } = JSON.parse(body).req_0;
    if (method === 'DoSearchForQQMusicDesktop') {
      assert.equal(param.search_type, 1);
      return withQrc({ meta: { sum: 1 }, body: { singer: { list: [{ singerMID: 'artistA', singerName: 'A' }] } } });
    }
    assert.equal(method, 'CgiGetDiss');
    assert.equal(param.song_begin, 2);
    return withQrc({ dirinfo: { id: 42, title: 'List' }, total_song_num: 5,
      songlist: [{ mid: 'repeated', name: 'One' }, { mid: 'repeated', name: 'One' }] });
  } } };
  assert.equal((await plugin.searchArtists('A', 1, 20, host)).items[0].id, 'artistA');
  const detail = await plugin.playlistDetail('42', 2, 2, host);
  assert.equal(detail.summary.id, '42');
  assert.deepEqual(Array.from(detail.tracks.items, item => item.id), ['repeated', 'repeated']);
  assert.equal(detail.tracks.hasMore, true);
});

test('large collection pages stay within the request quota without skipping offsets', async () => {
  const offsets = [];
  const detail = await plugin.playlistDetail('42', 2, 100, { http: { async request({ body }) {
    const { song_begin: offset, song_num: limit } = JSON.parse(body).req_0.param;
    offsets.push(offset);
    return withQrc({ dirinfo: { id: 42, title: 'List' }, total_song_num: 120,
      songlist: Array.from({ length: limit }, (_, i) => ({ mid: `track${offset + i}`, name: 'Song' })) });
  } } });
  assert.deepEqual(offsets, [30, 40, 50]);
  assert.equal(detail.tracks.items.length, 30);
  assert.equal(detail.tracks.pageSize, 100);
  assert.equal(detail.tracks.hasMore, true);
});

test('rankings use the public directory and carry upstream track continuation', async () => {
  const host = { http: { async request({ body }) {
    if (!body) return { status: 200, body: JSON.stringify({ code: 0, data: {
      topList: [{ id: 26, topTitle: 'Ranking', picUrl: 'http://y.gtimg.cn/music/photo_new/rank.jpg' }],
    } }) };
    const { method, param } = JSON.parse(body).req_0;
    assert.equal(method, 'GetDetail');
    assert.equal(param.offset, 1);
    return withQrc({ data: { topId: 26, totalNum: 10 }, songInfoList: [{ mid: 'song', name: 'Track' }] });
  } } };
  const ranking = (await plugin.rankings(1, 10, host)).items[0];
  assert.equal(ranking.artworkUrl, 'https://y.gtimg.cn/music/photo_new/rank.jpg');
  const page = await plugin.rankingTracks(ranking.id, 2, 1, host);
  assert.equal(page.items[0].id, 'song');
  assert.equal(page.hasMore, true);
});

test('track cards retain file quality and normalize upstream bitrate units', async () => {
  const result = await plugin.search('example', 1, 5, { http: { async request() {
    return withQrc({ meta: { sum: 3 }, body: { song: { list: [
      { mid: 'one', file: { size_flac: 42, size_new: { high: { ext: 'hi-res', br: 1412 } } } },
      { mid: 'two', file: { size_320mp3: 42 } },
      { mid: 'three', file: {} },
    ] } } });
  } } });
  assert.equal(result.items[0].bestQuality, 'hiResolution');
  assert.equal(result.items[0].bestBitrate, 1412000);
  assert.equal(result.items[1].bestQuality, 'high');
  assert.equal(result.items[2].bestQuality, undefined);
});


test('guest playback preserves actual quality and rejects unrelated CDN hosts', async () => {
  const filenames = [];
  const host = { http: { async request({ body, headers }) {
    const input = JSON.parse(body).req_0;
    assert.equal(input.param.uin, '0');
    assert.equal(headers.Cookie, undefined);
    filenames.push(input.param.filename[0]);
    const purl = filenames.length === 1 ? 'https://other.example/song.flac' : 'M500abcabc.mp3?vkey=fixture';
    return withQrc({ midurlinfo: [{ result: 0, purl }], sip: ['https://other.example/', 'https://isure.stream.qqmusic.qq.com/'] });
  } } };
  const resolution = await plugin.resolvePlayback({ id: 'abc' }, 'high', host);
  assert.deepEqual(filenames, ['M800abcabc.mp3', 'M500abcabc.mp3']);
  assert.equal(resolution.actualQuality, 'standard');
  assert.equal(resolution.bitrate, 128000);
  assert.equal(resolution.url, 'https://isure.stream.qqmusic.qq.com/M500abcabc.mp3?vkey=fixture');
});

test('guest playback does not bypass server authorization', async () => {
  const host = { http: { async request() { return withQrc({ midurlinfo: [{ result: 104003, purl: '' }] }); } } };
  assert.equal((await plugin.resolvePlayback({ id: 'abc' }, 'standard', host)).type, 'loginRequired');
  await assert.rejects(plugin.resolvePlayback({ id: 'invalid/id' }, 'standard', host), { code: 'INVALID_ARGUMENT' });
});
