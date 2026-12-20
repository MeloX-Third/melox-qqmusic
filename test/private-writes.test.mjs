import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const context = vm.createContext({});
vm.runInContext(readFileSync(new URL('../src/index.js',import.meta.url),'utf8'),context);
const plugin = context.meloxPlugin;
const id = '9007199254740993';
const track = {id:'GoodSongMID',albumTrackId:'different-media-id',dirId:201};

test('only the active host call may read a directory or submit an append/favorite intent',async()=>{
  const calls=[];
  let reply = {items:[{id,title:'歌单',isEditable:true}],page:1,pageSize:25,total:1,hasMore:false};
  const host = {account:{id:'account'},nativeCatalog:{qqOwnedPlaylist(...args) {
    calls.push(JSON.parse(JSON.stringify(args))); return reply;
  }},http:{request(){ throw Error('private writes must not use an arbitrary broker request'); }}};
  assert.equal((await plugin.writablePlaylists(1,25,host)).items[0].id,id);
  reply=null;
  await plugin.addTrackToPlaylist(track,id,host);
  await plugin.setFavorite(track,false,host);
  reply=false;
  assert.equal(await plugin.isFavorite(track,host),false);
  assert.deepEqual(calls,[[],[{id,song:track.id}],[{song:track.id,favorite:false}],[]]);
  await assert.rejects(plugin.addTrackToPlaylist(track,'id/other',host),{code:'INVALID_ARGUMENT'});
  await assert.rejects(plugin.setFavorite(track,'false',host),{code:'INVALID_ARGUMENT'});
  await assert.rejects(plugin.addTrackToPlaylist(track,id,{...host,account:null}),{code:'LOGIN_REQUIRED'});
  assert.equal(calls.length,4);
});

test('a lost write receipt is reported without a retry or a second endpoint',async()=>{
  let sends=0;
  const host={account:{id:'account'},nativeCatalog:{qqOwnedPlaylist() {sends++; throw {code:'WRITE_OUTCOME_UNKNOWN'};}}};
  await assert.rejects(plugin.addTrackToPlaylist(track,id,host),{code:'WRITE_OUTCOME_UNKNOWN'});
  assert.equal(sends,1);
});

const member = `q1.0.${'a'.repeat(64)}.${'b'.repeat(64)}`;

test('remove submits only the original opaque member and does not retry an unknown write',async()=>{
  const calls=[];
  const host={account:{id:'account'},nativeCatalog:{qqOwnedPlaylist(plan) {
    calls.push(JSON.parse(JSON.stringify(plan))); throw {code:'WRITE_OUTCOME_UNKNOWN'};
  }}};
  await assert.rejects(plugin.removePlaylistMember(id,member,host),{code:'WRITE_OUTCOME_UNKNOWN'});
  await assert.rejects(plugin.removePlaylistMember(id,track.id,host),{code:'INVALID_ARGUMENT'});
  assert.deepEqual(calls,[{id,member}]);
});

test('detail exposes members only when the proof matches the ordered visible songs',async()=>{
  const playlistId='1234';
  const rows=[{mid:'First',name:'first'},{mid:'Second',name:'second'}];
  const second=`q1.1.${'a'.repeat(64)}.${'c'.repeat(64)}`;
  let proof={total:2,hasMore:false,rows:[{mid:'First',member},{mid:'Second',member:second}]};
  const host={account:{id:'account'},nativeCatalog:{qqOwnedMembers:()=>proof},http:{request:async()=>({status:200,
    body:JSON.stringify({code:0,req_0:{code:0,data:{dirinfo:{dissid:1234},total_song_num:2,songlist:rows}}})})}};
  const editable = await plugin.playlistDetail(playlistId,1,10,host);
  assert.equal(editable.summary.isEditable,true);
  assert.deepEqual(Array.from(editable.memberIds),[member,second]);
  proof = {...proof,rows:proof.rows.slice().reverse()};
  const readonly = await plugin.playlistDetail(playlistId,1,10,host);
  assert.notEqual(readonly.summary.isEditable,true);
  assert.equal(readonly.memberIds,undefined);
  assert.deepEqual(Array.from(readonly.tracks.items, row=>row.id),['First','Second']);
});
