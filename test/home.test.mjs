import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'), context);
const plugin = context.meloxPlugin;
const data = {
  GetRecommendFeed: {List: [
    {Playlist: {basic: {id: '735', title: '推荐歌单', cover: {default_url: 'http://qpic.y.qq.com/cover.jpg'}}}},
    {basic: {id: 735, title: '重复歌单'}},
    {id: 739, title: '另一张歌单', coverUrl: 'https://outside.invalid/cover.jpg'},
  ]},
  get_new_song_info: {songs: [{songInfo: {mid: 'SongMID1', name: '新歌', file: {media_mid: 'MediaMID2'}}}]},
  GetAll: {group: [{toplist: [{topId: 26, titleDetail: '热歌榜', song: [{title: '歌曲', singerName: '歌手'}]}]}]},
};

function fixture(hook = () => 200) {
  const methods = [];
  const host = {account: {id: 'selected'}, http: {async request(input) {
    assert.equal(input.url, 'https://u.y.qq.com/cgi-bin/musicu.fcg');
    assert.equal(input.credential, undefined);
    assert.equal(input.bindings, undefined);
    assert.equal(input.headers.Cookie, undefined);
    const payload = JSON.parse(input.body);
    assert.equal(payload.comm.uin, 0);
    const {module, method, param} = payload.req_0;
    methods.push({module, method, param});
    return {status: hook(method), body: JSON.stringify({code: 0, req_0: {code: 0, data: data[method]}})};
  }}};
  return {host, methods};
}

test('home decodes existing public modules, preserves media MID, and keeps only approved artwork', async () => {
  const {host, methods} = fixture();
  const result = await plugin.homeFeed(2, 1, 1, host);
  assert.deepEqual(methods, [
    {module: 'music.playlist.PlaylistSquare', method: 'GetRecommendFeed', param: {From: 0, Size: 2}},
    {module: 'newsong.NewSongServer', method: 'get_new_song_info', param: {type: 5}},
    {module: 'music.musicToplist.Toplist', method: 'GetAll', param: {}},
  ]);
  assert.deepEqual(Array.from(result.recommendedPlaylists, row => row.id), ['735', '739']);
  assert.equal(result.recommendedPlaylists[0].artworkUrl, 'https://qpic.y.qq.com/cover.jpg');
  assert.equal(result.recommendedPlaylists[1].artworkUrl, undefined);
  assert.equal(result.newSongs[0].id, 'SongMID1');
  assert.equal(result.newSongs[0].albumTrackId, 'MediaMID2');
  assert.equal(result.rankings[0].id, '26');
  assert.equal(result.rankings[0].subtitle, '歌曲 · 歌手');
});

test('disabled sections make no request, a failed section does not erase the others', async () => {
  const {host, methods} = fixture(method => method === 'GetRecommendFeed' ? 503 : 200);
  const result = await plugin.homeFeed(1, 0, 1, host);
  assert.deepEqual(methods.map(row => row.method), ['GetRecommendFeed', 'GetAll']);
  assert.equal(result.recommendedPlaylists.length, 0);
  assert.equal(result.newSongs.length, 0);
  assert.equal(result.rankings[0].title, '热歌榜');
  const empty = await plugin.homeFeed(0, 0, 0, host);
  assert.equal(empty.rankings.length, 0);
  assert.equal(methods.length, 2);
});

test('a rate limit or cancellation is not swallowed or followed by more calls', async () => {
  const limited = fixture(() => 429);
  await assert.rejects(plugin.homeFeed(1, 1, 1, limited.host), {code: 'RATE_LIMITED'});
  assert.equal(limited.methods.length, 1);
  const cancelled = fixture(() => { throw {code: 'CANCELLED'}; });
  await assert.rejects(plugin.homeFeed(1, 1, 1, cancelled.host), {code: 'CANCELLED'});
  assert.equal(cancelled.methods.length, 1);
});
