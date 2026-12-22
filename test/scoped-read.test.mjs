import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const {meloxPlugin:p}=vm.runInNewContext(readFileSync(new URL('../src/index.js',import.meta.url),'utf8')+';globalThis');
const row=(id,directory,unambiguous=true)=>({id,directory,title:' List '+id+' ',trackCount:0,unambiguous});
function host(reply){return {account:{id:'local'},catalogRead(op,args){assert.equal(op,'qq.channel.ownedPlaylists.snapshot.v1');assert.equal(JSON.stringify(args),'{}');return reply;},
 nativeCatalog:{qqOwnedPlaylist(){assert.fail('no fallback after V2 selection')}},http:{request(){assert.fail('no freeform transport')}}};}
test('scoped owned playlist snapshot filters duplicate IDs/directories and reserved rows before slicing',async()=>{
 const rows=[row('90',1),row('90',2),row('91',3),row('92',3),row('93',201),row('94',6,false),row('9007199254740993',7),row('96',8)];
 const h=host({status:200,data:{complete:true,rows}});
 const a=await p.writablePlaylists(1,1,h),b=await p.writablePlaylists(2,1,h);
 assert.deepEqual(JSON.parse(JSON.stringify(a.items)),[{id:'9007199254740993',title:'List 9007199254740993',isEditable:true,trackCount:0}]);
 assert.equal(a.total,2);assert.equal(a.hasMore,true);assert.equal(b.items[0].id,'96');assert.equal(b.hasMore,false);
});
test('V2 does not downgrade on refusal, partial projection, invalid identity, invalid bounds or cancellation',async()=>{
 for(const v of [{status:403,data:{complete:true,rows:[]}}, {status:200,data:{complete:false,rows:[]}},
  {status:200,data:{complete:true,rows:[row(9007199254740992,2)]}}, {complete:true,rows:[]}])
  await assert.rejects(p.writablePlaylists(1,10,host(v)),{code:'CONFLICT'});
 await assert.rejects(p.writablePlaylists(0,1,host(null)),{code:'INVALID_ARGUMENT'});
 await assert.rejects(p.writablePlaylists(1,1,{...host(null),catalogRead(){throw {code:'CANCELLED'}}}),{code:'CANCELLED'});
 await assert.rejects(p.writablePlaylists(1,1,{...host(null),account:null}),{code:'LOGIN_REQUIRED'});
});
test('bound QQ private detail keeps repeated occurrences, distinct proved positions and exact large public ids',async()=>{
 const id='9007199254740993', snapshot='a'.repeat(64), member=i=>'q1.'+i+'.'+snapshot+'.'+'b'.repeat(64);
 const rows=[0,1].map(i=>({mid:'Repeat',song:{mid:'Repeat',name:'T'},member:member(i)}));
 const data={id,offset:0,total:2,editable:true,title:'T',rows};
 const h=(over={})=>({account:{id:'current'},catalogRead(op,args){assert.equal(op,'qq.channel.playlistDetail.page.v1');assert.equal(JSON.stringify(args),'{}');return {status:200,data:{...data,...over}};},
  nativeCatalog:{qqOwnedMembers(){assert.fail('no fallback')}},http:{request(){assert.fail('no extra network')}}});
 const r=await p.playlistDetail(id,1,10,h());assert.deepEqual(Array.from(r.tracks.items,x=>x.id),['Repeat','Repeat']);assert.deepEqual(Array.from(r.memberIds),[member(0),member(1)]);
 for(const changed of [{id:'1'}, {offset:1},{rows:[rows[0],rows[0]]},{rows:[rows[0],{...rows[1],mid:'Other'}]}, {rows:[rows[0],{...rows[1],member:member(1).replace(snapshot,'d'.repeat(64))}]},{editable:false}])
  await assert.rejects(p.playlistDetail(id,1,10,h(changed)),{code:'CONFLICT'});
 const ro=await p.playlistDetail(id,1,10,h({editable:false,rows:rows.map(({member,...row})=>row)}));assert.equal(ro.memberIds,undefined);
 await assert.rejects(p.playlistDetail(id,1,10,{...h(),catalogRead(){throw {code:'CANCELLED'}}}),{code:'CANCELLED'});
});
