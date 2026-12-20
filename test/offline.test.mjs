import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
const plugin=vm.runInNewContext(readFileSync(new URL('../src/index.js',import.meta.url),'utf8')+'\nglobalThis.meloxPlugin');
test('QQ favorite plan cannot select a different directory or append extra songs',async()=>{
  const input={action:'favorite',song:'9007199254740993',songType:1,value:false,dirId:14};
  const plan=await plugin.libraryMutation(input);
  assert.equal(plan.operation,'DelSonglist');
  assert.deepEqual(JSON.parse(plan.payload),{dirId:201,tid:0,bFmtUtf8:true,v_songInfo:[{songId:input.song,songType:1}]});
  await assert.rejects(plugin.libraryMutation({...input,song:'1,2'}));
});
