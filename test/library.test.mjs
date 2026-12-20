import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
const plugin=vm.runInNewContext(readFileSync(new URL('../src/index.js',import.meta.url),'utf8')+'\nglobalThis.meloxPlugin');
test('linked QQ identity, private playlists and media id stay on the reviewed account',async()=>{
  const requests=[];
  const host={account:{id:'slot',accountId:'42'},http:{async request(r){
    requests.push(r);assert.equal(r.credential,'active');
    if(!r.body){assert.match(r.url,/^https:\/\/c6\.y\.qq\.com\//);return {status:200,body:JSON.stringify({code:0,data:{creator:{uin:42,nick:'Owner'}}})};}
    const req=JSON.parse(r.body);assert.equal(req.comm.authst,'{{var.jsonKey}}');
    const data=req.req_0.method==='GetPlaylistByUin'?{v_playlist:[{id:7,name:'Private'}]}:{midurlinfo:[{purl:'M500media1.mp3?vkey=fixture'}]};
    return {status:200,body:JSON.stringify({code:0,req_0:{code:0,data}})};
  }}};
  assert.equal((await plugin.accountSummary(host)).id,'42');
  assert.equal((await plugin.userPlaylists(1,20,host)).items[0].id,'7');
  assert.equal((await plugin.resolvePlayback({id:'track1',albumTrackId:'media1'},'standard',host)).actualQuality,'standard');
  assert.equal(JSON.parse(requests[2].body).req_0.param.filename[0],'M500media1.mp3');
  host.account.accountId='43';await assert.rejects(plugin.accountSummary(host),e=>e.code==='LOGIN_REQUIRED');
});
