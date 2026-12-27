import assert from 'node:assert/strict';
import test from 'node:test';
import { portraitLore } from "../src/portrait-lore.js?v=2.40.14";

test('portrait lore reads the linked profile and aliases without copying chat, disabled entries or unrelated people',async()=>{
  const books={
    主书:{entries:{
      0:{comment:'林雪 · 外貌',content:'姓名：林雪\n年龄：25\n外貌：黑色齐肩发，灰绿色眼睛。\n性格：很健谈\n秘密：不要发送'},
      1:{key:['林雪'],content:'发色：已废弃的紫色',disable:true},
      2:{comment:'其他人',content:'和林雪一起长大。\n外貌：蓝色眼睛'},
      3:{comment:'林雪 · 剧情',content:'她眨着眼睛和大家打招呼。'},
    }},
    附加:{entries:[{keys:['阿雪'],content:'发型：微卷，左侧有银色发夹。'}]},
    聊天:{entries:[{key:['林雪'],content:'肤色：浅色。'},{keys:['阿雪'],content:'发型：微卷，左侧有银色发夹。'}]},
  };
  const loads=[];
  const context={characterId:0,characters:[{name:'故事',avatar:'story.png',data:{extensions:{world:'主书'},
    character_book:{entries:[{keys:['林雪'],content:'外貌：过时的内嵌内容'}]}}}],
    getCharaAuxWorlds:(file,options)=>{
      assert.equal(file,'story');assert.equal(options.storedOnly,true);
      return ['主书','附加'];
    },
    chatWorldInfo:{getNames:()=>['聊天','主书']},
    loadWorldInfo:async key=>{loads.push(key);return books[key];},
    chat:[{mes:'不发送聊天记录'}]};
  const out=await portraitLore(context,'林雪',['阿雪']);
  assert.deepEqual(loads,['主书','附加','聊天']);
  assert.deepEqual(out.sources,loads);
  assert.deepEqual(out.passages,['年龄：25\n外貌：黑色齐肩发，灰绿色眼睛。','发型：微卷，左侧有银色发夹。','肤色：浅色。']);
});

test('embedded books, name boundaries, shared character lists and disabled entries',async()=>{
  const entries=[
    {keys:['Anna'],comment:'Anna',content:'Appearance: pink hair'},
    {keys:['Ann'],content:'green eyes',enabled:false},
    {content:'姓名：小青\n外貌：棕发\n姓名：Ann\nAppearance: silver hair, blue eyes\n姓名：小林\n外貌：黑发'},
  ];
  const ctx={characterId:0,characters:[{name:'杂货铺',data:{character_book:{entries}}}]};
  assert.deepEqual((await portraitLore(ctx,'Ann')).passages,['Appearance: silver hair, blue eyes']);
  await assert.rejects(portraitLore(ctx,'阿青'),/未找到/);
  await assert.rejects(portraitLore({},'Ann'),/没有关联/);
  const chat={chatMetadata:{world_info:'聊天'},loadWorldInfo:async()=>null};
  await assert.rejects(portraitLore(chat,'Ann'),/无法读取世界书/);
  await assert.rejects(portraitLore({...chat,loadWorldInfo:async()=>{throw new Error('test');}},'Ann'),/读取世界书.*失败/);
});

test('one entry with multiple trigger names keeps just the requested person',async()=>{
  const ctx={chatWorldInfo:{getNames:()=>['人物表']},loadWorldInfo:async()=>({entries:[
    {key:['林雪','小青'],content:'小青：绿发。\n林雪：black_hair, blue_eyes\n陈然：棕色短发。'},
  ]})};
  assert.deepEqual((await portraitLore(ctx,'林雪')).passages,['林雪：black_hair, blue_eyes']);
});

test('only the matching group member supplies a book and named placeholders stay scoped',async()=>{
  const context={groupId:0,groups:[{id:'0',members:['a.png','b.png']}],
    characters:['小青','小叶'].map((name,i)=>({name,avatar:i?'b.png':'a.png',data:{extensions:{world:name}}})),
    name1:'阿禾',loadWorldInfo:async name=>{
      assert.equal(name,'小叶');
      return {entries:[{comment:'{{char}}外貌',content:'长发，绿眼睛。'},{comment:'{{user}}外貌',content:'蓝色眼睛。'}]};
    }};
  assert.deepEqual((await portraitLore(context,'小叶')).passages,['长发，绿眼睛。']);
});
