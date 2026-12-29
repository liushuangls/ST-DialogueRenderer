import { CHARACTER_SHEET, IMAGE_REFERENCE, sheetName } from "../src/portrait-reference.js?v=2.46.0";
import { mergeAppearance } from "../src/appearance.js?v=2.46.0";
import { transparentEdges } from "../src/portrait-tool.js?v=2.46.0";
import { galleryAppearance } from "../src/portrait-tags.js?v=2.46.0";
import { portraitDownload } from "../server/webp.mjs?v=2.46.0";
import { readFile } from 'node:fs/promises';
import { imageHost } from "./image-host.js?v=2.46.0";
import { contentId } from "../src/portrait-sources.js?v=2.46.0";
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { ImageService } from "../src/image-service.js?v=2.46.0";
import { importExplore } from "../src/nai-import.js?v=2.46.0";
import { AvatarDB } from "../src/storage.js?v=2.46.0";
import { FORMATS, MODULES, PROMPT_IDS, moduleFor } from "../src/modules.js?v=2.46.0";
import { PUPPY_GROUPS } from "../src/puppy-stickers.js?v=2.46.0";
import { parseDialogueLine } from "../src/protocol.js?v=2.46.0";
import { STYLE_DEFAULTS } from "../src/config.js?v=2.46.0";
import { createExtension } from "../src/extension.js?v=2.46.0";
import { AvatarSync, GlobalStyleSync } from "../src/sync.js?v=2.46.0";

import { AVATAR_POOL_SCOPE, STICKER_SCOPE, buildColorConfigKey, getCurrentCharId } from "../src/context.js?v=2.46.0";
import { BUILTIN_PORTRAITS, groupedAvatarPool, pickPoolAvatar } from "../src/avatar-pool.js?v=2.46.0";

const PROMPT_ID = 'dialogue-renderer/protocol';
const tick = () => new Promise(resolve => setTimeout(resolve, 40));
async function fixture({ syncEnabled = false, settings } = {}) {
  const dom = new JSDOM('<div id="extensions_settings2"></div><div id="chat"><div class="mes" mesid="0"><div class="mes_text"><p>@say:A|平静|已经经过显示正则的内容</p></div></div></div>',
    { pretendToBeVisual: true, url: 'https://test.example/' });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document,
    localStorage: dom.window.localStorage, indexedDB: new IDBFactory(), IDBKeyRange });
  const events = new Map(); const prompts = new Map(); let saves = 0;
  const context = {
    chat: [{ mes: '@say:A|平静|原始内容' }], characterId: 0,
    characters: [{ avatar: 'card.png' }], name1: '测试用户', name2: '测试卡', chatId: 'test', extensionSettings: { dialogue_renderer:settings },
    eventTypes: { APP_READY: 'ready', CHAT_CHANGED: 'chat', CHAT_LOADED:'loaded', MESSAGE_RECEIVED:'received', GENERATION_ENDED:'done',
      GENERATION_AFTER_COMMANDS:'before', MESSAGE_EDITED:'edited', MESSAGE_SWIPED:'swiped', MESSAGE_DELETED:'deleted' },
    eventSource: {
      on(name, callback) { if (!events.has(name)) events.set(name, new Set()); events.get(name).add(callback); },
      removeListener(name, callback) { events.get(name)?.delete(callback); },
    },
    saveSettingsDebounced() { saves++; },
    setExtensionPrompt(key, text, position) { prompts.set(key, { text, position }); },
  };
  dom.window.SillyTavern = { getContext: () => context };
  const db = new AvatarDB();
  const app = createExtension({ getContext: () => context, document: dom.window.document, db, syncEnabled });
  app.start(); for (const callback of events.get('ready')) await callback(); await tick();
  return { dom, db, app, context, events, prompts, get saves() { return saves; },
    async close() { await app.dispose(); dom.window.close(); } };
}

test('one switch set per card survives a reload, while templates always apply their original switches', async () => {
  const f = await fixture({settings:{bankEnabled:false,imagesEnabled:false,modulePrompts:{chat:'自定义聊天'}}});
  const {context,app,dom,events}=f;
  const doc=dom.window.document;
  const get=selector=>doc.querySelector(selector);
  const saved=()=>context.extensionSettings.dialogue_renderer;
  const pick=async id=>{ get('[data-preset='+id+']').click(); await tick(); };
  const current=()=>saved().cardModules['card:card.png'];
  const slot=id=>f.prompts.get(PROMPT_IDS[id]).text;
  const change=async (patch,event='chat')=>{
    Object.assign(context,patch);
    for (const listener of events.get(event)) await listener();
    await tick();
  };
  let persisted;
  try {
    const raw='@chat:读书群|小雨|你好';
    context.chat[0].mes=raw;
    get('.mes_text').innerHTML='<p>'+raw+'</p>';
    await tick();
    await app.openManager({tab:'modules'});
    assert.equal(current(),undefined);
    assert.equal(get('#bd-bank').checked,false);
    assert.ok(get('.mes_text .bd-chat'));
    assert.equal(f.saves,0);
    const draft=get('[data-module=scene] textarea');
    draft.value='未保存的场景提示';
    draft.dispatchEvent(new dom.window.Event('input'));
    await pick('ancient');
    assert.equal(Object.keys(current()).length,14);
    assert.match(get('#bam-preset-hint').textContent,/古代/);
    assert.equal(get('#bam-module-count').textContent,'已选 4 / 14');
    assert.equal(get('.mes_text .bd-chat'),null);
    assert.equal(get('.mes_text').textContent,raw);
    assert.match(slot('say'),/@think:/);
    assert.match(slot('letter'),/@letter:/);
    assert.match(slot('scene'),/@scene:/);
    for (const id of ['chat','rtc','notify','sms','moment','post','news','bank','trend','memo','image']) assert.equal(slot(id),'',id);
    get('#bd-say').click(); await tick();
    assert.equal(slot('say'),'');
    assert.match(slot('think'),/@think:/);
    assert.equal(saved().enabled,true);
    assert.equal(saved().onlineEnabled,true);
    assert.equal(current().enabled,false);
    await pick('fantasy');
    assert.equal(get('#bam-module-count').textContent,'已选 5 / 14');
    assert.match(slot('memo'),/@diary:/);
    assert.match(slot('say'),/@think:/);
    get('#bd-online').click(); await tick();
    assert.ok(get('.mes_text .bd-chat'));
    assert.equal(slot('chat'),'自定义聊天');
    await pick('modern');
    assert.equal(get('#bam-module-count').textContent,'已选 14 / 14');
    assert.equal(get('#bd-image').checked,false);
    assert.equal(slot('image'),'');
    await pick('ancient');
    assert.match(slot('say'),/@think:/);
    assert.equal(slot('chat'),'');
    assert.equal(slot('memo'),'');
    await pick('fantasy');
    assert.equal(get('#bd-online').checked,false);
    get('#bd-online').click(); await tick();
    assert.equal(get('#bd-notify').checked,false);
    await app.setSettings({recentAiCount:7,masterEnabled:false});
    assert.ok([...f.prompts.values()].every(p=>!p.text));
    assert.equal(saved().notificationsEnabled,true);
    await app.setSettings({masterEnabled:true});
    assert.equal(slot('chat'),'自定义聊天');
    context.characters.push({avatar:'other.png'});
    const before=f.saves;
    await change({chatId:'other chat'});
    assert.equal(get('#bd-online').checked,true);
    assert.equal(get('#bd-notify').checked,false);
    await change({characterId:1},'loaded');
    assert.equal(saved().cardModules['card:other.png'],undefined);
    assert.match(slot('notify'),/@phone:/);
    assert.equal(get('#bd-bank').checked,false);
    assert.equal(f.saves,before);
    await pick('ancient');
    assert.equal(slot('chat'),'');
    assert.equal(get('.mes_text .bd-chat'),null);
    await change({characterId:0});
    assert.equal(get('#bd-online').checked,true);
    assert.equal(get('#bd-notify').checked,false);
    assert.ok(get('.mes_text .bd-chat'));
    assert.equal(slot('chat'),'自定义聊天');
    assert.equal(draft.value,'未保存的场景提示');
    assert.equal(context.chat[0].mes,raw);
    persisted=JSON.parse(JSON.stringify(saved()));
  } finally { await f.close(); }
  const again=await fixture({settings:persisted});
  try {
    assert.equal(again.app.controller.settings.notificationsEnabled,false);
    assert.equal(again.app.controller.settings.recentAiCount,7);
    assert.equal(again.prompts.get(PROMPT_IDS.chat).text,'自定义聊天');
    assert.equal(again.prompts.get(PROMPT_IDS.notify).text,'');
    assert.equal(again.saves,0);
  } finally { await again.close(); }
});

test('a direct change saves only this card, including the previous active selection on upgrade',async()=>{
  const legacy={preset:'ancient',edits:{ancient:{memosEnabled:true},modern:{bankEnabled:false}}};
  const f=await fixture({settings:{cardModules:{'card:card.png':legacy},bankEnabled:false}});
  const {context,app}=f;
  const get=selector=>f.dom.window.document.querySelector(selector);
  const saved=()=>context.extensionSettings.dialogue_renderer;
  const change=async id=>{
    context.characterId=id;
    for (const listener of f.events.get('chat')) await listener();
  };
  try {
    await app.openManager({tab:'modules'});
    assert.equal(get('#bd-online').checked,false);
    assert.equal(get('#bd-memo').checked,true);
    assert.equal(f.saves,0);
    context.characters.push({avatar:'other.png'});
    await change(1);
    assert.equal(get('#bd-online').checked,true);
    assert.equal(get('#bd-bank').checked,false);
    get('#bd-say').click();await tick();
    const other=saved().cardModules['card:other.png'];
    assert.equal(Object.keys(other).length,14);
    assert.equal(other.enabled,false);
    assert.equal(other.thoughtEnabled,true);
    assert.equal(other.bankEnabled,false);
    assert.equal(saved().enabled,true);
    assert.deepEqual(saved().cardModules['card:card.png'],legacy);
    await change(undefined);
    get('#bd-bank').click();await tick();
    assert.equal(saved().bankEnabled,true);
    await change(1);
    assert.equal(get('#bd-bank').checked,false);
    assert.equal(get('#bd-say').checked,false);
    await change(0);
    assert.equal(get('#bd-say').checked,true);
    get('#bd-online').click();await tick();
    const local=saved().cardModules['card:card.png'];
    assert.equal(local.onlineEnabled,true);
    assert.equal(local.memosEnabled,true);
    assert.equal(local.notificationsEnabled,false);
    assert.equal(local.edits,undefined);
    assert.deepEqual(saved().cardModules['card:other.png'],other);
    get('[data-preset=ancient]').click();await tick();
    assert.equal(get('#bd-online').checked,false);
    assert.equal(get('#bd-memo').checked,false);
  } finally {await f.close();}
});

test('all genres offer distinct switch sets and apply the matching prompt slots without changing global choices', async () => {
  const f=await fixture({settings:{onlineEnabled:false,thoughtEnabled:false}});
  const extra={
    modern:'chat rtc notify sms moment post news bank trend letter memo',
    ancient:'letter',fantasy:'letter memo',survival:'chat rtc notify sms news letter memo',
  };
  try {
    const panel=await f.app.openManager({tab:'modules'});
    const root=f.dom.window.document.querySelector('.bam-module-presets');
    const buttons=root.querySelectorAll('.bam-preset-grid button');
    assert.equal(buttons.length,Object.keys(extra).length);
    for (const button of buttons) {
      const {preset}=button.dataset;
      const enabled=['say','think','scene',...extra[preset].split(' ')];
      button.querySelector('strong').click();
      await tick();
      assert.equal(button.querySelector('small').textContent,enabled.length+' 项');
      for (const {id,key} of MODULES) {
        const on=enabled.includes(id) || id==='image';
        assert.equal(panel.getSettings()[key],on,preset+' '+id);
        assert.equal(!!f.prompts.get(PROMPT_IDS[id]).text,on && id!=='think',preset+' '+id);
      }
      assert.match(f.prompts.get(PROMPT_IDS.say).text,/@think:/);
      assert.equal(f.context.extensionSettings.dialogue_renderer.onlineEnabled,false);
      assert.equal(f.context.extensionSettings.dialogue_renderer.thoughtEnabled,false);
    }
    assert.equal(root.querySelector('[data-preset=global]'),null);
    assert.deepEqual(Object.keys(f.context.extensionSettings.dialogue_renderer.cardModules),['card:card.png']);
  } finally { await f.close(); }
});

test('a group owns its preset across speakers, missing identities only edit the global set', async () => {
  const f=await fixture();
  const {context,app,dom}=f;
  const get=s=>dom.window.document.querySelector(s);
  const switchChat=async patch=>{
    Object.assign(context,patch);
    for (const listener of f.events.get('chat')) await listener();
  };
  try {
    const panel=await app.openManager({tab:'modules'});
    await switchChat({groupId:0,groups:[{id:'0',name:'群聊 <b>甲</b>'}]});
    assert.match(get('.bam-preset-target').textContent,/<b>甲<\/b>/);
    assert.equal(get('.bam-preset-target b'),null);
    get('[data-preset=ancient]').click(); await tick();
    const prompt=()=>f.prompts.get(PROMPT_IDS.image).text;
    const preview=()=>get('[data-template=image] textarea').value;
    assert.match(prompt(),/@image:/);
    assert.doesNotMatch(prompt(),/动态、帖子、新闻|的配图紧跟原文/);
    assert.equal(preview(),prompt());
    get('#bd-news').click(); await tick();
    assert.match(prompt(),/新闻的配图紧跟原文/);
    assert.doesNotMatch(prompt(),/动态、帖子/);
    assert.equal(preview(),prompt());
    await switchChat({characterId:undefined});
    assert.equal(panel.getSettings().onlineEnabled,false);
    assert.equal(context.extensionSettings.dialogue_renderer.cardModules['group:0'].newsEnabled,true);
    await switchChat({groupId:null});
    assert.equal(get('.bam-preset-grid').hidden,true);
    assert.equal(panel.getSettings().onlineEnabled,true);
    assert.match(prompt(),/朋友圈动态、帖子、新闻.*两栏 @image:出镜角色\|画面描述/);
    assert.match(f.prompts.get(PROMPT_IDS.chat).text,/仅私聊和群聊发图用四栏 @image:会话\|发送者/);
    assert.match(f.prompts.get(PROMPT_IDS.post).text,/职业写入简介/);
    assert.equal(preview(),prompt());
    get('#bd-scene').click(); await tick();
    assert.equal(context.extensionSettings.dialogue_renderer.sceneEnabled,false);
    await switchChat({characterId:0});
    assert.equal(get('.bam-preset-grid').hidden,false);
    assert.equal(panel.getSettings().sceneEnabled,false);
    await switchChat({groupId:0});
    assert.equal(panel.getSettings().sceneEnabled,true);
    assert.equal(panel.getSettings().onlineEnabled,false);
    await assert.rejects(app.setSettings({onlineEnabled:'bad'}),/角色卡模块开关/);
    assert.equal(panel.getSettings().onlineEnabled,false);
    assert.deepEqual(Object.keys(context.extensionSettings.dialogue_renderer.cardModules),['group:0']);
  } finally { await f.close(); }
});

test('online chat has an independent persisted switch, injection and rendering lifecycle', async () => {
  const f = await fixture();
  const online = 'dialogue-renderer/online-chat';
  try {
    const doc = f.dom.window.document;
    assert.equal(doc.querySelector('.bd-settings #bd-online'),null);
    await f.app.openManager({tab:'modules'});
    const toggle = doc.querySelector('#bam-tab-modules #bd-online');
    const message = doc.querySelector('.mes_text');
    const original = '@say:A|平静|好的\n@chat:读书群|测试用户|你好';
    f.context.chat[0].mes = original;
    message.innerHTML = '<p>' + original.replace('\n', '<br>') + '</p>';
    await tick();
    assert.equal(toggle.checked, true);
    assert.match(f.prompts.get(online).text, /@chat:/);
    assert.ok(message.querySelector('.bd-chat'));
    toggle.click(); await tick();
    assert.equal(toggle.checked, false);
    assert.equal(f.context.extensionSettings.dialogue_renderer.onlineEnabled, true);
    assert.equal(f.context.extensionSettings.dialogue_renderer.cardModules['card:card.png'].onlineEnabled,false);
    assert.equal(f.prompts.get(online).text, '');
    const normalPrompt = f.prompts.get(PROMPT_ID).text;
    assert.equal(message.querySelector('.bd-chat'), null);
    toggle.click(); await tick();
    assert.equal(f.context.extensionSettings.dialogue_renderer.onlineEnabled, true);
    assert.equal(f.context.extensionSettings.dialogue_renderer.cardModules['card:card.png'].onlineEnabled,true);
    assert.equal(f.prompts.get(PROMPT_ID).text, normalPrompt);
    assert.match(f.prompts.get(online).text, /@chat:/);
    assert.equal(message.querySelectorAll('.bd-chat,.dc-msg').length, 2);
    assert.equal(message.querySelector('.bd-chat-row').dataset.own, 'true');
    await f.app.setSettings({ enabled:false });
    assert.equal(f.prompts.get(PROMPT_ID).text, '');
    assert.match(f.prompts.get(online).text, /@chat:/);
    assert.equal(message.querySelector('.dc-msg'), null);
    assert.ok(message.querySelector('.bd-chat'));
    f.context.name1 = '新用户';
    f.app.controller.reconcile();
    assert.equal(message.querySelector('.bd-chat-row').dataset.own, 'false');
    message.innerHTML = '<p>@chat:读书群|我|第二条消息</p>';
    await tick();
    assert.equal(message.querySelector('.bd-chat-text').textContent, '第二条消息');
    await f.app.setSettings({ onlineEnabled:false });
    assert.equal(message.innerHTML, '<p>@chat:读书群|我|第二条消息</p>');
    assert.equal(f.prompts.get(online).text, '');
    assert.equal(f.context.chat[0].mes, original);
    await f.app.setSettings({ onlineEnabled:true });
  } finally {
    await f.close();
    assert.equal(f.prompts.get(online).text, '');
  }
});

test('default injection covers every record with parseable fields and keeps disabled modules out', async () => {
  const f = await fixture();
  const slot = id => f.prompts.get(PROMPT_IDS[id]).text;
  const records = () => MODULES.flatMap(m=>slot(m.id).split('\n').filter(line=>line.startsWith('@')));
  try {
    for (const {key} of [...MODULES,...PUPPY_GROUPS]) {
      assert.equal(f.context.extensionSettings.dialogue_renderer[key],true,key);
    }
    assert.equal(slot('think'),'');
    assert.match(slot('say'),/@think:/);
    assert.match(slot('chat'),/原生 Emoji/);
    assert.match(slot('image'),/主动地配图/);
    assert.match(slot('image'),/独特魅力.*日常.*反差感/);
    assert.match(slot('image'),/优先画关键互动.*场景变化.*相似瞬间择优.*不为配图改变剧情/);
    assert.match(slot('image'),/画面描述应独立、具体/);
    assert.match(slot('image'),/景别、视角、构图、光影和色调/);
    assert.match(slot('image'),/多人同框.*位置.*视线.*互动关系/);
    assert.match(slot('image'),/造型.*服装.*时间.*环境连续一致/);
    assert.doesNotMatch(slot('image'),/最有画面感的一刻|[一1]\s*张|算在内/);
    const seen = new Set();
    for (const line of records()) {
      const entry = parseDialogueLine(line);
      assert.equal(entry.kind,'dialogue',line);
      assert.equal(line.split('|').length,FORMATS[entry.type].length,line);
      seen.add(entry.type);
    }
    assert.deepEqual(seen,new Set(Object.keys(FORMATS)));
    for (const group of PUPPY_GROUPS) {
      for (const {action} of group.items) assert.ok(slot('chat').includes(action),action);
    }
    for (const {id,key} of MODULES) {
      await f.app.setSettings({[key]:false,...(id==='say'?{thoughtEnabled:true}:{})});
      assert.equal(slot(id),'');
      const types = new Set(records().map(line=>parseDialogueLine(line).type));
      for (const type of seen) {
        assert.equal(types.has(type),moduleFor(type).id!==id,`${id} off: ${type}`);
      }
      await f.app.setSettings({[key]:true});
    }
    const custom='仅按我的要求配图。';
    await f.app.setSettings({modulePrompts:{image:custom}});
    assert.equal(slot('image'),custom);
  } finally { await f.close(); }
});

test('bank module only injects its static format and shows no current-account ledger',async()=>{
  const f=await fixture();
  const slot=()=>f.prompts.get(PROMPT_IDS.bank).text;
  const emit=async (event,...args)=>{
    for (const fn of f.events.get(event) || []) await fn(...args);
  };
  try {
    const format=MODULES.find(m=>m.id==='bank').prompt;
    assert.equal(slot(),format);
    const {chat}=f.context;
    chat[0].mes='@bank:我|初夏银行|0706|CNY|15000';
    chat.push({mes:'几个月后。\n@bank:小叶|分行|0523|JPY|83000\n@txn:周五|稿费|+5000'});
    await emit('received',1,'normal');
    for (const mode of ['normal','swipe','regenerate']) {
      await emit('before',mode);
      assert.equal(slot(),format);
      await emit('done');
    }
    chat[0].mes='@bank:我|-|-|CNY|23000';
    await emit('edited',0);
    await emit('swiped',1);
    chat.pop();await emit('deleted');
    assert.equal(slot(),format);
    const panel=await f.app.openManager({tab:'modules'});
    const bank=f.dom.window.document.querySelector('[data-module=bank]');
    bank.querySelector('.bam-module-open').click();
    assert.doesNotMatch(bank.textContent,/当前聊天账户|23,000/);
    assert.equal(bank.querySelectorAll('.bd-bank-row').length,3);
    bank.querySelector('.bam-examples button:last-child').click();
    assert.equal(bank.querySelectorAll('.bd-bank').length,1);
    assert.equal(bank.querySelector('.bd-bank-ledger'),null);
    bank.querySelector('#bd-bank').click();await tick();
    assert.equal(slot(),'');
    assert.equal(f.context.extensionSettings.dialogue_renderer.bankEnabled,true);
    assert.equal(f.context.extensionSettings.dialogue_renderer.cardModules['card:card.png'].bankEnabled,false);
    assert.match(f.prompts.get(PROMPT_IDS.chat).text,/@chat:/);
    bank.querySelector('#bd-bank').click();await tick();
    assert.equal(slot(),format);
    panel.close();
    await f.app.setSettings({masterEnabled:false});
    assert.equal(slot(),'');
    const custom='按剧情给出余额。';
    await f.app.setSettings({masterEnabled:true,modulePrompts:{bank:custom}});
    assert.equal(slot(),custom);
    f.context.chat=[]; f.context.chatId='other';
    await emit('chat');await tick();
    assert.equal(slot(),custom);
  } finally {await f.close();}
  assert.equal(slot(),'');
});

test('chat keeps native emoji and scopes the puppy and custom sticker prompts independently', async () => {
  const f = await fixture();
  const prompt = () => f.prompts.get('dialogue-renderer/online-chat').text;
  try {
    assert.match(prompt(), /原生 Emoji/);
    assert.doesNotMatch(prompt(), /QQ|猫咪|类脑|\[微笑\]/);
    assert.match(prompt(), /@sticker:会话\|姓名\|线条小狗:动作\n.*开心.*贴贴/);
    const content=f.dom.window.document.querySelector('.mes_text');
    f.context.chat[0].mes='@sticker:群|我|线条小狗:开心';
    content.innerHTML='<p>'+f.context.chat[0].mes+'</p>';
    await tick();
    assert.ok(content.querySelector('.bd-puppy'));
    await f.app.setSettings({puppyDailyEnabled:false});
    assert.doesNotMatch(prompt(),/开心/);
    assert.match(prompt(),/贴贴/);
    assert.equal(content.querySelector('.bd-puppy'),null);
    assert.equal(f.context.extensionSettings.dialogue_renderer.puppyDailyEnabled,false);
    await f.app.setSettings({puppySocialEnabled:false});
    assert.doesNotMatch(prompt(),/贴贴/);
    assert.match(prompt(),/偷看.*早安/);
    await f.app.setSettings({puppyReactionEnabled:false});
    assert.doesNotMatch(prompt(),/偷看/);
    assert.match(prompt(),/早安/);
    await f.app.setSettings({puppyCompanyEnabled:false});
    assert.doesNotMatch(prompt(),/@sticker:|线条小狗/);
    await f.db.add(STICKER_SCOPE,'晚安',new Blob(['gif'],{type:'image/gif'}));
    await f.app.refresh();
    assert.match(prompt(), /@sticker:会话\|姓名\|表情名\n.*晚安/);
    assert.match(prompt(), /原生 Emoji/);
    const custom = '自定义在线聊天';
    await f.app.setSettings({puppyDailyEnabled:true,modulePrompts:{chat:custom}});
    assert.equal(prompt(),custom);
    await f.db.delete(STICKER_SCOPE,'晚安');
    await f.app.setSettings({puppyDailyEnabled:false,modulePrompts:{}});
    assert.match(prompt(), /原生 Emoji/);
    assert.doesNotMatch(prompt(), /@sticker:|晚安/);
  } finally { await f.close(); }
});

test('assigned avatars override the card pool and legacy mood images are ignored', async () => {
  const f = await fixture();
  try {
    const { assets } = f.app;
    const card = getCurrentCharId();
    const file = new Blob(['uploaded portrait'], { type: 'image/png' });
    await f.db.add(AVATAR_POOL_SCOPE, 'custom', file, { fileName: '自选.png', poolGroup: 'simple' });
    await f.app.refresh();
    const otherCard = card + 'b';
    const pool = (await groupedAvatarPool(f.db)).find(group => group.id === 'simple').items;
    assert.deepEqual(['simple','anime','ghibli','jrpg','real'].map(group => BUILTIN_PORTRAITS.filter(item => item.group === group).length), [10,50,20,10,0]);
    const names = Array.from({length:300}, (_,i) => '人物' + i);
    assert.ok(names.some(name => pickPoolAvatar(pool, card, name).id !== pickPoolAvatar(pool, otherCard, name).id));
    const name = names.find(name => pickPoolAvatar(pool, card, name).uploadKey === 'custom');
    assert.ok(name, 'uploaded entries participate in automatic allocation');
    const auto = await assets.resolve(name, '平静');
    assert.equal(auto.avatar, await f.db.getBlobUrl(AVATAR_POOL_SCOPE, 'custom'));
    assert.equal(pickPoolAvatar([...pool].reverse(), card, name).id, auto.poolId);
    assert.equal((await assets.resolve(name, '开心')).avatar, auto.avatar);
    await f.db.add('_global_', name, file);
    await f.app.refresh();
    assert.equal((await assets.resolve(name, '平静')).avatar, await f.db.getBlobUrl('_global_', name));
    await f.db.add(card, name, file);
    await f.db.addMoodAvatar(card, name, 'mood-calm', new Blob(['legacy'],{type:'image/png'}));
    await f.app.refresh();
    assert.equal((await assets.resolve(name)).avatar, await f.db.getBlobUrl(card, name));
    assert.equal(await (await f.db.getMoodAvatar(card,name,'mood-calm')).imageBlob.text(),'legacy');
    assert.equal((await assets.resolve(name, '开心')).avatar, await f.db.getBlobUrl(card, name));
  } finally { await f.close(); }
});

test('automatic portraits follow current simple-group membership, including moves, renames and empty groups', async () => {
  const f = await fixture();
  try {
    const moveSimpleToAnime = Object.fromEntries(BUILTIN_PORTRAITS.filter(item => item.group === 'simple')
      .map(item => ['item:' + item.id, 'anime']));
    await f.db.editPoolLayout(() => ({...moveSimpleToAnime, 'item:anime01.webp':'simple', 'group:simple':{name:'默认', order:3}}));
    await f.app.refresh();
    assert.equal((await f.app.assets.resolve('甲', '平静')).poolId, 'anime01.webp');
    await f.db.editPoolLayout(() => ({'item:anime01.webp':'anime'}));
    await f.app.refresh();
    assert.equal((await f.app.assets.resolve('甲', '平静')).avatar, null);
    await f.db.editPoolLayout(() => ({'item:s01.png':'simple', 'group:simple':false}));
    await f.app.refresh();
    assert.equal((await f.app.assets.resolve('甲', '平静')).avatar, null);
  } finally { await f.close(); }
});

test('extension toggles generated prompt and rendering together while preserving host data', async () => {
  const f = await fixture();
  try {
    assert.equal(f.app.panel, undefined, 'manager must stay lazy until opened');
    assert.equal(f.prompts.get(PROMPT_ID).position, 1);
    assert.match(f.prompts.get(PROMPT_ID).text, /@think:/);
    assert.ok(f.prompts.get(PROMPT_ID).text.length < 600);
    assert.equal(f.dom.window.document.querySelector('.dc-msg-text-content').textContent, '已经经过显示正则的内容');
    assert.equal(f.context.chat[0].mes, '@say:A|平静|原始内容');
    await f.db.add('_global_', 'A', new Blob(['image-bytes']));
    await f.app.setSettings({ enabled: false });
    assert.equal(f.prompts.get(PROMPT_ID).text, '');
    assert.equal(f.dom.window.document.querySelectorAll('.dc-msg').length, 0);
    assert.equal(await (await f.db.get('_global_', 'A')).imageBlob.text(), 'image-bytes');
    assert.equal(f.saves, 1);
    await f.app.setSettings({ enabled: true, recentAiCount: 1 });
    assert.equal(f.dom.window.document.querySelectorAll('.dc-msg').length, 1);
    assert.match(f.prompts.get(PROMPT_ID).text, /@say:/);
  } finally {
    await f.app.dispose();
    assert.equal(f.prompts.get(PROMPT_ID).text, '');
    assert.equal([...f.events.values()].reduce((sum, callbacks) => sum + callbacks.size, 0), 0);
    f.dom.window.close();
  }
});

test('history cache restores the open settings and draft, and a later permanent unload still disposes', async () => {
  const f = await fixture();
  try {
    const win = f.dom.window;
    const doc = win.document;
    const manager = await f.app.openManager();
    await manager._switchTab('modules');
    const editor = doc.getElementById('bam-prompt-template');
    const prompt = f.prompts.get(PROMPT_ID).text;
    editor.value = '尚未保存的提示词';
    editor.dispatchEvent(new win.Event('input', { bubbles: true }));
    for (let visit = 0; visit < 2; visit++) {
      win.dispatchEvent(new win.PageTransitionEvent('pagehide', { persisted: true }));
      win.dispatchEvent(new win.PageTransitionEvent('pageshow', { persisted: true }));
      await tick();
      assert.equal(doc.querySelectorAll('.bd-settings').length, 1);
      assert.equal(doc.getElementById('bam-prompt-template'), editor);
      assert.equal(editor.value, '尚未保存的提示词');
      assert.equal(f.prompts.get(PROMPT_ID).text, prompt);
    }
    await manager._savePrompt();
    assert.equal(f.prompts.get(PROMPT_ID).text, editor.value);
    win.dispatchEvent(new win.PageTransitionEvent('pagehide', { persisted: false }));
    await tick();
    assert.equal(doc.querySelector('.bd-settings'), null);
    assert.equal(doc.getElementById('bam-panel'), null);
    assert.equal(f.prompts.get(PROMPT_ID).text, '');
  } finally { await f.close(); }
});

test('returning to the foreground or reconnecting syncs resources without rebuilding messages', async t => {
  let syncs = 0;
  t.mock.method(AvatarSync.prototype, 'refreshCurrentScope', async () => { syncs++; });
  t.mock.method(GlobalStyleSync.prototype, 'refresh', async () => {});
  const f = await fixture({ syncEnabled: true });
  try {
    const doc = f.dom.window.document;
    const content = doc.querySelector('.mes_text');
    const bubble = content.querySelector('.dc-msg');
    const body = content.querySelector('.dc-msg-text-content');
    const changes = [];
    const observer = new f.dom.window.MutationObserver(records => changes.push(...records));
    observer.observe(content, { childList: true, attributes: true, subtree: true });
    const initialSyncs = syncs;
    for (let i = 0; i < 3; i++) {
      Object.defineProperty(doc, 'visibilityState', { configurable: true, value: 'hidden' });
      doc.dispatchEvent(new f.dom.window.Event('visibilitychange')); await tick();
      assert.equal(syncs, initialSyncs + i);
      Object.defineProperty(doc, 'visibilityState', { configurable: true, value: 'visible' });
      doc.dispatchEvent(new f.dom.window.Event('visibilitychange')); await tick();
      assert.equal(content.querySelector('.dc-msg'), bubble);
      assert.equal(content.querySelector('.dc-msg-text-content'), body);
      assert.equal(content.classList.contains('bd-content'), true);
    }
    f.dom.window.dispatchEvent(new f.dom.window.Event('online')); await tick();
    assert.equal(syncs, initialSyncs + 4);
    assert.equal(content.querySelector('.dc-msg'), bubble);
    assert.equal(changes.length, 0, 'unchanged resources must not mutate the chat DOM');
    observer.disconnect();
  } finally { await f.close(); }
});

test('closing unsaved preview restores saved styles without refreshing fonts for size changes', async () => {
  const f = await fixture();
  try {
    const manager = await f.app.openManager(); await manager._switchTab('style');
    const doc = f.dom.window.document;
    const initialBubble = doc.querySelector('.dc-msg');
    let fontSyncs = 0; const syncFonts = f.app.assets.syncFonts.bind(f.app.assets);
    f.app.assets.syncFonts = (...args) => { fontSyncs++; return syncFonts(...args); };
    const input = doc.getElementById('bam-range-dialogue-font');
    input.value = '20'; input.dispatchEvent(new f.dom.window.Event('input', { bubbles:true })); await tick();
    input.value = '21'; input.dispatchEvent(new f.dom.window.Event('input', { bubbles:true })); await tick();
    assert.equal(doc.querySelector('.mes_text').style.getPropertyValue('--bd-dialogue-size'), '19px');
    assert.equal(doc.querySelector('.dc-msg'), initialBubble);
    assert.equal(fontSyncs, 0);
    manager.close(); await tick();
    assert.equal(f.app.assets.settings.style_dialogueFontSize, STYLE_DEFAULTS.style_dialogueFontSize);
    assert.equal(doc.querySelector('.mes_text').style.getPropertyValue('--bd-dialogue-size'), '15px');
    assert.equal(await f.db.getConfig('style_dialogueFontSize'), null);
    assert.equal(doc.querySelector('.dc-msg'), initialBubble);
    assert.equal(fontSyncs, 0);
  } finally { await f.close(); }
});

test('saving styles commits the draft and closing restores the new saved baseline', async () => {
  const f = await fixture();
  try {
    const manager = await f.app.openManager(); await manager._switchTab('style');
    const input = f.dom.window.document.getElementById('bam-range-dialogue-font');
    input.value = '20'; input.dispatchEvent(new f.dom.window.Event('input', { bubbles:true })); await tick();
    await manager._saveCurrentStyleSettings(); manager.close(); await tick();
    assert.equal(await f.db.getConfig('style_narrationFontSize'), 20);
    assert.equal(await f.db.getConfig('style_dialogueFontSize'), 18);
    assert.equal(f.dom.window.document.querySelector('.mes_text').style.getPropertyValue('--bd-dialogue-size'), '18px');
  } finally { await f.close(); }
});

test('legacy size settings use the same reading size in chat, preview and exported styles', async () => {
  const f = await fixture();
  try {
    await f.db.setConfig('style_dialogueFontSize', 16);
    await f.app.refresh();
    assert.equal(f.app.assets.settings.style_narrationFontSize, 18);
    await f.db.setConfig('style_narrationFontSize', 17);
    await f.db.setConfig('style_dialogueFontSize', 17);
    await f.app.refresh();
    const manager = await f.app.openManager(); await manager._switchTab('style');
    const doc = f.dom.window.document;
    for (const root of [doc.querySelector('.mes_text'), doc.getElementById('bam-reading-sample')]) {
      assert.equal(root.style.getPropertyValue('--bd-dialogue-size'), '15px');
    }
    assert.equal((await f.db.exportStyleSettings()).settings.style_dialogueFontSize, 15);
  } finally { await f.close(); }
});

test('palette and font choices preserve saved geometry, preview in place and round-trip through style backup', async () => {
  const f = await fixture();
  try {
    await f.db.setConfig('style_avatarSize', 100);
    await f.db.setConfig('style_narrationLineHeight', 2.15);
    await f.db.setConfig('style_narrationFontSize', 17);
    await f.app.refresh();
    const manager = await f.app.openManager(); await manager._switchTab('style');
    const doc = f.dom.window.document;
    const root = doc.querySelector('.mes_text');
    const bubble = root.querySelector('.dc-msg');
    const choices = [...doc.querySelectorAll('input[name="bam-palette"]')];
    assert.deepEqual(choices.map(input=>input.closest('label').textContent), ['白天','黑夜']);
    choices.find(input=>input.value==='light').click();
    doc.querySelector('input[name="bam-reading-font"][value="BD LXGW WenKai"]').click();
    assert.equal(root.style.getPropertyValue('--bd-paper'), 'transparent');
    assert.match(root.style.getPropertyValue('--bd-dialogue-font'), /BD LXGW WenKai/);
    assert.equal(root.style.getPropertyValue('--bd-narration-size'), '17px');
    assert.equal(root.style.getPropertyValue('--bd-avatar-size'), '100px');
    assert.equal(root.querySelector('.dc-msg'), bubble);
    manager.close(); await tick();
    assert.equal(root.style.getPropertyValue('--bd-paper'), '#2C2C2C');
    await f.app.openManager(); await manager._switchTab('style');
    doc.querySelector('input[name="bam-palette"][value="light"]').click();
    assert.equal(root.style.getPropertyValue('--bd-paper'), 'transparent');
    assert.equal(doc.getElementById('bam-reading-sample').style.backgroundColor, 'rgb(255, 255, 255)');
    doc.querySelector('input[name="bam-reading-font"][value="BD Noto Serif SC"]').click();
    await manager._saveCurrentStyleSettings();
    assert.equal(root.style.getPropertyValue('--bd-paper'), 'transparent');
    const backup = await f.db.exportStyleSettings();
    assert.equal(backup.settings.style_textColorMode, 'light');
    assert.equal(backup.settings.style_nameFontFamily, 'BD Noto Serif SC');
    await f.db.setConfig('style_textColorMode', 'dark');
    await f.db.importFromFile(new Blob([JSON.stringify(backup)]), '_global_');
    assert.equal(await f.db.getConfig('style_textColorMode'), 'light');
    assert.equal(await f.db.getConfig('style_narrationLineHeight'), 2.15);
    assert.equal(await f.db.getConfig('style_avatarSize'), 100);
    await manager._loadStyleSettings();
    await manager._resetStyleDefaults();
    assert.equal(root.style.getPropertyValue('--bd-narration-line-height'), '1.85');
    assert.equal(root.style.getPropertyValue('--bd-narration-font'), '"SimHei", "Heiti SC", "STHeiti", "WenQuanYi Zen Hei", "Microsoft YaHei", sans-serif');
    assert.equal(await f.db.getConfig('style_narrationLineHeight'), 2.15, 'reset is a preview until saved');
  } finally { await f.close(); }
});

test('the joint prompt editor saves the exact template without mood controls', async () => {
  const f = await fixture();
  try {
    const manager = await f.app.openManager(); await manager._switchTab('modules');
    const doc = f.dom.window.document;
    const editor = doc.getElementById('bam-prompt-template');
    const initial = f.prompts.get(PROMPT_ID).text;
    assert.equal(editor.readOnly, false);
    assert.equal(editor.value, initial);
    assert.equal(doc.querySelectorAll('#bam-dialogue-template textarea').length, 1);
    assert.equal(doc.getElementById('bam-btn-export').style.display, '');
    const custom = '  @say:姓名|情绪|正文\n用户角色用 {{user}}。多用简洁自然的对话。\n';
    editor.value = custom; editor.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    assert.equal(doc.getElementById('bam-prompt-length').textContent, custom.length + ' 字符');
    await manager._switchTab('style'); await manager._switchTab('modules');
    assert.equal(doc.getElementById('bam-prompt-template').value, custom);
    assert.equal(doc.querySelector('#bam-avatar-moods,.bam-mood-word-delete,#bam-btn-save-mood'),null);
    assert.equal(await f.db.getConfig('prompt_template'), null, 'draft must not save');
    assert.equal(f.prompts.get(PROMPT_ID).text, initial, 'draft must not change injection');
    await manager._savePrompt();
    assert.equal(await f.db.getConfig('prompt_template'), custom);
    assert.equal(await f.db.getConfig('mood_config'),null);
    assert.equal(f.prompts.get(PROMPT_ID).text, custom);
  } finally { await f.close(); }
});

test('closing discards unsaved prompt edits and restoring defaults takes effect only after saving', async () => {
  const f = await fixture();
  const previousConfirm = globalThis.confirm;
  try {
    const manager = await f.app.openManager(); await manager._switchTab('modules');
    const doc = f.dom.window.document;
    const initial = doc.getElementById('bam-prompt-template').value;
    const edit = text => {
      const input = doc.getElementById('bam-prompt-template');
      input.value = text; input.dispatchEvent(new f.dom.window.Event('input', { bubbles: true }));
    };
    const custom = '\n@say:姓名|情绪|正文\n简洁自然。\n';
    edit(custom); await manager._savePrompt();
    edit('尚未保存的改动'); manager.close(); await tick();
    await f.app.openManager(); await manager._switchTab('modules');
    assert.equal(doc.getElementById('bam-prompt-template').value, custom);
    assert.equal(f.prompts.get(PROMPT_ID).text, custom);
    globalThis.confirm = () => true;
    doc.getElementById('bam-btn-reset-prompt').click();
    assert.equal(doc.getElementById('bam-prompt-template').value, initial);
    assert.equal(f.prompts.get(PROMPT_ID).text, custom);
    await manager._savePrompt();
    assert.equal(f.prompts.get(PROMPT_ID).text, initial);
  } finally {
    globalThis.confirm = previousConfirm;
    await f.close();
  }
});

test('settings navigation preserves unsaved prompt edits until save', async () => {
  const f = await fixture();
  try {
    const manager = await f.app.openManager();
    const { document: doc, KeyboardEvent, Event } = f.dom.window;
    const avatar = doc.getElementById('bam-nav-avatar');
    avatar.dispatchEvent(new KeyboardEvent('keydown', { key:'Home' }));
    await tick();
    assert.equal(manager.currentTab, 'modules');
    assert.equal(doc.getElementById('bam-nav-mood'),null);
    assert.equal(doc.querySelector('#bam-tab-bar [aria-selected=true]').id, 'bam-nav-modules');
    assert.equal(doc.querySelector('#bam-btn-export').textContent, '导出对白与心声提示词');
    const editor = doc.querySelector('#bam-prompt-template');
    const original = editor.value;
    editor.value += '\n只写一段。';
    editor.dispatchEvent(new Event('input',{bubbles:true}));
    doc.querySelector('#bam-expand-prompt').click();
    assert.equal(doc.querySelector('#bam-expand-prompt').getAttribute('aria-expanded'), 'true');
    doc.querySelector('#bam-expand-prompt').click();
    await manager._switchTab('avatar');
    assert.equal(doc.querySelector('#bam-prompt-template'), editor);
    assert.equal(f.prompts.get(PROMPT_ID).text, original);
    const dialog = doc.getElementById('bam-container');
    f.dom.window.confirm = () => false;
    dialog.dispatchEvent(new Event('cancel', {cancelable:true}));
    assert.ok(dialog.isConnected);
    assert.equal(doc.querySelector('#bam-prompt-template').value, original + '\n只写一段。');
    assert.equal(f.prompts.get(PROMPT_ID).text,original);
    assert.equal(doc.getElementById('bam-btn-save-prompt').disabled,false);
    await manager._savePrompt();
    assert.equal(f.prompts.get(PROMPT_ID).text, editor.value);
    doc.querySelector('#bam-btn-close').click();
    assert.equal(dialog.isConnected, false);
  } finally { await f.close(); }
});

test('role lists and batch assignment separate current speakers from saved global roles', async () => {
  const f = await fixture();
  try {
    const doc = f.dom.window.document;
    const card = getCurrentCharId();
    f.context.chat = [{name:f.context.name2,mes:'开场白'}, {name:f.context.name2,mes:'@say:小叶|微笑|你好'}];
    await f.app.setSettings({portraitRules:{
      [card]:{appearances:[{name:'本卡档案',tags:'black hair',locked:false}]},
      _global_:{appearances:[{name:'共享档案',tags:'blue eyes',locked:false}],aliases:[{name:'共享角色',aliases:['小蓝']}]},
    }});
    await f.db.add(card,'本卡头像',null,{builtinFile:'anime01.webp'});
    await f.db.add('_global_','共享头像',null,{builtinFile:'anime03.webp'});
    const panel = await f.app.openManager();
    const names = () => [...doc.querySelectorAll('#bam-avatar-list .bam-avatar-item')].map(row=>row.dataset.name).sort();
    const batch = () => [...doc.querySelectorAll('#bam-role-list .bam-persons input')].map(input=>input.value).sort();
    const expected = ['小叶','本卡头像','本卡档案'].sort();
    assert.deepEqual(names(),expected);
    assert.deepEqual(batch(),['小叶','本卡档案'].sort());
    panel._row('小叶').querySelector('.bam-btn-actions').click();
    await panel._refreshList();
    assert.equal(panel._row('小叶').querySelector('.bam-row-edit').hidden,false);
    panel._row('小叶').querySelector('.bam-btn-aliases').click();
    doc.querySelector('input[name=bam-target-scope][value=global]').click();
    assert.deepEqual(names(),[]);
    assert.deepEqual(batch(),[]);
    assert.equal(doc.getElementById('bam-role-editor').hidden,true);
    await tick();
    assert.deepEqual(names(),['共享头像','共享档案','共享角色'].sort());
    assert.deepEqual(batch(),['共享档案','共享角色'].sort());
    doc.querySelector('input[name=bam-target-scope][value=character]').click();
    await tick();
    assert.deepEqual(names(),expected);
    assert.equal(panel._row('小叶').querySelector('.bam-row-edit').hidden,true);
  } finally { await f.close(); }
});

test('opening a group speaker from chat keeps group tags separate from shared role settings', async () => {
  const f = await fixture();
  try {
    const doc = f.dom.window.document;
    f.context.groupId = '2';
    await f.app.setSettings({portraitRules:{
      'group:2':{appearances:[{name:'林雪',tags:'black hair'},{name:'群成员',tags:'red hair'}]},
      _global_:{appearances:[{name:'林雪',tags:'blue eyes'}]},
    }});
    const panel = await f.app.openManager();
    assert.equal(panel._row('群成员'),undefined);
    assert.equal(panel._row('A'),undefined);
    panel._row('林雪').querySelector('.bam-person-design').click();
    await tick();
    assert.equal(doc.querySelector('.bam-tag-content').value,'blue eyes');
    panel.close();
    await f.app.openManager({speaker:'林雪'});
    await tick();
    assert.equal(doc.querySelector('.bam-tag-content').value,'black hair');
  } finally { await f.close(); }
});

test('rapid speaker opens share one interactive manager, use the final target and leave no inert layers',async()=>{
  const f=await fixture();
  try {
    const doc=f.dom.window.document;
    const open=name=>f.app.openManager({speaker:name});
    const [,panel]=await Promise.all([open('阿言'),open('小雨'),open('小雨')]);
    await tick();
    assert.equal(doc.querySelectorAll('#bam-container').length,1);
    assert.equal(doc.querySelectorAll('.bam-design').length,1);
    assert.equal(doc.querySelector('.bam-design-name').textContent,'小雨');
    const design=doc.querySelector('.bam-design');
    const goal=design.querySelector('#bam-avatar-goal');
    goal.value='保留这次修改';
    panel.roles.open('小雨');
    await open('小雨');
    assert.equal(doc.querySelector('.bam-design'),design);
    assert.equal(doc.querySelector('#bam-avatar-goal').value,goal.value);
    assert.equal(doc.querySelectorAll('.bam-design').length,1);
    design.querySelector('.bam-back').click();
    assert.equal(doc.querySelector('.bam-gallery-overlay'),null);
    assert.equal(doc.getElementById('bam-tab-avatar').inert,false);
    doc.getElementById('bam-btn-close').click();
    assert.equal(doc.querySelector('#bam-container'),null);
    assert.equal(panel.isOpen,false);
  } finally {await f.close();}
});

test('obsolete initialization cannot mount a second dialog or close the newer speaker on failure',async()=>{
  const f=await fixture();
  try {
    const panel=await f.app.openManager();
    const doc=f.dom.window.document;
    panel.close();
    for (const fail of [false,true]) {
      const original=f.db.init;
      let finish;
      f.db.init=()=>new Promise((resolve,reject)=>{finish=()=>fail?reject(new Error('superseded')):resolve();});
      const first=panel.open({speaker:'小雨'});
      f.db.init=original;
      await panel.open({speaker:'小晴'});
      const current=doc.getElementById('bam-container');
      finish();await first;await tick();
      assert.equal(doc.getElementById('bam-container'),current);
      assert.equal(doc.querySelectorAll('#bam-container').length,1);
      assert.equal(doc.querySelector('.bam-design-name').textContent,'小晴');
      panel.close();
      assert.equal(doc.querySelector('#bam-container'),null);
    }
  } finally {await f.close();}
});

test('late preferences and a slow gallery open cannot overwrite the current speaker or their prompt draft',async()=>{
  const f=await fixture();
  try {
    const panel=await f.app.openManager();
    panel.close();
    const doc=f.dom.window.document;
    const original=f.db.getAllConfig;
    let finish,started;
    const waiting=new Promise(resolve=>{started=resolve;});
    f.db.getAllConfig=()=>new Promise(resolve=>{finish=()=>resolve({prompt_template:'过期模板'});started();});
    const first=panel.open({speaker:'小雨'});
    await waiting;
    f.db.getAllConfig=original;
    doc.getElementById('bam-btn-close').click();
    assert.equal(panel.isOpen,false);
    await panel.open({speaker:'小晴'});
    const editor=doc.getElementById('bam-prompt-template');
    editor.value='新草稿';
    finish();await first;
    assert.equal(editor.value,'新草稿');
    panel.close();
    const service=f.app.controller.imageService;
    const refresh=service.refresh;
    const loading=new Promise(resolve=>{
      service.refresh=()=>new Promise(done=>{finish=()=>done(false);resolve();});
    });
    const gallery=f.app.openManager({tab:'gallery'});
    await loading;
    service.refresh=refresh;
    await f.app.openManager({speaker:'小晴'});
    finish();await gallery;await tick();
    assert.equal(doc.querySelector('.bam-design-name')?.textContent,'小晴');
    assert.equal(doc.querySelectorAll('#bam-container').length,1);
  } finally {await f.close();}
});

test('role photo, name and design button have independent actions', async () => {
  const f = await fixture();
  try {
    const doc = f.dom.window.document;
    await f.db.add(getCurrentCharId(),'林雪',null,{builtinFile:'anime03.webp'});
    const panel = await f.app.openManager();
    const row = panel._row('林雪');
    const toggle = row.querySelector('.bam-btn-actions');
    const edit = row.querySelector('.bam-row-edit');
    assert.equal(panel._row('A').querySelector('button.bam-role-photo'),null);
    row.querySelector('.bam-role-photo img').click();
    assert.equal(doc.querySelector('#bam-image-preview img').alt,'林雪');
    assert.equal(edit.hidden,true);
    doc.getElementById('bam-image-preview').click();
    toggle.querySelector('strong').click();
    assert.equal(toggle.getAttribute('aria-expanded'),'true');
    assert.equal(edit.hidden,false);
    assert.equal(doc.querySelector('.bam-design'),null);
    assert.deepEqual([...edit.querySelectorAll('.bam-row-actions button')].map(b=>b.textContent),['别名','改名','删除头像']);
    await tick();
    toggle.querySelector('svg').dispatchEvent(new f.dom.window.MouseEvent('click',{bubbles:true}));
    assert.equal(toggle.getAttribute('aria-expanded'),'false');
    assert.equal(edit.hidden,true);
    assert.equal(edit.querySelector('.bam-mood-panel'),null);
    assert.equal(doc.querySelector('.bam-design'),null);
    row.querySelector('.bam-person-design').click();
    await tick();
    assert.equal(doc.querySelector('.bam-design-name').textContent,'林雪');
    assert.equal(edit.hidden,true);
  } finally { await f.close(); }
});

test('legacy role colors never appear in card or global rows and do not block renaming', async () => {
  const f=await fixture();
  try {
    const doc=f.dom.window.document,card=getCurrentCharId();
    for (const scope of [card,'_global_']) {
      await f.db.add(scope,'林雪',null,{builtinFile:'anime01.webp'});
      await f.db.setConfig(buildColorConfigKey(scope,'林雪'),'#ab12cd');
    }
    const oldKey=buildColorConfigKey(card,'小雪');
    await f.db.setConfig(oldKey,'#123abc');
    const panel=await f.app.openManager();
    const checkRow=()=>{
      const row=panel._row('林雪');
      assert.match(row.querySelector('small').textContent,/内置/);
      assert.doesNotMatch(row.innerHTML,/--dot|#ab12cd/i);
      return row;
    };
    const local=checkRow();
    local.querySelector('.bam-btn-actions').click();
    assert.equal(local.querySelector('.bam-btn-mood-toggle'),null);
    await panel.roles.rename('林雪','小雪');
    assert.ok(await f.db.get(card,'小雪'));
    assert.equal(await f.db.getConfig(oldKey),'#123abc');
    doc.querySelector('input[name=bam-target-scope][value=global]').click();await tick();
    checkRow();
    assert.equal(await f.db.getConfig(buildColorConfigKey('_global_','林雪')),'#ab12cd');
  } finally { await f.close(); }
});

test('avatar rows support inline rename, search and switching between distinct scopes', async () => {
  const f = await fixture();
  try {
    const card = getCurrentCharId();
    for (const name of ['林遥','五条新菜','海梦','角色"甲','小青']) {
      await f.db.add(card, name, null, {builtinFile:'anime01.webp'});
    }
    await f.db.add('_global_', '全局头像', null, {builtinFile:'anime03.webp'});
    const manager = await f.app.openManager();
    const { document: doc, Event } = f.dom.window;
    const filter = doc.querySelector('#bam-filter-avatars input');
    filter.value = '角色';
    filter.dispatchEvent(new Event('input', {bubbles:true}));
    const row = doc.querySelector('.bam-avatar-item:not([hidden])');
    assert.equal(row.dataset.name, '角色"甲');
    row.querySelector('.bam-btn-actions').click();
    row.querySelector('.bam-btn-rename').click();
    const rename = row.querySelector('form');
    rename.querySelector('input').value = '角色乙';
    rename.dispatchEvent(new Event('submit', {bubbles:true,cancelable:true})); await tick();
    assert.equal(await f.db.get(card, '角色"甲'), null);
    assert.ok(await f.db.get(card, '角色乙'));
    doc.querySelector('input[name=bam-target-scope][value=global]').click();
    assert.equal(doc.querySelector('.bam-avatar-item'), null);
    await tick();
    assert.equal(manager._getActiveCharId(), '_global_');
    assert.equal(doc.querySelector('.bam-avatar-item').dataset.name, '全局头像');
    assert.ok(doc.getElementById('bam-fallback').hidden);
    assert.equal(filter.value, '');
  } finally { await f.close(); }
});

test('phone notifications default on for existing installs and toggle separately from chat',async()=>{
  const f=await fixture({settings:{onlineEnabled:false}});
  try {
    const doc=f.dom.window.document;
    const prompt=()=>f.prompts.get(PROMPT_IDS.notify).text;
    assert.match(prompt(),/@notify:/);
    assert.match(prompt(),/@phone:/);
    assert.equal(f.prompts.get(PROMPT_IDS.chat).text,'');
    const mes='@phone:未接来电|林雪|昨晚|-';
    f.context.chat[0].mes=mes;
    const content=doc.querySelector('.mes_text');
    content.textContent=mes;
    await tick();
    assert.ok(content.querySelector('.bd-lock-card'));
    await f.app.openManager({tab:'modules'});
    const toggle=doc.querySelector('#bd-notify');
    assert.equal(toggle.checked,true);
    toggle.click(); await tick();
    assert.equal(f.context.extensionSettings.dialogue_renderer.notificationsEnabled,true);
    assert.equal(f.context.extensionSettings.dialogue_renderer.cardModules['card:card.png'].notificationsEnabled,false);
    assert.equal(prompt(),'');
    assert.equal(content.textContent,mes);
    assert.equal(content.querySelector('.bd-lock-card'),null);
    await f.app.setSettings({onlineEnabled:true});
    assert.equal(prompt(),'');
    assert.match(f.prompts.get(PROMPT_IDS.chat).text,/@notice:/);
    assert.match(f.prompts.get(PROMPT_IDS.chat).text,/@call:/);
    await f.app.setSettings({notificationsEnabled:true,modulePrompts:{notify:'我的手机通知规则'}});
    assert.equal(prompt(),'我的手机通知规则');
    assert.ok(content.querySelector('.bd-lock-card'));
  } finally { await f.close(); }
});

test('the thought cover setting updates the active chat and preview without changing injection', async () => {
  const f=await fixture();
  try {
    const doc=f.dom.window.document;
    const chat=doc.querySelector('.mes_text');
    f.context.chat[0].mes='@think:林雪|担心|怎么办';
    chat.innerHTML='<p>'+f.context.chat[0].mes+'</p>';
    await tick();
    const prompt=f.prompts.get(PROMPT_ID).text;
    const panel=await f.app.openManager({tab:'modules'});
    doc.querySelector('[data-module=think] .bam-module-open').click();
    const mask=doc.getElementById('bd-thought-mask');
    assert.ok(mask.checked);
    assert.equal(doc.querySelectorAll('.bd-thought-toggle').length,2);
    mask.click(); await tick();
    assert.equal(f.context.extensionSettings.dialogue_renderer.thoughtMaskEnabled,false);
    assert.equal(doc.querySelectorAll('.bd-thought-toggle').length,0);
    assert.equal(chat.querySelector('.dc-msg-text-content-thought').textContent,'怎么办');
    assert.equal(f.prompts.get(PROMPT_ID).text,prompt);
    mask.click(); await tick();
    assert.equal(doc.querySelectorAll('.bd-thought-toggle').length,2);
    assert.equal(chat.querySelector('.bd-thought-toggle').getAttribute('aria-expanded'),'false');
    panel.close();
  } finally { await f.close(); }
});

test('module manager, master pause, standalone prompts, and previews do not overwrite the joint template', async () => {
  const f = await fixture({settings:{sceneEnabled:false}});
  try {
    const doc = f.dom.window.document;
    const custom = '自定义台词与心声 {{user}}';
    await f.db.setConfig('prompt_template',custom);
    await f.app.refresh();
    assert.equal(f.prompts.get(PROMPT_ID).text,custom);
    assert.equal(f.prompts.get('dialogue-renderer/scene').text,'');
    const chat = doc.querySelector('.mes_text');
    f.context.chat[0].mes = '@scene:周一|13:00|教室|小雨';
    chat.innerHTML = '<p>' + f.context.chat[0].mes + '</p>';
    await tick();
    assert.equal(chat.querySelector('.bd-scene'),null);
    const panel = await f.app.openManager({tab:'modules'});
    assert.equal(doc.querySelectorAll('.bam-module').length,MODULES.length);
    for (const button of doc.querySelectorAll('.bam-module-open')) button.click();
    assert.equal(doc.querySelectorAll('.bam-module-preview.bd-content').length,MODULES.length);
    assert.equal(doc.querySelectorAll('.bam-module-preview .bd-post-stats').length,1);
    assert.equal(doc.querySelectorAll('.bam-module-preview .bd-scene').length,1);
    assert.equal(f.prompts.get('dialogue-renderer/scene').text,'');
    doc.querySelector('#bd-scene').click(); await tick();
    assert.match(f.prompts.get('dialogue-renderer/scene').text, /@scene/);
    assert.ok(chat.querySelector('.bd-scene'));
    const edit = doc.querySelector('[data-module=scene] textarea');
    edit.value = '仅周末使用 @scene';
    edit.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
    doc.querySelector('[data-module=scene] .bam-save-module').click(); await tick();
    assert.equal(f.prompts.get('dialogue-renderer/scene').text,edit.value);
    doc.querySelector('#bd-say').click(); await tick();
    assert.equal(f.prompts.get(PROMPT_ID).text,'');
    assert.match(f.prompts.get('dialogue-renderer/thought').text, /@think:/);
    assert.doesNotMatch(f.prompts.get('dialogue-renderer/thought').text, /@say:/);
    doc.querySelector('#bd-say').click(); await tick();
    assert.equal(f.prompts.get(PROMPT_ID).text,custom);
    assert.equal(f.prompts.get('dialogue-renderer/thought').text,'');
    panel.close();
    doc.querySelector('#bd-enabled').click(); await tick();
    assert.ok([...f.prompts.values()].every(p=>!p.text));
    assert.equal(chat.innerHTML,'<p>'+f.context.chat[0].mes+'</p>');
    doc.querySelector('#bd-enabled').click(); await tick();
    assert.equal(f.prompts.get('dialogue-renderer/scene').text,edit.value);
    assert.equal(f.prompts.get(PROMPT_ID).text,custom);
    assert.ok(chat.querySelector('.bd-scene'));
  } finally { await f.close(); }
});

test('clicking an avatar targets its character, aliases share the base image, and the pool is scoped', async () => {
  const f = await fixture();
  try {
    const doc = f.dom.window.document;
    const card = getCurrentCharId();
    await f.db.add(card,'A',null,{builtinFile:'anime03.webp'});
    await f.db.addMoodAvatar(card,'A','mood-calm',new Blob(['smile'],{type:'image/png'}));
    await f.app.refresh();
    doc.querySelector('.dc-msg-avatar').click();
    for (let i=0; i<25 && !doc.querySelector('.bam-design-name'); i++) await tick();
    assert.equal(doc.querySelector('.bam-design-name').textContent,'A');
    await tick();
    doc.querySelector('.bam-design .bam-back').click();
    doc.querySelector('.bam-btn-actions').click();
    doc.querySelector('.bam-btn-aliases').click();
    const editor = () => doc.querySelector('#bam-role-editor form');
    const form = editor();
    assert.ok(form, 'avatar click did not open the role editor');
    assert.equal(f.app.panel.currentTab,'avatar');
    assert.match(form.parentElement.textContent, /A/);
    form.querySelector('input').value='海梦、 小海梦、海梦';
    form.dispatchEvent(new f.dom.window.Event('submit',{bubbles:true,cancelable:true}));await tick();
    const assets=f.app.assets;
    assert.match((await assets.resolve('海梦','')).avatar,/anime03\.webp/);
    assert.equal((await assets.resolve('小海梦')).avatar, (await assets.resolve('A')).avatar);
    assert.equal((await f.db.list(card)).length,1);
    const select=doc.querySelector('.bam-default-group select');
    select.value='ghibli';select.dispatchEvent(new f.dom.window.Event('change'));await tick();
    assert.match((await assets.resolve('新同学','')).poolId,/^gh/);
    f.context.characters[0].avatar='other.png';
    assert.match((await assets.resolve('海梦','')).poolId,/^s\d+\.png/);
  } finally { await f.close(); }
});

test('batch assignment skips manual and shared portraits, reuses uploaded sources and avoids duplicates', async () => {
  const f=await fixture();
  try {
    const {assignFromGroup}=await import("../src/role-panel.js?v=2.46.0");
    const card=getCurrentCharId();
    await f.db.add(card,'甲',null,{builtinFile:'anime01.webp'});
    await f.db.add('_global_','乙',null,{builtinFile:'anime02.webp'});
    await f.db.add(AVATAR_POOL_SCOPE,'pic',new Blob(['photo'],{type:'image/jpeg'}),{poolGroup:'real'});
    const groups=await groupedAvatarPool(f.db);
    const done=[];
    await assignFromGroup(f.db,card,groups.find(g=>g.id==='real'),['甲','乙','丙'],true,n=>done.push(n));
    assert.deepEqual(done,['丙']);
    assert.equal((await f.db.get(card,'甲')).builtinFile,'anime01.webp');
    assert.equal(await f.db.get(card,'乙'),null);
    assert.equal((await f.db.get(card,'丙')).sourceId,(await f.db.get(AVATAR_POOL_SCOPE,'pic')).sourceId);
    await assignFromGroup(f.db,card,groups.find(g=>g.id==='anime'),['丁','戊'],true,n=>done.push(n));
    assert.notEqual((await f.db.get(card,'丁')).builtinFile,(await f.db.get(card,'戊')).builtinFile);
  } finally { await f.close(); }
});

const pngData = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
test('manual images only call the authenticated host, retry errors and restore shared pictures',async()=>{
  const f=await fixture();
  const {requests:calls,restore}=imageHost(f.context,n=>n===1 ? Response.json({error:'额度不足（429）'},{status:429}) : null);
  try {
    const doc=f.dom.window.document;
    const body=doc.querySelector('.mes_text');
    const line='@image:-|窗外细雨';
    body.innerHTML='<p>'+line+'</p>';
    f.context.chat[0].mes=line;
    await tick();
    assert.equal(body.querySelector('.bd-photo-text').textContent,'窗外细雨');
    assert.equal(body.querySelector('button'),null);
    await f.app.openManager({tab:'modules'});
    doc.querySelector('[data-module=image] .bam-module-open').click();
    const panel=doc.querySelector('.bam-image-settings');
    panel.querySelector('[value=manual]').click();
    panel.querySelector('.bam-primary').click();
    await tick();
    assert.equal(panel.querySelector('#bam-image-key').value,'');
    assert.equal(calls.length,0);
    assert.doesNotMatch(JSON.stringify(f.context.extensionSettings),/fixture-only/);
    assert.doesNotMatch(JSON.stringify(await f.db.getAllConfig()),/fixture-only/);
    assert.doesNotMatch([...f.prompts.values()].map(v=>v.text).join(''),/@photo:|fixture-only/);
    assert.match(f.prompts.get('dialogue-renderer/online-chat').text,/@image:会话/);
    const action=()=>body.querySelector('.bd-image-action');
    action().click(); action().click();
    await tick();
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,'/api/plugins/huijing-images/generate');
    assert.equal(calls[0].options.headers['X-CSRF-Token'],'test-csrf');
    assert.equal(calls[0].options.headers.Authorization,undefined);
    assert.equal(calls[0].body.description,'窗外细雨');
    assert.equal(calls[0].body.automatic,false);
    assert.match(body.querySelector('.bd-image-status').textContent,/429/);
    assert.equal(action().textContent,'重试');
    action().click(); await tick();
    assert.equal(calls.length,2);
    assert.ok(body.querySelector('.bd-image-result'));
    panel.querySelector('[value=off]').click();
    panel.querySelector('.bam-primary').click(); await tick();
    assert.equal(action(),null);
    assert.equal(body.querySelector('.bd-image-result'),null);
    panel.querySelector('[value=manual]').click();
    panel.querySelector('.bam-primary').click(); await tick();
    assert.equal(calls.length,2);
    assert.ok(body.querySelector('.bd-image-result'));
    action().click(); await tick();
    assert.equal(calls.length,3);
    assert.equal(f.context.chat[0].mes,line);
    await f.app.setSettings({imagesEnabled:false});
    assert.equal(body.textContent,line);
    assert.doesNotMatch(f.prompts.get('dialogue-renderer/online-chat').text,/@image:/);
  } finally { restore(); await f.close(); }
});

test('story images, gallery redraw and avatar preview show the server moderation stage and keep the old picture',async()=>{
  const f=await fixture();
  const input='输入审核未通过，提示词被拦截';
  const output='输出审核未通过，生成的图片被拦截';
  const host=imageHost(f.context,n=>{
    if (n===1) return Response.json({state:'empty',error:input});
    if (n===2) return null;
    if (n===3) return Response.json({state:'ready',version:'2',error:output});
    return Response.json({error:input},{status:502});
  });
  try {
    const doc=f.dom.window.document;
    const body=doc.querySelector('.mes_text');
    await f.app.controller.imageService.refresh({mode:'manual'});
    const line='@image:-|书店木门';
    f.context.chat[0].mes=line;
    body.innerHTML='<p>'+line+'</p>';
    await tick();
    const action=body.querySelector('.bd-image-action');
    const message=body.querySelector('.bd-image-status');
    action.click(); await tick();
    assert.equal(message.textContent,input);
    assert.equal(action.textContent,'重试');
    action.click(); await tick();
    assert.equal(message.textContent,'');
    const image=body.querySelector('.bd-image-result');
    assert.ok(image);
    const panel=await f.app.openManager({tab:'gallery'});
    doc.defaultView.confirm=()=>true;
    doc.querySelector('.bam-gallery-tile').click();
    doc.querySelector('[data-action=redraw]').click();await tick();
    assert.equal(doc.querySelector('.bam-gallery-note').textContent,output);
    assert.equal(body.querySelector('.bd-image-result'),image);
    doc.querySelector('.bam-gallery-overlay .bam-back').click();
    host.pictures.get(host.requests[1].body.id).error=output;
    f.app.controller.refreshImages(false);await tick();
    assert.equal(body.querySelector('.bd-image-result'),image);
    assert.equal(message.textContent,'上次重绘失败，'+output);
    await panel._switchTab('avatar');
    panel.roles.open('甲');await tick();
    const editor=doc.querySelector('.bam-design');
    const prompt=editor.querySelector('.bam-portrait-ai textarea');
    prompt.value='微笑';
    prompt.dispatchEvent(new f.dom.window.Event('input'));
    editor.querySelector('.bam-tool-start').click();await tick();
    assert.equal(editor.querySelector('.bam-tool-status').textContent,input);
    assert.ok(editor.querySelector('.bam-tool-save').hidden);
    assert.equal(host.requests.length,4);
    assert.equal(host.pictures.size,1);
  } finally {host.restore();await f.close();}
});

test('auto mode only runs after a new complete reply, deduplicates requests and ignores history and previews',async()=>{
  const f=await fixture();
  let finish;
  const {requests:calls,restore}=imageHost(f.context,()=>new Promise(resolve=>{finish=resolve;}));
  try {
    const body=f.dom.window.document.querySelector('.mes_text');
    const emit=(name,...args)=>{for (const fn of f.events.get(name)) fn(...args);};
    const message=f.context.chat[0];
    const render=line=>{message.mes=line;body.innerHTML='<p>'+line+'</p>';};
    render('@image:-|旧照片');
    await tick();
    await f.app.controller.imageService.refresh({mode:'auto'});
    f.app.controller.refreshImages();
    await f.app.openManager({tab:'modules'});
    f.dom.window.document.querySelector('[data-module=image] .bam-module-open').click();
    emit('received',0,'first_message');
    await tick();
    assert.equal(calls.length,0);
    f.context.streamingProcessor={messageId:0,isFinished:false};
    render('@image:-|新照片');
    await tick();
    assert.equal(body.querySelector('.bd-image-action'),null);
    emit('received',0,'normal'); await tick();
    assert.equal(calls.length,0);
    f.context.streamingProcessor.isFinished=true;
    emit('done'); await tick();
    assert.equal(calls.length,1);
    emit('received',0,'normal');
    f.app.controller.refreshImages();
    await tick();
    assert.equal(calls.length,1);
    finish(); await tick();
    assert.ok(body.querySelector('.bd-image-result'));
    await f.app.refresh();
    f.context.chatId='other';
    emit('chat'); await tick();
    assert.equal(body.querySelector('.bd-image-result'),null);
    f.context.chatId='test';
    emit('chat'); await tick();
    assert.ok(body.querySelector('.bd-image-result'));
    render('@image:-|编辑后'); await tick();
    assert.equal(body.querySelector('.bd-image-result'),null);
    assert.equal(calls.length,1);
    f.context.streamingProcessor.isStopped=true;
    emit('received',0,'normal'); await tick();
    assert.equal(calls.length,1);
  } finally { restore(); await f.close(); }
});

test('queued images show the number ahead, follow progress to completion and never resubmit on refresh',{timeout:12000},async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const service=f.app.controller.imageService;
    await service.refresh({mode:'manual'});
    const body=f.dom.window.document.querySelector('.mes_text');
    const line='@image:-|山谷里的灯塔';
    f.context.chat[0].mes=line;
    body.innerHTML='<p>'+line+'</p>';
    await tick();
    const post=service.post.bind(service);
    let active=false,completed;
    const running=new Promise(resolve=>{completed=resolve;});
    service.post=async(route,...args)=>{
      if (route==='status' && active) {
        active=false;
        return {state:'pending',ahead:0};
      }
      const state=await post(route,...args);
      if (route==='generate') { active=true;return {state:'pending',ahead:2}; }
      if (route==='status' && state.state==='ready') completed();
      return state;
    };
    const action=()=>body.querySelector('.bd-image-action'),status=()=>body.querySelector('.bd-image-status');
    action().click();await tick();
    assert.match(status().textContent,/排队中.*2 张/);
    assert.equal(action().disabled,true);
    f.app.controller.refreshImages();
    const picture=body.querySelector('.bd-story-image');
    assert.equal(picture.getAttribute('aria-busy'),'true');
    assert.match(status().textContent,/排队中.*2 张/);
    const states=[];
    const observer=new f.dom.window.MutationObserver(()=>states.push(status().textContent));
    observer.observe(status(),{childList:true});
    await running;await tick();observer.disconnect();
    assert.ok(states.includes('生成中…'));
    assert.equal(status().textContent,'');
    assert.equal(action().disabled,false);
    assert.ok(picture.querySelector('.bd-image-result'));
    assert.equal(host.requests.length,1);
  } finally {host.restore();await f.close();}
});

test('queued previews poll by opaque ticket and handle both WebP delivery and expiration',async()=>{
  const previous=globalThis.fetch;
  const service=new ImageService(null,null,()=>({getRequestHeaders:()=>({})}));
  const progress=[],polls=[];
  globalThis.fetch=async (url,{body})=>{
    const data=JSON.parse(body);
    if(url.endsWith('/image-result')) {
      polls.push(data);
      return data.ticket==='avatar' ? new Response(new Blob(['picture'],{type:'image/webp'}),
        {headers:{'X-Huijing-Image-Id':'new-id','X-Huijing-Image-Version':'42'}})
        : Response.json({error:'预览已过期'},{status:410});
    }
    assert.equal(data.poll,true);
    return Response.json({state:'pending',ticket:url.split('/').pop(),ahead:1},{status:202});
  };
  try {
    const [image]=await Promise.all([
      service.previewImage('avatar',{description:'头像'},undefined,text=>progress.push(text)),
      assert.rejects(service.previewImage('appearance-preview',{tags:'blue eyes'}),/预览已过期/),
    ]);
    assert.equal(image.id,'new-id');
    assert.equal(image.version,'42');
    assert.equal(await image.blob.text(),'picture');
    assert.match(progress[0],/前面还有 1 张/);
    assert.deepEqual(polls,[{ticket:'avatar'},{ticket:'appearance-preview'}]);
  } finally {globalThis.fetch=previous;}
});

// A render frame and several asynchronous image lookups can take more than one tick.
async function waitForImageResults(root,count) {
  for (let i=0;i<25 && root.querySelectorAll('.bd-image-result').length<count;i++) await tick();
  assert.equal(root.querySelectorAll('.bd-image-result').length,count);
}

test('a single reply can generate a chat photo and separate story illustrations',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    await f.app.controller.imageService.refresh({mode:'auto'});
    const body=f.dom.window.document.querySelector('.mes_text');
    const lines=['@image:林雪|林雪|林雪|车窗边的自拍','列车靠站了。','@image:-|雨中的站台',
      '夜幕降临，河畔亮了起来。','@image:-|河面上的烟花'];
    f.context.chat[0].mes=lines.join('\n');
    body.innerHTML=lines.map(line=>'<p>'+line+'</p>').join('');
    for (const received of f.events.get('received')) received(0,'normal');
    await waitForImageResults(body,3);
    assert.deepEqual(host.requests.map(r=>r.body.description).sort(),['车窗边的自拍','雨中的站台','河面上的烟花'].sort());
  } finally { host.restore(); await f.close(); }
});

test('images send only assigned cast references and share an account-independent message hash across devices',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const service=f.app.controller.imageService;
    await service.refresh({mode:'manual'});
    await f.db.add(getCurrentCharId(),'林雪',new Blob(['ref1'],{type:'image/png'}));
    await f.db.add(getCurrentCharId(),'测试用户',new Blob(['ref2'],{type:'image/webp'}));
    const entry=parseDialogueLine('@image:摄影社|小苏|林雪、我、路人|两人向路人问路');
    const picture=service.picture(['session1'],entry,'测试用户');
    const [image]=await Promise.all([picture.generate(),picture.generate()]);
    assert.equal(host.requests.length,1);
    const {body}=host.requests[0];
    assert.deepEqual(body.references.map(r=>[r.name,atob(r.data)]),[['林雪','ref1'],['测试用户','ref2']]);
    assert.doesNotMatch(JSON.stringify(body),/小苏/);
    const second=new ImageService(f.db,f.app.assets,()=>f.context);
    await second.init();
    await second.refresh();
    assert.deepEqual(await second.picture(['session1'],entry,'测试用户').load(),image);
    assert.equal(second.config.mode,'manual');
    assert.equal(host.requests.length,1);
    await service.refresh({references:false});
    await picture.generate(image.version);
    assert.deepEqual(host.requests[1].body.references,[]);
  } finally { host.restore(); await f.close(); }
});

test('legacy local credential is removed without upload, pictures migrate only after server confirmation',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const settings=['settings','device'];
    const hash=await contentId(new Blob([JSON.stringify(['device',['test'],null,null,[],'旧风景'])]));
    const key=['result',hash];
    const old=f.db.db.transaction('story_images','readwrite').objectStore('story_images');
    old.put({key:'must-not-leave'},settings);
    old.put(new Blob([Buffer.from(pngData,'base64')]),key);
    const service=new ImageService(f.db,f.app.assets,()=>({...f.context,accountStorage:{getItem:()=>'device'}}));
    await service.init();
    assert.equal(await f.db.readStoryImage(settings),null);
    assert.equal(host.requests.length,0);
    await service.refresh({mode:'manual'});
    const image=await service.picture(['test'],parseDialogueLine('@image:-|旧风景'),'我').load();
    assert.match(image.url,/^\/api\/plugins\/huijing-images\/file\//);
    assert.equal(host.requests[0].url,'/api/plugins/huijing-images/import');
    assert.equal(host.requests[0].body.data,pngData);
    assert.doesNotMatch(JSON.stringify(host.requests),/must-not-leave/);
    assert.equal(await f.db.readStoryImage(key),null);
  } finally { host.restore(); await f.close(); }
});

test('image API form keeps edits out of prompts and local settings, tests without generating and clears the saved secret',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const doc=f.dom.window.document;
    await f.app.openManager({tab:'modules'});
    const panel=doc.querySelector('.bam-image-settings');
    const key=panel.querySelector('#bam-image-key');
    const base=panel.querySelector('#bam-image-base');
    const models=panel.querySelector('#bam-image-models');
    const prompt=doc.querySelector('[data-module=image] .bam-template textarea');
    assert.match(prompt.value,/@image:/);
    assert.equal(base.value,host.settings.api.base);
    assert.equal(key.value,'');
    assert.notEqual(models.value,prompt.value);
    base.value='https://example.org/v1';
    base.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
    assert.match(panel.querySelector('.bam-key-note').textContent,/重新填写/);
    key.value='test-only-key';
    panel.querySelector('.bam-test-images').click();
    await tick();
    assert.equal(host.requests.length,0);
    assert.equal(host.checks.length,1);
    assert.equal(host.settings.api.source,'host');
    assert.match(models.value,/flare/);
    assert.equal(panel.querySelector('#bam-image-model').options.length,2);
    panel.querySelector('.bam-primary').click();
    await tick();
    assert.equal(host.settings.api.source,'custom');
    assert.equal(key.value,'');
    assert.equal(panel.querySelector('.bam-restore-images').hidden,false);
    assert.doesNotMatch(JSON.stringify([f.context.extensionSettings,await f.db.getAllConfig(),...f.prompts.values(),panel.innerHTML]),/test-only-key/);
    assert.match(prompt.value,/@image:/);
    assert.equal(panel.classList.contains('bam-dirty'),false);
  } finally { host.restore(); await f.close(); }
});

test('sheet priority follows the actual picture route and never replaces the avatar or dedicated reference',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const name='林雪',scope=getCurrentCharId(),service=f.app.controller.imageService;
    const photo=text=>new Blob([text],{type:'image/webp'});
    await f.db.add(scope,name,photo('avatar'));
    await f.db.addMoodAvatar(scope,name,IMAGE_REFERENCE,photo('custom'));
    await f.db.addMoodAvatar(scope,name,CHARACTER_SHEET,photo('sheet'));
    await f.app.setSettings({portraitRules:{[scope]:{aliases:[{name,aliases:['小雪']}]}}});
    const routes={sfw:{format:'openai',model:'gpt-image-2.6-sunburst'},nsfw:{format:'novelai',styleId:'1'}};
    await service.refresh({mode:'manual',routes});
    const refs=async (rating,participants=['小雪'])=>{
      await service.submit({card:'card:card.png',id:'a'.repeat(64),rating,participants,description:'看书'},()=>true);
      return host.requests.at(-1).body.references.map(r=>[r.name,r.source,atob(r.data)]);
    };
    assert.deepEqual(await refs('sfw'),[['小雪','sheet','sheet']]);
    assert.deepEqual(await refs('nsfw'),[['小雪','sheet','sheet']]);
    await service.refresh({mode:'manual',naiUseSheet:false});
    assert.deepEqual(await refs('nsfw'),[['小雪','custom','custom']]);
    await service.refresh({mode:'manual',naiUseSheet:true});
    assert.deepEqual(await refs('nsfw'),[['小雪','sheet','sheet']]);
    assert.deepEqual(await refs('nsfw',['小雪','阿明']),[]);
    await service.refresh({mode:'manual',routes:{...routes,sfw:{format:'gemini',model:'gemini-nano-banana-3'}}});
    assert.deepEqual(await refs('sfw'),[['小雪','sheet','sheet']]);
    assert.equal((await f.app.assets.resolve('小雪')).avatar,await f.db.getBlobUrl(scope,name));
    assert.equal((await f.app.assets.resolveReference('小雪')).url,await f.db.getMoodAvatarBlobUrl(scope,name,IMAGE_REFERENCE));
    await f.db.deleteMoodAvatar(scope,name,CHARACTER_SHEET);
    assert.deepEqual(await refs('sfw'),[['小雪','custom','custom']]);
    assert.deepEqual(await refs('nsfw'),[['小雪','custom','custom']]);
    await f.db.deleteMoodAvatar(scope,name,IMAGE_REFERENCE);
    assert.deepEqual(await refs('sfw'),[['小雪','avatar','avatar']]);
    assert.deepEqual(await refs('nsfw'),[['小雪','avatar','avatar']]);
    await service.refresh({mode:'manual',references:false});
    assert.deepEqual(await refs('sfw'),[]);
  } finally {host.restore();await f.close();}
});

test('NAI sheets use opt-in visual analysis and do not pass a hidden request into another model',async()=>{
  const f=await fixture(),host=imageHost(f.context,()=>new Response(new Blob(['art'],{type:'image/webp'})));
  try {
    const win=f.dom.window,scope=getCurrentCharId(),name='林雪',calls=[];
    f.context.extensionSettings.connectionManager={selectedProfile:'main',profiles:[{mode:'cc',name:'看图',id:'main'}]};
    f.context.ConnectionManagerRequestService={sendRequest:async(...args)=>{
      calls.push(args);return {content:JSON.stringify({tags:'purple flower hair ornament, lavender dress'})};
    }};
    win.createImageBitmap=async()=>({width:240,height:240,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,ZmFrZQ==';
    await f.db.add(scope,name,new Blob(['face'],{type:'image/webp'}));
    host.settings.api.format='novelai';
    await f.app.controller.imageService.refresh({mode:'manual',model:'nai-diffusion-5-full',models:['nai-diffusion-5-full'],styleId:'1'});
    const panel=await f.app.openManager({speaker:name});await tick();
    panel._getImageMeta=async()=>({width:1200,height:820});
    const find=sel=>win.document.querySelector('.bam-design '+sel);
    find('.bam-design-sheet-tab').click();await tick();
    const model=find('.bam-sheet-model');
    const pick=prefix=>{
      model.value=[...model.options].find(o=>o.textContent.startsWith(prefix)).value;
      model.dispatchEvent(new win.Event('change'));
    };
    pick('NAI');
    find('.bam-sheet-accessories input').click();
    assert.equal(find('.bam-sheet-vision').hidden,false);
    const opt=find('.bam-sheet-vision input');
    assert.equal(opt.checked,false);
    opt.click();
    find('#bam-sheet-goal').value='淡紫色连衣裙';
    assert.equal(calls.length,0);
    find('.bam-sheet-make').click();await tick();
    assert.equal(calls.length,1);
    assert.equal(calls[0][1][1].content[1].image_url.url,'data:image/jpeg;base64,ZmFrZQ==');
    assert.match(host.requests[0].body.description,/purple flower/);
    assert.equal(host.requests[0].body.sheetRoute.styleId,'1');
    assert.equal(host.requests[0].body.sheetLayout,'seven');
    find('.bam-sheet-layout button[value=four]').click();
    assert.match(find('.bam-sheet-preview strong').textContent,/七格/);
    pick('OpenAI');
    assert.equal(opt.checked,false);
    find('.bam-sheet-make').click();await tick();
    assert.equal(calls.length,1);
    assert.match(host.requests[1].body.description,/淡紫色连衣裙/);
    assert.equal(host.requests[1].body.sheetRoute.format,'openai');
    assert.equal(host.requests[1].body.sheetLayout,'four');
    assert.match(find('.bam-sheet-preview strong').textContent,/四格/);
    assert.equal(await f.db.getMoodAvatar(scope,name,CHARACTER_SHEET),null);
  } finally {host.restore();await f.close();}
});

test('old sheet labels are preserved and a six-view server cannot start a new sheet',async()=>{
  assert.equal(sheetName('six'),'六格设定图');
  assert.equal(sheetName(undefined),'角色设定图');
  const f=await fixture(),host=imageHost(f.context);
  try {
    const service=f.app.controller.imageService;
    host.settings.api.sheetLayouts=true;
    await service.refresh({mode:'manual'});
    assert.equal(service.supportsSheetLayouts,false);
    await assert.rejects(service.generateSheet({name:'林雪'}),/更新绘境服务端/);
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('character sheet previews, gallery filtering, selection and removal are independent of avatar settings',async()=>{
  const f=await fixture(),host=imageHost(f.context,()=>new Response(new Blob(['new-sheet'],{type:'image/webp'})));
  try {
    const scope=getCurrentCharId(),name='林雪',doc=f.dom.window.document;
    const service=f.app.controller.imageService;
    await service.refresh({mode:'manual'});
    await f.db.add(scope,name,new Blob(['face'],{type:'image/webp'}));
    await f.db.addMoodAvatar(scope,name,IMAGE_REFERENCE,new Blob(['custom'],{type:'image/webp'}));
    await f.app.setSettings({portraitRules:{[scope]:{appearances:[{name,tags:'long hair',locked:true}]}}});
    const panel=await f.app.openManager({speaker:name});await tick();
    panel._getImageMeta=async()=>({width:1536,height:1024});
    const find=sel=>doc.querySelector('.bam-design '+sel);
    const click=async sel=>{find(sel).click();await tick();};
    const current=()=>f.db.getMoodAvatar(scope,name,CHARACTER_SHEET);
    await click('.bam-design-sheet-tab');
    assert.equal(find('.bam-sheet-make').disabled,false);
    assert.deepEqual([...find('.bam-sheet-layout').querySelectorAll('button')].map(b=>b.value),['seven','four']);
    assert.equal(find('.bam-sheet-layout [aria-pressed=true]').value,'seven');
    assert.equal(find('.bam-tool-start').hidden,true);
    const outfit=find('.bam-sheet-outfit');
    outfit.value='custom';
    outfit.dispatchEvent(new f.dom.window.Event('change'));
    assert.equal(find('.bam-sheet-make').disabled,true);
    outfit.value='dress';
    outfit.dispatchEvent(new f.dom.window.Event('change'));
    await click('.bam-sheet-accessories input');
    find('#bam-sheet-goal').value='头发及腰';
    await click('.bam-sheet-make');
    assert.equal(host.pictures.size,1);
    const {url,body}=host.requests[0];
    assert.match(url,/character-sheet$/);
    assert.equal(body.sheetLayout,'seven');
    assert.equal(find('.bam-sheet-zoom').closest('[hidden]'),null);
    assert.equal(atob(body.references[0].data),'face');
    assert.match(body.description,/long hair/);
    assert.match(body.description,/头发及腰/);
    assert.equal(body.outfit,'dress');
    assert.equal(body.keepAccessories,true);
    assert.equal(body.card,'card:card.png');
    assert.equal(await current(),null);
    assert.equal(find('.bam-sheet-apply').disabled,false);
    await click('.bam-sheet-remove');
    await click('.bam-sheet-pick');
    assert.equal(host.galleryRequests.at(-1).type,'sheet');
    const top=sel=>[...doc.querySelectorAll('.bam-gallery-overlay')].at(-1).querySelector(sel);
    top('.bam-gallery-tile').click();await tick();
    top('[data-action=pick]').click();await tick();
    assert.match(find('.bam-sheet-preview strong').textContent,/图库预览/);
    await click('.bam-sheet-apply');
    assert.equal(await (await current()).imageBlob.text(),'new-sheet');
    assert.equal(await (await f.db.get(scope,name)).imageBlob.text(),'face');
    assert.equal(await (await f.db.getMoodAvatar(scope,name,IMAGE_REFERENCE)).imageBlob.text(),'custom');
    await click('.bam-design-portrait-tab');
    assert.equal(find('.bam-current-image strong').textContent,'参考专属图');
    await click('.bam-design-sheet-tab');
    doc.defaultView.confirm=()=>true;
    await click('.bam-sheet-remove');
    assert.equal(await current(),null);
    assert.equal(host.pictures.size,1);
    const input=find('#bam-design-sheet input[type=file]');
    Object.defineProperty(input,'files',{value:[new Blob(['upload'],{type:'image/png'})]});
    input.dispatchEvent(new f.dom.window.Event('change'));await tick();
    await click('.bam-sheet-apply');
    assert.equal(await (await current()).imageBlob.text(),'upload');
    assert.equal(host.requests.length,1);
    assert.equal(f.context.extensionSettings.dialogue_renderer.portraitRules[scope].appearances[0].tags,'long hair');
    await click('.bam-back');
    await panel._switchTab('gallery');
    const gallery=doc.querySelector('#bam-tab-gallery');
    const filter=async type=>{gallery.querySelector('.bam-gallery-types [value='+type+']').click();await tick();return gallery.querySelectorAll('.bam-gallery-tile').length;};
    assert.equal(await filter('avatar'),0);
    assert.equal(await filter('story'),0);
    assert.equal(await filter('sheet'),1);
    assert.match(gallery.querySelector('.bam-gallery-tile').textContent,/七格设定图/);
    gallery.querySelector('.bam-gallery-tile').click();await tick();
    assert.ok(top('[data-action=edit]').hidden);
    assert.ok(top('[data-action=redraw]').hidden);
    assert.ok(!top('[data-action=sheet]').hidden);
    top('[data-action=sheet]').click();await tick();
    top('.bam-gallery-target button').click();await tick();
    assert.equal(await (await current()).imageBlob.text(),'new-sheet');
    assert.equal(host.requests.length,1);
  } finally {host.restore();await f.close();}
});

test('an assigned reference resolves per actor, alias and scope and never changes the displayed portrait',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const scope=getCurrentCharId();
    const local=new Blob(['local'],{type:'image/webp'});
    const specific=new Blob(['custom'],{type:'image/jpeg'});
    const global=new Blob(['shared'],{type:'image/png'});
    await f.db.add('_global_','林雪',global);
    await f.db.addMoodAvatar('_global_','林雪',IMAGE_REFERENCE,global);
    await f.db.add(scope,'林雪',local);
    await f.db.add(scope,'李',null,{builtinFile:'s03.png'});
    await f.app.setSettings({portraitRules:{[scope]:{aliases:[{name:'林雪',aliases:['小雪']}]}}});
    const service=f.app.controller.imageService;
    await service.refresh({mode:'manual'});
    const refs=async n=>{
      const entry=parseDialogueLine('@image:小雪、李、路人|合照');
      await service.picture(['test',n],entry,'我').generate();
      return host.requests.at(-1).body.references.map(r=>[r.name,atob(r.data)]);
    };
    assert.deepEqual(await refs(1),[['小雪','local']]);
    const display=(await f.app.assets.resolve('小雪','')).avatar;
    await f.db.addMoodAvatar(scope,'林雪',IMAGE_REFERENCE,specific);
    assert.deepEqual(await refs(2),[['小雪','custom']]);
    assert.equal((await f.app.assets.resolve('小雪','')).avatar,display);
    await f.db.update(scope,'林雪',new Blob(['new-avatar'],{type:'image/webp'}));
    assert.deepEqual(await refs(3),[['小雪','custom']]);
    await f.db.deleteMoodAvatar(scope,'林雪',IMAGE_REFERENCE);
    assert.deepEqual(await refs(4),[['小雪','new-avatar']]);
    await f.db.delete(scope,'林雪');
    assert.deepEqual(await refs(5),[['小雪','shared']]);
    await f.db.setConfig('style_globalAvatarFallback',false);
    await f.app.assets.refresh();
    assert.deepEqual(await refs(6),[]);
    await service.refresh({references:false});
    await f.db.add(scope,'林雪',local);
    await f.db.addMoodAvatar(scope,'林雪',IMAGE_REFERENCE,specific);
    assert.deepEqual(await refs(7),[]);
  } finally {host.restore(); await f.close();}
});

test('avatar editor only generates on demand and adopts exactly the preview WebP, keeping the independent reference',async()=>{
  const f=await fixture();
  const host=imageHost(f.context,n=>new Response(new Blob(['webp'+n],{type:'image/webp'})));
  try {
    const scope=getCurrentCharId();
    const doc=f.dom.window.document;
    const existing=new Blob(['old'],{type:'image/webp'});
    await f.db.add(scope,'甲',existing);
    const service=f.app.controller.imageService;
    await service.refresh();
    const panel=await f.app.openManager();
    panel._getImageMeta=async()=>({width:1024,height:1024});
    const current=()=>doc.querySelector('.bam-design');
    const row=()=>panel._row('甲');
    assert.equal(doc.getElementById('bam-new-avatar'),null);
    row().querySelector('.bam-person-design').click();await tick();
    assert.equal(current().querySelector('.bam-tool-start').hidden,true);
    assert.match(current().querySelector('.bam-current-image strong').textContent,/当前头像/);
    const upload=current().querySelector('input[type=file]');
    Object.defineProperty(upload,'files',{value:[new Blob(['custom'],{type:'image/png'})]});
    upload.dispatchEvent(new f.dom.window.Event('change')); await tick();
    assert.equal(await (await f.db.get(scope,'甲')).imageBlob.text(),'old');
    assert.equal(await f.db.getMoodAvatar(scope,'甲',IMAGE_REFERENCE),null);
    current().querySelector('.bam-ref-save').click(); await tick();
    assert.equal(await (await f.db.getMoodAvatar(scope,'甲',IMAGE_REFERENCE)).imageBlob.text(),'custom');
    current().querySelector('.bam-discard').click();
    current().querySelector('.bam-back').click();
    row().querySelector('.bam-btn-actions').click();
    await service.refresh({mode:'auto'});
    await panel._switchTab('avatar');
    row().querySelector('.bam-person-design').click();await tick();
    assert.equal(host.requests.length,0);
    const generate=current().querySelector('.bam-tool-start');
    assert.equal(generate.disabled,false,'an existing reference can be used without adding instructions');
    const prompt=current().querySelector('textarea');
    prompt.value='微笑，褐色长发';
    prompt.dispatchEvent(new f.dom.window.Event('input'));
    generate.click();generate.click();await tick();
    assert.equal(host.requests.length,1);
    assert.equal(host.requests[0].url,'/api/plugins/huijing-images/avatar');
    assert.equal(host.requests[0].body.card,'card:card.png');
    assert.match(current().querySelector('.bam-tool-status').textContent,/已保存到图库/);
    assert.equal(host.pictures.size,1);
    assert.equal(host.requests[0].body.description,prompt.value);
    assert.equal(atob(host.requests[0].body.references[0].data),'custom');
    assert.equal(await (await f.db.get(scope,'甲')).imageBlob.text(),'old');
    current().querySelector('.bam-current-image [role=switch]').click();
    generate.click();await tick();
    assert.equal(host.requests.length,2);
    assert.deepEqual(host.requests[1].body.references,[]);
    current().querySelector('.bam-tool-save').click();await tick();
    const saved=await f.db.get(scope,'甲');
    assert.equal(host.pictures.size,2);
    assert.equal(saved.mimeType,'image/webp');
    assert.equal(saved.fileName,'甲.webp');
    assert.equal(await saved.imageBlob.text(),'webp2');
    assert.equal(await (await f.db.getMoodAvatar(scope,'甲',IMAGE_REFERENCE)).imageBlob.text(),'custom');
    doc.defaultView.confirm=()=>true;
    current().querySelector('.bam-ref-clear').click();await tick();
    assert.equal(await f.db.getMoodAvatar(scope,'甲',IMAGE_REFERENCE),null);
    assert.equal((await f.app.assets.resolveReference('甲')).custom,false);
    current().querySelector('.bam-back').click();
    doc.querySelector('#bam-filter-avatars input').value='乙';
    doc.querySelector('#bam-add-person').click(); await tick();
    assert.equal(current().querySelector('.bam-design-name').textContent,'乙');
    const other=current().querySelector('textarea');
    other.value='一位戴眼镜的摄影师';
    other.dispatchEvent(new f.dom.window.Event('input'));
    current().querySelector('.bam-tool-start').click();await tick();
    assert.deepEqual(host.requests[2].body.references,[]);
    current().querySelector('.bam-back').click();
    assert.equal(await f.db.get(scope,'乙'),null);
    assert.equal(host.pictures.size,3);
    const original=[...host.pictures.keys()].at(-1);
    await panel._switchTab('gallery');
    const album=doc.getElementById('bam-tab-gallery');
    const tiles=()=>album.querySelectorAll('.bam-gallery-tile');
    assert.equal(tiles().length,3);
    album.querySelector('.bam-gallery-types [value=avatar]').click();await tick();
    const names=album.querySelector('[aria-label=按出镜人物筛选]');
    names.value='乙';
    names.dispatchEvent(new f.dom.window.Event('change'));await tick();
    assert.equal(tiles().length,1);
    tiles()[0].click();
    const viewer=()=>doc.querySelector('.bam-gallery-overlay:last-child');
    const redraw=viewer().querySelector('[data-action=redraw]');
    assert.equal(redraw.textContent,'再生成一张');
    assert.equal(viewer().querySelector('.bam-gallery-size').textContent,'生成头像 · 5 B');
    redraw.click();await tick();
    assert.equal(host.requests[3].url,'/api/plugins/huijing-images/avatar');
    assert.equal(host.requests[3].body.description,other.value);
    assert.equal(atob(host.requests[3].body.references[0].data),'webp3');
    assert.equal(host.pictures.size,4);
    assert.ok(host.pictures.has(original));
    assert.equal(tiles().length,2);
    assert.match(viewer().querySelector('.bam-gallery-stage img').src,/v=4$/);
    viewer().querySelector('[data-action=delete]').click();await tick();
    assert.equal(tiles().length,1);
    assert.ok(host.pictures.has(original));
    assert.equal(await f.db.get(scope,'乙'),null);
    assert.equal(await (await f.db.get(scope,'甲')).imageBlob.text(),'webp2');
  } finally {host.restore();await f.close();}
});

test('favorites sync across chat, gallery tiles and detail without generating or deleting',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const doc=f.dom.window.document,body=doc.querySelector('.mes_text');
    const service=f.app.controller.imageService;
    await service.refresh({mode:'manual'});
    f.context.chat[0].mes='@image:-|落日';
    body.innerHTML='<p>@image:-|落日</p>';
    await tick();
    const chat=()=>body.querySelector('.bd-image-favorite');
    assert.equal(chat(),null);
    body.querySelector('.bd-image-action').click();await tick();
    assert.equal(chat().getAttribute('aria-pressed'),'false');
    chat().click();chat().click();await tick();
    const item=host.pictures.get(host.requests[0].body.id);
    assert.equal(item.favorite,true);
    assert.equal(chat().getAttribute('aria-label'),'取消收藏');
    const img=body.querySelector('.bd-image-result');
    await f.app.openManager({tab:'gallery'});
    const album=doc.getElementById('bam-tab-gallery');
    const tileStar=()=>album.querySelector('.bam-gallery-cell .bd-image-favorite');
    const filter=album.querySelector('.bam-gallery-favorites');
    assert.equal(tileStar().getAttribute('aria-pressed'),'true');
    tileStar().click();await tick();
    assert.equal(chat().getAttribute('aria-pressed'),'false');
    assert.equal(body.querySelector('.bd-image-result'),img);
    assert.equal(doc.querySelector('.bam-gallery-overlay'),null);
    filter.click();await tick();
    assert.equal(host.galleryRequests.at(-1).favorite,true);
    assert.equal(tileStar(),null);
    assert.match(album.querySelector('.bam-gallery-message').textContent,/没有收藏/);
    filter.click();await tick();
    tileStar().click();await tick();
    filter.click();await tick();
    album.querySelector('.bam-gallery-tile').click();await tick();
    const detail=doc.querySelector('.bam-gallery-overlay .bd-image-favorite');
    assert.equal(detail.getAttribute('aria-pressed'),'true');
    detail.click();await tick();
    assert.equal(doc.querySelector('.bam-gallery-overlay'),null);
    assert.equal(tileStar(),null);
    assert.equal(album.querySelector('.bam-gallery-count').textContent,'0 张');
    assert.equal(chat().getAttribute('aria-pressed'),'false');
    filter.click();await tick();
    item.version='12345';
    tileStar().click();await tick();
    assert.equal(tileStar().getAttribute('aria-pressed'),'false');
    assert.match(album.querySelector('.bam-gallery-message').textContent,/图片已变化/);
    assert.equal(host.requests.length,1);
    assert.equal(host.pictures.size,1);
  } finally {host.restore();await f.close();}
});

test('favorites filter also works in the picker and a gallery redraw reveals its unstarred result',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const doc=f.dom.window.document;
    host.settings.mode='manual';
    for (let i=1;i<=53;i++) {
      const id=String(i).padStart(64,'0');
      host.pictures.set(id,{id,version:String(100+i),time:i,card:'card:card.png',type:i%2?'story':'avatar',
        participants:['林雪'],description:'图片'+i,favorite:i<=26,model:'nai-diffusion-5-full',styleId:'1'});
    }
    const panel=await f.app.openManager({tab:'gallery'});
    const album=doc.getElementById('bam-tab-gallery');
    const only=album.querySelector('.bam-gallery-favorites');
    only.click();await tick();
    assert.equal(album.querySelector('.bam-gallery-count').textContent,'26 张');
    album.querySelector('.bam-gallery-more').click();await tick();
    assert.equal(host.galleryRequests.at(-1).favorite,true);
    assert.equal(album.querySelectorAll('.bam-gallery-tile').length,26);
    album.querySelector('.bam-gallery-types [value=story]').click();await tick();
    const [,,models,styles]=album.querySelectorAll('.bam-gallery-filters select');
    models.value='nai-diffusion-5-full';await models.onchange();
    styles.value='1';await styles.onchange();
    assert.equal(host.galleryRequests.at(-1).styleId,'1');
    const viewer=()=>doc.querySelector('.bam-gallery-overlay:last-child');
    album.querySelector('.bam-gallery-tile').click();await tick();
    doc.defaultView.confirm=()=>true;
    viewer().querySelector('[data-action=redraw]').click();await tick();
    assert.equal(only.getAttribute('aria-pressed'),'false');
    assert.equal(host.galleryRequests.at(-1).type,'story');
    assert.equal(models.value,'');
    assert.equal(styles.value,'');
    assert.ok(viewer().querySelector('.bam-gallery-source').textContent.includes(host.settings.model));
    assert.equal(viewer().querySelector('.bd-image-favorite').getAttribute('aria-pressed'),'false');
    viewer().querySelector('.bam-back').click();
    await panel._switchTab('avatar');
    panel.roles.open('林雪');await tick();
    doc.querySelector('.bam-tool-gallery').click();await tick();
    viewer().querySelector('.bam-gallery-favorites').click();await tick();
    viewer().querySelector('.bam-gallery-types [value=avatar]').click();await tick();
    assert.equal(host.galleryRequests.at(-1).favorite,true);
    assert.equal(viewer().querySelectorAll('.bam-gallery-tile').length,13);
    assert.equal(viewer().querySelector('.bd-image-favorite'),null);
  } finally {host.restore();await f.close();}
});

test('model and template filters combine across pages while template badges track the full gallery',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const doc=f.dom.window.document;
    const nai='nai-diffusion-5-full',gpt=host.settings.model;
    host.settings.api.format='novelai';
    Object.assign(host.settings,{mode:'manual',model:nai,models:host.settings.api.formats[2].models,styleId:'1'});
    for (let i=1;i<=29;i++) {
      const id=String(i).padStart(64,'0');
      host.pictures.set(id,{id,version:String(i),time:i,card:'group:2',participants:['甲'],type:i%2?'avatar':'story',
        model:i<=27?nai:i===28?gpt:'',styleId:i<=26?'2':i===27?'1':undefined,favorite:i===1});
    }
    const panel=await f.app.openManager({tab:'gallery'});
    await tick();
    const album=doc.querySelector('#bam-tab-gallery');
    const library=()=>album.querySelector('.bam-nai-open').click();
    const back=()=>doc.querySelector('.bam-gallery-overlay .bam-back').click();
    const first=()=>doc.querySelector('.bam-nai-grid button');
    library();
    assert.equal(first().querySelector('span').textContent,'东京街拍');
    assert.equal(first().querySelector('.bam-nai-count').textContent,'26 张');
    assert.equal(doc.querySelector('.bam-nai-grid [aria-pressed=true] span').textContent,'酒吧暖光');
    back();
    const [,,models,styles]=album.querySelectorAll('.bam-gallery-filters select');
    const change=async (el,value)=>{el.value=value;el.dispatchEvent(new f.dom.window.Event('change'));await tick();};
    assert.ok(!models.hidden && !styles.hidden);
    assert.equal(models.options.length,4);
    await change(models,nai);
    assert.equal(styles.options.length,3);
    await change(styles,'2');
    const count=()=>album.querySelector('.bam-gallery-count').textContent;
    assert.equal(count(),'26 张');
    album.querySelector('.bam-gallery-more').click();await tick();
    const query=host.galleryRequests.at(-1);
    assert.ok(query.cursor && query.model===nai && query.styleId==='2');
    assert.equal(album.querySelectorAll('.bam-gallery-tile').length,26);
    album.querySelector('.bam-gallery-favorites').click();await tick();
    assert.equal(count(),'1 张');
    library();
    assert.equal(first().querySelector('.bam-nai-count').textContent,'26 张');
    back();
    album.querySelector('.bam-gallery-favorites').click();await tick();
    await change(models,gpt);
    assert.equal(styles.value,'');
    assert.equal(count(),'1 张');
    assert.equal(styles.options.length,2);
    await change(models,'-');
    assert.equal(count(),'1 张');
    await change(models,'');
    await change(styles,'2');
    for (const [id,i] of host.pictures) if (i.styleId==='2') host.pictures.delete(id);
    await panel.gallery.refresh();
    assert.equal(styles.value,'');
    assert.equal(count(),'3 张');
    library();
    assert.equal(first().getAttribute('aria-pressed'),'true');
    assert.equal(first().querySelector('.bam-nai-count').textContent,'1 张');
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('gallery and picker fetch more pages on demand and never replace newer filters with a late response',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    for (let i=1;i<=53;i++) {
      const id=String(i).padStart(64,'0');
      host.pictures.set(id,{id,version:String(i),time:i,card:i<=5 ? 'group:2' : 'card:card.png',
        participants:i<=4 ? ['甲','乙'] : ['甲'],type:i%2 ? 'avatar' : 'story',description:'图片'+i});
    }
    const panel=await f.app.openManager({tab:'gallery'});
    const doc=f.dom.window.document;
    const album=doc.querySelector('#bam-tab-gallery');
    const tiles=()=>album.querySelectorAll('.bam-gallery-tile');
    const more=album.querySelector('.bam-gallery-more');
    const viewer=()=>doc.querySelector('.bam-gallery-overlay:last-child');
    const [cards,actors]=album.querySelectorAll('.bam-gallery-filters select');
    assert.equal(tiles().length,24);
    assert.equal(album.querySelector('.bam-gallery-count').textContent,'53 张');
    assert.equal(host.galleryRequests.length,1);
    assert.deepEqual(host.galleryRequests[0],{type:'all',card:'',actor:'',limit:24,cursor:null});
    assert.ok([...actors.options].some(o=>o.value==='乙'));
    assert.ok([...cards.options].some(o=>o.value==='group:2'));
    const first=tiles()[0];
    more.click();more.click();await tick();
    assert.equal(host.galleryRequests.length,2);
    assert.ok(host.galleryRequests[1].cursor);
    assert.equal(tiles().length,48);
    assert.equal(tiles()[0],first);
    tiles()[47].click();
    const position=()=>viewer().querySelector('.bam-gallery-position').textContent;
    assert.equal(position(),'48 / 53');
    viewer().querySelector('[aria-label=下一张]').click();await tick();
    assert.equal(position(),'49 / 53');
    assert.equal(tiles().length,53);
    assert.ok(more.hidden);
    viewer().querySelector('[aria-label=上一张]').click();
    assert.equal(position(),'48 / 53');
    viewer().querySelector('.bam-back').click();
    cards.value='group:2'; cards.dispatchEvent(new f.dom.window.Event('change'));await tick();
    actors.value='乙'; actors.dispatchEvent(new f.dom.window.Event('change'));await tick();
    assert.equal(tiles().length,4);
    const service=f.app.controller.imageService;
    const original=service.post.bind(service);
    let release;
    service.post=async (route,body,...args)=>{
      const response=await original(route,body,...args);
      if (route==='gallery' && body.type==='story') await new Promise(resolve=>{release=resolve;});
      return response;
    };
    album.querySelector('.bam-gallery-types [value=story]').click();await tick();
    album.querySelector('.bam-gallery-types [value=avatar]').click();await tick();
    assert.deepEqual(host.galleryRequests.at(-1),{type:'avatar',card:'group:2',actor:'乙',limit:24,cursor:null});
    release();await tick();
    assert.deepEqual([...tiles()].map(t=>t.querySelector('img').alt),['图片3','图片1']);
    await panel._switchTab('avatar');
    panel.roles.open('甲');await tick();
    doc.querySelector('.bam-design .bam-tool-gallery').click();await tick();
    assert.equal(viewer().querySelectorAll('.bam-gallery-tile').length,24);
    viewer().querySelector('.bam-gallery-more').click();await tick();
    assert.equal(viewer().querySelectorAll('.bam-gallery-tile').length,48);
    assert.equal(host.galleryRequests.at(-1).type,'all');
    assert.ok(host.galleryRequests.at(-1).cursor);
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('gallery filters by card and cast, redraws the right image, and removes its preview from chat without regenerating',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const doc=f.dom.window.document;
    const body=doc.querySelector('.mes_text');
    const line='@image:甲|窗边的甲';
    const service=f.app.controller.imageService;
    await service.refresh({mode:'manual'});
    await f.db.add(getCurrentCharId(),'甲',new Blob(['ref'],{type:'image/png'}));
    f.context.chat[0].mes=line;
    body.innerHTML='<p>'+line+'</p>';
    await tick();
    body.querySelector('.bd-image-action').click();
    await tick();
    const result=host.requests[0].body;
    assert.equal(result.card,'card:card.png');
    assert.ok(body.querySelector('.bd-image-result'));
    const extra='a'.repeat(64);
    host.pictures.set(extra,{id:extra,version:'1',card:'card:雨.png',participants:['乙','丙'],time:0,description:'另一个场景',model:'mock'});
    const panel=await f.app.openManager({tab:'gallery'});
    const gallery=doc.getElementById('bam-tab-gallery');
    const tiles=()=>gallery.querySelectorAll('.bam-gallery-tile');
    const [cards,names]=gallery.querySelectorAll('.bam-gallery-filters select');
    const filter=(select,value)=>{ select.value=value; select.dispatchEvent(new f.dom.window.Event('change')); };
    assert.equal(tiles().length,2);
    assert.equal(cards.options.length,3);
    const type=kind=>gallery.querySelector('.bam-gallery-types [value='+kind+']');
    type('avatar').click();await tick();
    assert.equal(tiles().length,0);
    assert.equal(type('avatar').getAttribute('aria-pressed'),'true');
    type('story').click();await tick();
    assert.equal(tiles().length,2);
    assert.ok(!doc.querySelector('#bam-tab-modules [data-module=image]'));
    assert.ok(gallery.querySelector('#bd-image'));
    assert.equal(doc.querySelector('#bam-nav-mood'),null);
    filter(names,'丙');await tick();
    assert.equal(tiles().length,1);
    assert.match(tiles()[0].textContent,/乙、丙/);
    filter(cards,'card:card.png');await tick();
    assert.equal(names.value,'');
    assert.equal(names.options.length,2);
    assert.equal(tiles().length,1);
    tiles()[0].click();
    const viewer=()=>doc.querySelector('.bam-gallery-overlay:last-child');
    assert.equal(viewer().querySelector('.bam-gallery-prompt').textContent,'窗边的甲');
    assert.equal(viewer().querySelector('.bam-gallery-size').textContent,'剧情配图 · 512.0 KB');
    doc.defaultView.confirm=()=>false;
    viewer().querySelector('[data-action=delete]').click();
    await tick();
    assert.equal(host.pictures.size,2);
    doc.defaultView.confirm=()=>true;
    viewer().querySelector('[data-action=redraw]').click();
    await tick();
    assert.equal(host.requests.length,2);
    assert.equal(host.requests[1].body.id,result.id);
    assert.equal(host.requests[1].body.replace,'1');
    assert.equal(host.requests[1].body.references.length,1);
    assert.match(body.querySelector('.bd-image-result').src,/v=2$/);
    assert.equal(viewer().querySelector('.bam-gallery-size').textContent,'剧情配图 · 1.00 MB');
    viewer().querySelector('[data-action=delete]').click();
    await tick();
    assert.equal(viewer(),null);
    assert.equal(tiles().length,1);
    assert.equal(body.querySelector('.bd-image-result'),null);
    assert.equal(body.querySelector('.bd-image-action').textContent,'生成图片');
    assert.equal(host.requests.length,2);
    tiles()[0].click();
    viewer().querySelector('[data-action=redraw]').click();
    await tick();
    assert.equal(host.requests[2].body.references.length,0);
    panel._requestClose();
    assert.equal(viewer(),null);
    assert.ok(panel.isOpen);
  } finally { host.restore(); await f.close(); }
});

test('image format switches preview CPA paths without copying keys or losing unsaved model choices',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const doc=f.dom.window.document;
    await f.app.openManager({tab:'gallery'});
    const box=doc.querySelector('.bam-image-settings');
    const field=name=>box.querySelector('#bam-image-'+name);
    const change=(name,value)=>{
      field(name).value=value;
      for (const type of ['input','change']) field(name).dispatchEvent(new f.dom.window.Event(type,{bubbles:true}));
    };
    assert.equal(field('format').value,'openai');
    change('models','gpt-image-2.6-sunburst\ngpt-image-2.6-flare');
    change('model','gpt-image-2.6-flare');
    field('key').value='unsaved-test-key';
    change('format','gemini');
    assert.equal(field('key').value,'');
    assert.equal(field('model').value,'gemini-nano-banana-3');
    assert.match(field('base').value,/\/v1beta$/);
    assert.match(field('key').placeholder,/沿用酒馆密钥/);
    change('format','openai');
    assert.equal(field('model').value,'gpt-image-2.6-flare');
    assert.equal(field('key').value,'');
    change('format','gemini');
    box.querySelector('.bam-test-images').click();
    await tick();
    assert.deepEqual(host.checks,[{format:'gemini',base:'http://cli-proxy-api:8317/v1beta',revision:'abc'}]);
    assert.equal(host.settings.api.format,'openai');
    assert.equal(host.requests.length,0);
    box.querySelector('.bam-primary').click();
    await tick();
    assert.equal(host.settings.api.format,'gemini');
    assert.equal(host.settings.model,'gemini-nano-banana-3');
    assert.equal(field('format').value,'gemini');
    assert.equal(box.classList.contains('bam-dirty'),false);
    change('base','https://generativelanguage.googleapis.com/v1beta');
    assert.match(box.querySelector('.bam-key-note').textContent,/重新填写/);
  } finally { host.restore(); await f.close(); }
});

test('all routed providers share pacing without changing NAI tag scope, count targets or custom drafts',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window;
    const prompt=()=>f.prompts.get(PROMPT_IDS.image).text;
    const nai={format:'novelai',styleId:'1'},random={format:'novelai',randomVersion:'v4.5'};
    const gpt={format:'openai',model:'gpt-image-2.6-sunburst'},banana={format:'gemini',model:'gemini-nano-banana-3'};
    Object.assign(host.settings.api,{format:'novelai',followNaiStyle:true});
    Object.assign(host.settings,{mode:'auto',styleId:'1',model:'nai-diffusion-5-full',models:host.settings.api.formats[2].models,
      routes:{sfw:{...nai,followStyle:true},nsfw:random}});
    await f.app.openManager({tab:'gallery'});await tick();
    const box=win.document.querySelector('[data-template=imageRouted]');
    const editor=box.querySelector('textarea');
    const save=box.querySelector('.bam-save-module');
    const refresh=async(sfw,nsfw)=>{
      host.settings.routes={sfw,nsfw};
      win.dispatchEvent(new win.Event('online'));await tick();
    };
    const pacing=win.document.querySelector('.bam-image-pacing');
    const medium=/优先画关键互动/;
    const low=/克制配图/;
    const high=/动作和对方的反应各有看点时分别配图/;
    const choose=async level=>{
      pacing.querySelector('[value='+level+']').click();await tick();
      assert.equal(f.context.extensionSettings.dialogue_renderer.imagePacing,level);
      assert.doesNotMatch(prompt(),/[0-9一二三四五六七八九十]+\s*张/);
    };
    assert.equal(pacing.hidden,false);
    assert.equal(pacing.querySelector(':checked').value,'medium');
    assert.match(prompt(),medium);
    assert.match(prompt(),/短对白和平淡过渡可以不画/);
    assert.match(prompt(),/优先遵循用户的配图要求/);
    assert.doesNotMatch(prompt(),/仅对 @rating:|至少.*张|每次.*必须/);
    assert.ok(prompt().startsWith(editor.value));
    await choose('low');
    assert.match(prompt(),low);
    assert.doesNotMatch(prompt(),medium);
    assert.ok(prompt().startsWith(editor.value));
    assert.ok(save.disabled);
    await refresh(gpt,nai);
    assert.doesNotMatch(prompt(),/仅对 @rating:/);
    assert.match(prompt(),/仅 @rating:nsfw .*@nai:/);
    assert.match(editor.value,low);
    await choose('high');
    assert.match(prompt(),high);
    assert.doesNotMatch(prompt(),low);
    assert.ok(prompt().startsWith(editor.value));
    await refresh(random,banana);
    assert.doesNotMatch(prompt(),/仅对 @rating:/);
    assert.match(prompt(),/仅 @rating:sfw .*@nai:/);
    assert.ok(prompt().startsWith(editor.value));
    await refresh(gpt,banana);
    assert.match(prompt(),high);
    assert.doesNotMatch(prompt(),/@nai:|@appearance:/);
    assert.equal(pacing.hidden,false);
    await choose('low');
    assert.match(prompt(),low);
    await choose('high');
    assert.equal(editor.value,prompt());
    const custom='仅按我的要求配图。';
    editor.value=custom;
    editor.dispatchEvent(new win.Event('input'));
    await refresh(nai,random);
    assert.equal(pacing.hidden,false);
    assert.equal(pacing.querySelector(':checked').value,'high');
    assert.match(prompt(),high);
    await choose('low');
    assert.equal(editor.value,custom);
    assert.match(prompt(),low);
    save.click();await tick();
    assert.match(pacing.textContent,/自定义提示词/);
    await choose('medium');
    assert.ok(prompt().startsWith(custom));
    assert.doesNotMatch(prompt(),medium);
    assert.match(prompt(),/@nai:/);
    box.querySelector('.bam-reset-module').click();
    assert.match(editor.value,medium);
    save.click();await tick();
    assert.ok(prompt().startsWith(editor.value));
    assert.deepEqual(f.context.extensionSettings.dialogue_renderer.modulePrompts,{});
    assert.equal(host.requests.length,0);
    // Pacing is only a writing instruction. No valid image markers are discarded.
    await choose('low');
    const lines=['码头','渡轮','海岛','灯塔'].map((name,i)=>
      '@image:-|'+name+' @frame:landscape @rating:sfw @nai:no humans, '+['dock','ferry','island','lighthouse'][i]);
    f.context.chat[0].mes=lines.join('\n');
    win.document.querySelector('.mes_text').innerHTML=lines.map(line=>'<p>'+line+'</p>').join('');
    for (const received of f.events.get('received')) received(0,'normal');
    await waitForImageResults(win.document,lines.length);
    assert.equal(host.requests.length,4);
    assert.ok(host.requests.every(({body})=>body.format==='novelai' && body.automatic));
  } finally {host.restore();await f.close();}
});

test('SFW and NSFW share a reply but route independently, and unlabeled images wait for manual selection',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,doc=win.document;
    const find=s=>doc.querySelector(s);
    const fire=el=>el.dispatchEvent(new win.Event('change',{bubbles:true}));
    Object.assign(host.settings,{mode:'auto',styleId:'1',model:'nai-diffusion-5-full',models:['nai-diffusion-5-full'],routes:null});
    host.settings.api.format='novelai';
    const panel=await f.app.openManager({tab:'gallery'});await tick();
    find('#bam-image-split').click();
    const assign=(name,needle)=>{
      const el=find('.bam-image-routes [name='+name+']');
      el.value=[...el.options].find(o=>o.textContent.includes(needle)).value;
      fire(el);
    };
    const save=find('.bam-image-settings .bam-primary');
    assert.equal(save.disabled,true);
    assign('sfw','sunburst');
    assign('nsfw','酒吧暖光');
    assert.equal(save.disabled,false);
    save.click();await tick();
    assert.deepEqual(host.settings.routes,{sfw:{format:'openai',model:'gpt-image-2.6-sunburst'},nsfw:{format:'novelai',styleId:'1'}});
    assert.match(f.prompts.get(PROMPT_IDS.image).text,/逐张分类[\s\S]*仅 @rating:nsfw.*@nai:/);
    assert.match(f.prompts.get(PROMPT_IDS.chat).text,/@rating:sfw/);
    assert.equal(find('[data-template=imageRouted]').hidden,false);
    panel.close();
    const body=find('.mes_text');
    const lines=[
      '@image:-|书店门口 @frame:landscape @rating:SFW',
      '@image:摄影社|陈砚|林雪|窗边肖像 @frame:portrait @rating:nsfw @nai:1girl. Soft light.;girl, smiling',
      '@image:-|等待我选择 @frame:square',
      '@appearance:林雪|black hair',
    ];
    for (const suffix of ['@rating:maybe','@rating:sfw @rating:nsfw']) {
      const entry=parseDialogueLine(lines[2]+' '+suffix);
      assert.equal(entry.rating,undefined);
      assert.equal(entry.text,'等待我选择');
    }
    f.context.chat[0]={mes:lines.join('\n')};
    body.innerHTML=lines.map(l=>'<p>'+l+'</p>').join('');
    for (const call of f.events.get('received')) call(0,'normal');
    await tick();await tick();
    assert.doesNotMatch(body.textContent,/@rating|@frame|@nai|Soft light/);
    const cards=body.querySelectorAll('.bd-story-image');
    assert.equal(cards.length,3);
    assert.equal(host.requests.length,2);
    const sent=host.requests.map(r=>r.body);
    const general=sent.find(r=>r.rating==='sfw');
    assert.equal(general.format,'openai');
    assert.equal(general.description,'书店门口');
    assert.equal(general.revision,host.settings.api.revision);
    const nai=sent.find(r=>r.rating==='nsfw');
    assert.equal(nai.format,'novelai');
    assert.deepEqual(nai.naiTags,['1girl. Soft light.','girl, smiling, black hair']);
    const unmarked=cards[2];
    assert.equal(unmarked.querySelector('.bd-image-action').textContent,'选择分类');
    unmarked.querySelector('.bd-image-action').click();await tick();
    const rating=find('.bd-redraw-rating');
    assert.equal(rating.value,'');
    assert.equal(find('.bd-redraw-submit').disabled,true);
    rating.value='nsfw';fire(rating);
    assert.equal(find('.bd-redraw-nai').hidden,false);
    rating.value='sfw';fire(rating);
    assert.equal(find('.bd-redraw-nai').hidden,true);
    find('.bd-redraw-submit').click();await tick();
    assert.equal(host.requests.length,3);
    assert.equal(host.requests[2].body.rating,'sfw');
    assert.equal(host.requests[2].body.styleId,undefined);
    assert.equal(host.requests[2].body.automatic,false);
    unmarked.querySelector('.bd-image-edit').click();await tick();
    const reroute=find('.bd-redraw-rating');
    assert.equal(reroute.value,'sfw');
    reroute.value='nsfw';fire(reroute);
    find('.bd-redraw-submit').click();await tick();
    assert.equal(host.requests[3].body.id,host.requests[2].body.id);
    assert.equal(host.requests[3].body.rating,'nsfw');
    assert.equal(host.requests[3].body.format,'novelai');
    assert.equal(host.requests[3].body.styleId,'1');
    unmarked.querySelector('.bd-image-action').click();await tick();
    assert.equal(host.requests[4].body.rating,'nsfw');
    assert.equal(unmarked.querySelector('.bd-image-rating').textContent,'NSFW');
    assert.equal(f.context.chat[0].mes,lines.join('\n'));
    await f.app.openManager({tab:'gallery'});await tick();
    assert.equal(find('#bam-image-split').checked,true);
    find('.bam-gallery-tile').click();await tick();
    find('[data-action=edit]').click();await tick();
    const fromGallery=find('.bd-redraw-rating');
    assert.equal(fromGallery.value,'nsfw');
    fromGallery.value='sfw';fire(fromGallery);
    find('.bd-redraw-submit').click();await tick();
    assert.equal(host.requests[5].body.format,'openai');
    assert.equal(host.requests[5].body.rating,'sfw');
    assert.equal(host.requests[5].body.naiTags,undefined);
    assert.equal(host.settings.api.format,'novelai');
  } finally {host.restore();await f.close();}
});

test('only NAI classification menus offer random versions and redraw follows the class without old negative tags',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,doc=win.document;
    const find=s=>doc.querySelector(s);
    const change=el=>el.dispatchEvent(new win.Event('change',{bubbles:true}));
    Object.assign(host.settings.api,{format:'novelai',followNaiStyle:true,avatarModel:true});
    const fixed={format:'novelai',styleId:'1'};
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:host.settings.api.formats[2].models,
      styleId:'1',routes:{sfw:fixed,nsfw:fixed}});
    const id='a'.repeat(64);
    host.pictures.set(id,{id,version:'1',time:1,type:'story',rating:'sfw',description:'书店',participants:[],
      styleId:'1',negative:'old style only',naiTags:['bookstore']});
    const panel=await f.app.openManager({tab:'gallery'});await tick();
    assert.doesNotMatch(find('.bam-nai').textContent,/随机画风/);
    const sfw=find('.bam-route-choices [name=sfw]'),nsfw=find('.bam-route-choices [name=nsfw]');
    for (const [select,version] of [[sfw,'v4.5'],[nsfw,'v5']]) {
      const options=[...select.options].filter(o=>o.textContent.includes('随机画风'));
      assert.equal(options.length,2);
      assert.ok(options.every(o=>JSON.parse(o.value).format==='novelai'));
      select.value=options.find(o=>JSON.parse(o.value).randomVersion===version).value;
      change(select);
    }
    assert.match(find('.bam-route-choices [role=status]').textContent,/SFW（1 个模板）.*NSFW（5 个模板）/);
    find('.bam-image-settings .bam-primary').click();await tick();
    find('.bam-reload-images').click();await tick();
    assert.equal(host.settings.styleId,'1');
    assert.deepEqual(JSON.parse(sfw.value),{format:'novelai',randomVersion:'v4.5'});
    assert.deepEqual(JSON.parse(nsfw.value),{format:'novelai',randomVersion:'v5'});
    find('.bam-gallery-tile').click();await tick();
    find('[data-action=edit]').click();await tick();
    const rating=find('.bd-redraw-rating'),style=find('.bd-redraw-nai select'),uc=find('.bd-redraw-negative');
    assert.match(rating.selectedOptions[0].textContent,/V4.5 随机画风/);
    assert.doesNotMatch(style.textContent,/随机画风/);
    assert.equal(style.value,'');
    assert.equal(uc.value,'');
    style.value='1';change(style);
    assert.equal(uc.value,'old style only');
    rating.value='nsfw';change(rating);
    assert.equal(uc.value,'');
    assert.equal(style.value,'');
    find('.bd-redraw-submit').click();await tick();
    assert.equal(host.requests[0].body.styleId,undefined);
    assert.equal(host.requests[0].body.negative,undefined);
    assert.equal(host.requests[0].body.rating,'nsfw');
    find('.bam-gallery-overlay .bam-back').click();
    await panel._switchTab('avatar');panel.roles.open('林雪');await tick();
    assert.doesNotMatch(find('.bam-avatar-model').textContent,/随机画风/);
    assert.equal(host.settings.styleId,'1');
  } finally {host.restore();await f.close();}
});

test('a follow selection survives template changes, reloads and one-off redraw overrides',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,doc=win.document;
    const find=s=>doc.querySelector(s);
    const change=el=>el.dispatchEvent(new win.Event('change',{bubbles:true}));
    Object.assign(host.settings.api,{format:'novelai',followNaiStyle:true});
    const sfw={format:'openai',model:'gpt-image-2.6-sunburst'};
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:host.settings.api.formats[2].models,
      styleId:'1',routes:{sfw,nsfw:{format:'novelai',styleId:'1'}}});
    const id='a'.repeat(64);
    host.pictures.set(id,{id,version:'1',time:1,type:'story',rating:'nsfw',description:'书店',participants:[],
      styleId:'1',negative:'old style only',naiTags:['bookstore']});
    await f.app.openManager({tab:'gallery'});await tick();
    const selector=find('.bam-route-choices [name=nsfw]');
    const save=find('.bam-image-settings .bam-primary');
    const status=find('.bam-route-choices [role=status]');
    assert.equal(save.disabled,true);
    const follow=[...selector.options].find(o=>o.textContent==='跟随当前 NAI 画风').value;
    selector.value=follow;change(selector);
    assert.equal(save.disabled,false);
    assert.match(status.textContent,/NSFW 跟随「酒吧暖光」/);
    save.click();await tick();
    assert.equal(selector.value,follow);
    assert.equal(save.disabled,true);
    find('.bam-nai-open').click();
    find('.bam-nai-grid button:last-child').click();
    assert.match(status.textContent,/跟随「酒吧暖光」/);
    find('.bam-nai-use').click();
    assert.match(status.textContent,/跟随「暖光人物」/);
    assert.equal(host.settings.routes.nsfw.styleId,'1');
    save.click();await tick();
    assert.deepEqual(host.settings.routes,{sfw,nsfw:{format:'novelai',followStyle:true,styleId:'6'}});
    find('.bam-reload-images').click();await tick();
    assert.equal(selector.value,follow);
    assert.equal(save.disabled,true);
    find('.bam-gallery-tile').click();await tick();
    find('[data-action=edit]').click();await tick();
    assert.match(find('.bd-redraw-rating').selectedOptions[0].textContent,/暖光人物（跟随）/);
    const style=find('.bd-redraw-nai select');
    assert.equal(style.value,'6');
    assert.doesNotMatch(find('.bd-redraw-negative').value,/old style only/);
    style.value='1';change(style);
    assert.equal(find('.bd-redraw-negative').value,'old style only');
    find('.bd-redraw-submit').click();await tick();
    assert.equal(host.requests[0].body.styleId,'1');
    assert.equal(host.settings.routes.nsfw.styleId,'6');
    win.confirm=()=>true;
    find('[data-action=redraw]').click();await tick();
    assert.equal(host.requests[1].body.styleId,undefined);
    assert.equal(host.requests[1].body.rating,'nsfw');
    assert.equal(host.pictures.get(id).styleId,'6');
  } finally {host.restore();await f.close();}
});

test('a temporary length or color replaces only that part of a compound hair tag',()=>{
  assert.equal(mergeAppearance('girl, short hair','long blonde hair, red eyes'),'girl, short hair, blonde hair, red eyes');
  assert.equal(mergeAppearance('black hair','long blonde hair'),'black hair, long hair');
  assert.equal(mergeAppearance('short black hair','long wavy brown hair, blue eyes'),'short black hair, wavy hair, blue eyes');
  assert.equal(mergeAppearance('smile','long blonde hair, freckles'),'smile, long blonde hair, freckles');
});

test('world book prompt drafts follow each selected model, use the configured connection and never auto-generate',async()=>{
  const f=await fixture(),host=imageHost(f.context,()=>new Response(new Blob(['portrait'],{type:'image/webp'})));
  try {
    const win=f.dom.window,doc=win.document,ctx=f.context,calls=[];
    ctx.characters[0].data={extensions:{world:'小镇'}};
    ctx.loadWorldInfo=async()=>({entries:[{key:['小雪'],content:'外貌：黑色长发，绿眼睛。\n性格：不会发送'}]});
    ctx.extensionSettings.connectionManager={selectedProfile:'main',profiles:[
      {id:'main',name:'主聊天',mode:'cc'},{id:'draft',name:'头像助手',mode:'cc'}]};
    let reply='';
    ctx.ConnectionManagerRequestService={sendRequest:async(id,messages,_,options)=>{
      assert.equal(id,'draft');
      assert.equal(messages.length,2);
      assert.equal(options.includePreset,false);
      assert.equal(options.includeInstruct,false);
      const request=JSON.parse(messages[1].content);
      assert.deepEqual(request,{角色:'林雪',别名:['小雪'],外貌片段:['外貌：黑色长发，绿眼睛。'],补充要求:'微微侧头'});
      calls.push(messages[0].content);
      return {content:JSON.stringify({prompt:reply,tags:'long hair, black hair, green eyes',summary:'黑色长发，绿眼睛'})};
    }};
    await f.app.setSettings({aiProfileId:'draft',portraitRules:{[getCurrentCharId()]:{aliases:[{name:'林雪',aliases:['小雪']}]}}});
    Object.assign(host.settings.api,{avatarModel:true,format:'novelai'});
    Object.assign(host.settings,{mode:'manual',models:host.settings.api.formats[2].models,
      styleId:'1',styleName:'酒吧暖光',model:'nai-diffusion-5-full'});
    await f.app.controller.imageService.refresh();
    const panel=await f.app.openManager({speaker:'林雪'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const find=s=>doc.querySelector('.bam-design '+s);
    const model=find('.bam-avatar-model'),goal=find('#bam-avatar-goal'),from=find('.bam-from-lore');
    const make=async (which,output,match)=>{
      if (which) {
        model.value=[...model.options].find(o=>o.textContent.includes(which)).value;
        model.dispatchEvent(new win.Event('change'));
      }
      const n=calls.length;
      reply=output;
      from.click();from.click();await tick();
      assert.equal(calls.length,n+1);
      assert.match(calls.at(-1),match);
      assert.equal(goal.value,reply);
      assert.match(find('.bam-lore-note').textContent,/小镇/);
      assert.equal(host.requests.length,0);
    };
    goal.value='微微侧头';goal.dispatchEvent(new win.Event('input'));
    await make('','black hair, green eyes. She tilts her head.',/NAI V5[\s\S]*自然英文/);
    find('.bam-lore-undo').click();
    assert.equal(goal.value,'微微侧头');
    await make('sunburst','黑色长发，微微侧头，绿眼睛。',/GPT Image[\s\S]*五官比例/);
    await make('OpenAI · gemini','人物略侧头，发丝自然垂落。',/Nano Banana[\s\S]*光线/);
    await make('Gemini ·','人物侧头，绿眼睛。',/Nano Banana/);
    await make('V4.5','long hair, black hair, green eyes, head tilt',/NAI V4.5[\s\S]*Danbooru/);
    assert.equal(host.pictures.size,0);
    find('.bam-tool-start').click();await tick();
    assert.equal(calls.length,5,'an English NAI prompt should not be translated again');
    assert.equal(host.requests[0].body.description,reply);
    assert.equal(host.requests[0].body.avatarRoute.styleId,'6');
    assert.match(calls.at(-1),/固定外貌英文标签/);
    assert.equal(find('.bam-portrait-tags input').checked,false);
    assert.equal(find('.bam-tags-note').textContent,'黑色长发，绿眼睛');
    assert.equal(find('.bam-tags-new').textContent,'long hair, black hair, green eyes');
    find('.bam-portrait-tags input').click();
    find('.bam-tool-start').click();await tick();
    assert.equal(find('.bam-portrait-tags input').checked,false);
    goal.value='short hair, red eyes, head tilt, white sweater, looking at viewer';
    goal.dispatchEvent(new win.Event('input'));
    find('.bam-tool-start').click();await tick();
    assert.equal(calls.length,5);
    assert.equal(host.requests[2].body.avatarAppearance.tags,'short hair, red eyes');
    assert.equal(find('.bam-tags-new').textContent,'short hair, red eyes');
  } finally {host.restore();await f.close();}
});

test('missing or stale world book data and invalid AI replies preserve the current portrait draft',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const ctx=f.context,doc=f.dom.window.document;
    await f.app.controller.imageService.refresh({mode:'manual'});
    let calls=0;
    ctx.extensionSettings.connectionManager={selectedProfile:'main',profiles:[{id:'main',name:'连接',mode:'cc'}]};
    ctx.ConnectionManagerRequestService={sendRequest:async()=>{calls++;return {content:'{}'};}};
    await f.app.openManager({speaker:'林雪'});await tick();
    const goal=doc.querySelector('#bam-avatar-goal');
    goal.value='保留这段描述';
    const request=async pattern=>{
      doc.querySelector('.bam-from-lore').click();await tick();
      assert.match(doc.querySelector('.bam-tool-status').textContent,pattern);
      assert.equal(goal.value,'保留这段描述');
    };
    await request(/没有关联/);
    ctx.chatMetadata={world_info:'测试'};
    ctx.loadWorldInfo=async()=>({entries:[{key:['阿青'],content:'蓝色眼睛'}]});
    await request(/未找到/);
    assert.equal(calls,0);
    const book={entries:[{key:['林雪'],content:'黑发，绿眼睛'}]};
    ctx.loadWorldInfo=async()=>book;
    await request(/格式不正确/);
    ctx.loadWorldInfo=async()=>{ctx.chatId='next';return book;};
    await request(/会话已切换/);
    assert.equal(calls,1);
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('portrait model applies only to the open designer and selects the matching prompt and template',async()=>{
  const f=await fixture(),host=imageHost(f.context,()=>new Response(new Blob(['portrait'],{type:'image/webp'})));
  try {
    const win=f.dom.window,doc=win.document,calls=[];
    f.context.extensionSettings.connectionManager={selectedProfile:'main',profiles:[{mode:'cc',name:'连接',id:'main'}]};
    f.context.ConnectionManagerRequestService={sendRequest:async(id,messages)=>{
      calls.push(messages[1].content);return {content:'green eyes, smiling'};
    }};
    Object.assign(host.settings.api,{avatarModel:true,format:'novelai'});
    Object.assign(host.settings,{mode:'manual',models:host.settings.api.formats[2].models,
      styleId:'1',styleName:'酒吧暖光',model:'nai-diffusion-5-full'});
    await f.app.controller.imageService.refresh();
    const baseline=structuredClone(host.settings);
    const panel=await f.app.openManager({speaker:'林雪'});
    await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const find=s=>doc.querySelector('.bam-design '+s);
    const model=find('.bam-avatar-model'),style=find('.bam-avatar-style'),goal=find('.bam-portrait-ai textarea');
    const choose=text=>{
      model.value=[...model.options].find(o=>o.textContent.includes(text)).value;
      model.dispatchEvent(new win.Event('change'));
    };
    const generate=async()=>{find('.bam-tool-start').click();await tick();return host.requests.at(-1).body;};
    assert.equal(model.value,'');
    assert.match(model.options[0].textContent,/默认.*V5 Full/);
    assert.equal(style.parentElement.hidden,false);
    assert.match(style.selectedOptions[0].textContent,/酒吧暖光/);
    assert.doesNotMatch(model.textContent,/4\.5 Curated/);
    goal.value='绿色眼睛，微笑';
    goal.dispatchEvent(new win.Event('input'));
    choose('sunburst');
    assert.doesNotMatch(find('.bam-tool-model').textContent,/转为英文/);
    assert.equal(find('.bam-organize').hidden,false);
    find('.bam-organize input').click();
    const first=await generate();
    assert.equal(first.description,goal.value);
    assert.equal(first.avatarAppearance,undefined);
    assert.equal(find('.bam-portrait-tags').hidden,true);
    assert.equal(first.revision,baseline.api.revision);
    assert.deepEqual(first.avatarRoute,{format:'openai',model:'gpt-image-2.6-sunburst'});
    assert.equal(calls.length,0);
    choose('Gemini');
    const second=await generate();
    assert.deepEqual(second.avatarRoute,{format:'gemini',model:'gemini-nano-banana-3'});
    assert.equal(second.references.length,0,'a generated preview is not an implicit reference');
    assert.equal(second.avatarAppearance,undefined);
    assert.equal(find('.bam-portrait-tags').hidden,true);
    assert.equal(calls.length,0);
    choose('V4.5 Full');
    assert.equal(style.parentElement.hidden,false);
    assert.equal(style.options.length,1);
    assert.equal(style.value,'6');
    assert.match(find('.bam-tool-model').textContent,/转为英文/);
    find('.bam-design-open').click();
    find('.bam-design-portrait-tab').click();
    const third=await generate();
    assert.equal(third.description,'green eyes, smiling');
    assert.deepEqual(third.avatarRoute,{format:'novelai',styleId:'6',styleRevision:'a'});
    choose('NAI · V5 Full');
    assert.equal(style.value,'1');
    style.value='2';style.dispatchEvent(new win.Event('change'));
    assert.equal((await generate()).avatarRoute.styleId,'2');
    assert.deepEqual(host.settings,baseline);
    host.settings.api.revision='other-device';
    await f.app.controller.imageService.refresh();
    panel.design.refresh();
    assert.match(model.selectedOptions[0].textContent,/重新选择/);
    assert.equal(find('.bam-tool-start').disabled,true);
    choose('跟随默认');
    assert.equal(find('.bam-tool-start').disabled,false);
    find('.bam-back').click();
    panel.roles.open('林雪');await tick();
    assert.equal(find('.bam-avatar-model').value,'');
    assert.equal(await f.db.get(getCurrentCharId(),'林雪'),null);
  } finally {host.restore();await f.close();}
});

test('NAI gallery fallback reads explicit traits from the description even when the server stored null',()=>{
  const item={type:'avatar',format:'novelai',description:'1girl, long straight hair, black hair, eyebrow-length bangs, coat, smiling. Bright light.',
    prompt:'artist:example, green eyes, blue hair'};
  const expected={tags:'long hair, straight hair, black hair, eyebrow-length bangs'};
  assert.deepEqual(galleryAppearance(item),expected);
  assert.deepEqual(galleryAppearance({...item,avatarAppearance:null}),expected);
  const saved={tags:'wavy hair, grey eyes',summary:'灰眼睛，卷发'};
  assert.deepEqual(galleryAppearance({...item,avatarAppearance:saved}),saved);
  assert.equal(galleryAppearance({...item,description:'solo, coat, smiling'}),null);
  assert.equal(galleryAppearance({...item,description:undefined}),null);
  assert.equal(galleryAppearance({...item,type:'story'}),undefined);
  assert.equal(galleryAppearance({...item,format:'openai'}),undefined);
});

test('picked NAI portraits show a suggestion or a disabled reason in both adoption paths without extra requests',async()=>{
  const f=await fixture(),host=imageHost(f.context,()=>new Response(new Blob(['portrait'],{type:'image/webp'})));
  try {
    host.settings.api.format='novelai';
    const service=f.app.controller.imageService;
    await service.refresh({mode:'manual',styleId:'1'});
    const generated=await service.generateAvatar('甲','black hair, long straight hair, jacket',null,undefined,'card:card.png');
    const item=host.pictures.get(generated.id);
    item.avatarAppearance=null;
    const panel=await f.app.openManager({speaker:'甲'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const get=s=>f.dom.window.document.querySelector(s),click=async s=>{get(s).click();await tick();};
    const pick=async()=>{
      await click('.bam-tool-gallery');
      await click('.bam-gallery-overlay:last-child .bam-gallery-tile');
      await click('[data-action=pick]');
    };
    const root='.bam-design .bam-portrait-tags';
    await pick();
    assert.equal(get(root).hidden,false);
    assert.equal(get(root+' input').checked,false);
    assert.equal(get(root+' input').disabled,false);
    assert.equal(get(root+' .bam-tags-new').textContent,'black hair, long hair, straight hair');
    get(root+' input').click();
    await click('.bam-tool-save');
    assert.equal(get('.bam-tag-content').value,'black hair, long hair, straight hair');
    await pick();
    assert.equal(get(root).hidden,false);
    assert.equal(get(root+' input').checked,false);
    assert.equal(get(root+' input').disabled,true);
    assert.match(get(root+' .bam-tags-note').textContent,/相同/);
    await click('.bam-discard');
    item.description='solo, head and shoulders, smile';
    await pick();
    assert.equal(get(root).hidden,false);
    assert.equal(get(root+' input').disabled,true);
    assert.match(get(root+' .bam-tags-note').textContent,/没有可提取/);
    await click('.bam-discard');
    await click('.bam-design .bam-back');
    item.description='short hair, green eyes, hat';
    await panel._switchTab('gallery');
    await click('#bam-tab-gallery .bam-gallery-tile');
    assert.match(get('.bam-gen-details').textContent,/short hair, green eyes/);
    await click('[data-action=avatar]');
    assert.equal(get('.bam-gallery-target .bam-portrait-tags').hidden,false);
    assert.equal(get('.bam-gallery-target .bam-tags-new').textContent,'short hair, green eyes');
    assert.equal(host.requests.length,1);
  } finally {host.restore();await f.close();}
});

test('one NAI request separates permanent tags and compares them before opt-in adoption, including from the gallery',async()=>{
  const f=await fixture(),host=imageHost(f.context,n=>new Response(new Blob(['generated'+n],{type:'image/webp'})));
  try {
    const doc=f.dom.window.document,win=f.dom.window,scope=getCurrentCharId(),calls=[];
    f.context.extensionSettings.connectionManager={selectedProfile:'main',profiles:[{mode:'cc',name:'连接',id:'main'}]};
    const appearance={tags:'short hair, green eyes',summary:'短发，绿色眼睛'};
    let response={prompt:'short hair, green eyes, smiling, white sweater',...appearance};
    f.context.ConnectionManagerRequestService={sendRequest:async(id,messages)=>{
      calls.push(messages);
      return {content:JSON.stringify(response)};
    }};
    Object.assign(host.settings.api,{format:'novelai',avatarModel:true});
    Object.assign(host.settings,{model:'nai-diffusion-5-full',mode:'manual',styleId:'1',models:host.settings.api.formats[2].models});
    await f.app.controller.imageService.refresh();
    const profile={name:'林雪',tags:'short hair, blue eyes',locked:false};
    await f.app.setSettings({portraitRules:{[scope]:{appearances:[profile]}}});
    const saved=()=>f.context.extensionSettings.dialogue_renderer.portraitRules[scope].appearances;
    const panel=await f.app.openManager({speaker:'林雪'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const get=s=>doc.querySelector(s),click=async s=>{get(s).click();await tick();};
    const input=(s,value)=>{get(s).value=value;get(s).dispatchEvent(new win.Event('input'));};
    const use='.bam-design .bam-portrait-tags input';
    input('#bam-avatar-goal','眼睛改成绿色，微笑，穿白毛衣');
    await click('.bam-tool-start');
    assert.equal(calls.length,1);
    assert.match(calls[0][0].content,/NAI V5[\s\S]*固定外貌英文标签/);
    assert.equal(typeof calls[0][1].content,'string');
    assert.match(calls[0][1].content,/short hair, blue eyes/);
    assert.equal(host.requests.length,1);
    assert.equal(host.requests[0].body.description,response.prompt);
    assert.deepEqual(host.requests[0].body.avatarAppearance,appearance);
    assert.equal(get('.bam-tags-old').textContent,profile.tags);
    assert.equal(get('.bam-tags-new').textContent,appearance.tags);
    assert.equal(get(use).checked,false);
    assert.deepEqual(saved(),[profile]);
    assert.equal(await f.db.get(scope,'林雪'),null);
    get(use).click();
    await click('.bam-tool-start');
    assert.equal(get(use).checked,false,'a new picture requires a new decision');
    await click('.bam-tool-save');
    assert.deepEqual(saved(),[profile]);
    assert.equal(await (await f.db.get(scope,'林雪')).imageBlob.text(),'generated2');
    await click('.bam-tool-gallery');
    await click('.bam-gallery-overlay:last-child .bam-gallery-tile');
    await click('[data-action=pick]');
    assert.match(get('.bam-design .bam-tags-note').textContent,/默认保留原值/);
    get(use).click();
    const eyes=get('.bam-design .bam-trait-choice[data-kind=conflict] input');
    assert.equal(eyes.checked,false);
    assert.equal(get('.bam-design .bam-tags-final p').textContent,profile.tags);
    eyes.click();
    assert.equal(get('.bam-design .bam-tags-final p').textContent,appearance.tags);
    await click('.bam-tool-save');
    assert.equal(saved()[0].tags,appearance.tags);
    assert.equal(get('.bam-tag-content').value,appearance.tags);
    assert.equal(calls.length,2);
    await click('.bam-design .bam-back');
    await panel._switchTab('gallery');
    await click('#bam-tab-gallery .bam-gallery-tile');
    await click('[data-action=avatar]');
    const target='.bam-gallery-target ';
    input(target+'input[type=text]','阿青');
    assert.equal(get(target+'.bam-tags-old').textContent,'未设置');
    get(target+'.bam-portrait-tags input').click();
    input(target+'input[type=text]','六月');
    assert.equal(get(target+'.bam-portrait-tags input').checked,false);
    get(target+'.bam-portrait-tags input').click();
    await click(target+'button');
    assert.equal(saved().find(row=>row.name==='六月').tags,appearance.tags);
    assert.equal(saved().length,2);
    assert.equal(calls.length,2);
    assert.equal(host.requests.length,2);
  } finally {host.restore();await f.close();}
});

test('locked, unsaved and concurrent profile edits cannot be overwritten by avatar adoption',async()=>{
  const f=await fixture(),host=imageHost(f.context,()=>new Response(new Blob(['new'],{type:'image/webp'})));
  try {
    const doc=f.dom.window.document,win=f.dom.window,scope=getCurrentCharId();
    host.settings.api.format='novelai';
    await f.app.controller.imageService.refresh({mode:'manual',styleId:'1'});
    const store=(tags,locked)=>f.app.setSettings({portraitRules:{[scope]:{appearances:[{name:'甲',tags,locked}]}}});
    await store('brown hair',true);
    const panel=await f.app.openManager({speaker:'甲'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const find=s=>doc.querySelector('.bam-design '+s);
    const click=async s=>{find(s).click();await tick();};
    const fill=(s,value)=>{find(s).value=value;find(s).dispatchEvent(new win.Event('input'));};
    const use='.bam-portrait-tags input';
    fill('#bam-avatar-goal','black hair, green eyes, smiling, outdoors');
    await click('.bam-tool-start');
    assert.ok(find(use).disabled);
    assert.match(find('.bam-tags-note').textContent,/锁定/);
    await click('.bam-design-open');
    await click('.bam-design-labels [role=switch]');
    await click('.bam-design-apply');
    fill('.bam-tag-content','new draft');
    await click('.bam-design-portrait-tab');
    assert.ok(find(use).disabled);
    assert.match(find('.bam-tags-note').textContent,/未保存/);
    await click('.bam-design-open');
    await click('.bam-design-reset');
    await click('.bam-design-portrait-tab');
    assert.equal(find(use).disabled,false);
    find(use).click();
    await store('silver hair',false);
    await click('.bam-tool-save');
    assert.match(find('.bam-tool-status').textContent,/档案已变更/);
    assert.equal(await f.db.get(scope,'甲'),null);
    assert.equal(panel.getSettings().portraitRules[scope].appearances[0].tags,'silver hair');
  } finally {host.restore();await f.close();}
});

test('one role designer handles natural-language NAI avatar edits, opt-in references and tag extraction without cross-saving',async()=>{
  const f=await fixture(),host=imageHost(f.context,n=>new Response(new Blob(['generated'+n],{type:'image/webp'})));
  try {
    const doc=f.dom.window.document,win=f.dom.window,scope=getCurrentCharId(),calls=[];
    f.context.extensionSettings.connectionManager={selectedProfile:'main',profiles:[{mode:'cc',name:'连接',id:'main'}]};
    f.context.ConnectionManagerRequestService={sendRequest:async(id,messages)=>{
      const request=messages[1].content;
      calls.push(request);
      if (messages[0].content.includes('sourceTags')) return {content:JSON.stringify({
        prompt:'short hair, green eyes, smiling',tags:'black hair, short hair, green eyes',sourceTags:'short hair, black hair',
      })};
      return {content:typeof request==='string'?'short hair, green eyes, smiling':JSON.stringify({
        before:'短发',after:'黑色短发，绿色眼睛',diagnosis:'增加瞳色',subject:'girl',tags:'black hair, short hair, green eyes',
      })};
    }};
    win.createImageBitmap=async()=>({width:200,height:200,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,ZmFrZQ==';
    host.settings.api.format='novelai';
    await f.app.controller.imageService.refresh({mode:'manual',styleId:'1'});
    await f.app.setSettings({portraitRules:{[scope]:{appearances:[{name:'林雪',tags:'short hair',locked:false}]}}});
    const panel=await f.app.openManager();
    panel._getImageMeta=async()=>({width:640,height:640});
    assert.ok(panel._row('A'));
    assert.ok(panel._row('林雪'));
    assert.equal(doc.querySelectorAll('.bam-add-actions,.bam-row-images').length,0);
    panel._row('林雪').querySelector('.bam-person-design').click();await tick();
    const find=s=>doc.querySelector('.bam-design '+s);
    const file=find('input[type=file]');
    Object.defineProperty(file,'files',{value:[new Blob(['reference'],{type:'image/png'})]});
    file.dispatchEvent(new win.Event('change'));await tick();
    const goal=find('.bam-portrait-ai textarea');
    goal.value='眼睛改成绿色，微笑';
    goal.dispatchEvent(new win.Event('input'));
    find('.bam-design-open').click();
    assert.equal(find('.bam-tag-content').value,'short hair');
    assert.equal(find('.bam-design-avatar').disabled,true);
    assert.equal(find('.bam-use-preview').hidden,false);
    find('.bam-design-portrait-tab').click();
    assert.equal(goal.value,'眼睛改成绿色，微笑');
    assert.equal(calls.length+host.requests.length,0);
    find('.bam-tool-start').click();await tick();
    assert.match(calls[0][0].text,/short hair.*眼睛改成绿色/);
    assert.equal(calls[0][1].type,'image_url');
    assert.equal(calls[0][1].image_url.url,'data:image/jpeg;base64,ZmFrZQ==');
    assert.equal(host.requests[0].body.avatarAppearance.tags,'black hair, short hair, green eyes');
    assert.equal(host.requests[0].body.description,'short hair, green eyes, smiling');
    assert.equal(atob(host.requests[0].body.references[0].data),'reference');
    assert.equal(await f.db.get(scope,'林雪'),null);
    find('.bam-current-image input').click();
    find('.bam-tool-start').click();await tick();
    assert.deepEqual(host.requests[1].body.references,[]);
    assert.equal(find('.bam-current-image input').checked,false);
    find('.bam-tool-save').click();await tick();
    assert.equal(await (await f.db.get(scope,'林雪')).imageBlob.text(),'generated2');
    find('.bam-design-open').click();
    assert.equal(find('.bam-design-avatar').disabled,false);
    find('.bam-design-avatar').click();await tick();
    assert.equal(calls[2][1].type,'image_url');
    assert.equal(find('.bam-tag-content').value,'short hair, black hair, green eyes');
    assert.equal(f.context.extensionSettings.dialogue_renderer.portraitRules[scope].appearances[0].tags,'short hair');
    find('.bam-design-apply').click();await tick();
    assert.equal(f.context.extensionSettings.dialogue_renderer.portraitRules[scope].appearances[0].tags,'short hair, black hair, green eyes');
    assert.equal(await (await f.db.get(scope,'林雪')).imageBlob.text(),'generated2');
    assert.equal(doc.querySelectorAll('.bam-avatar-item[data-name="林雪"]').length,1);
  } finally {host.restore();await f.close();}
});

test('a portable trial WebP offers its exact fixed tags on upload without adopting or making a request',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const data=await readFile(new URL('../assets/portraits/anime03.webp',import.meta.url));
    const tags='long hair, brown eyes, freckles';
    const portable=portraitDownload(data,{format:'novelai',model:'nai-diffusion-5-full',trial:'original',
      description:'long hair, looking at viewer, sweater',avatarAppearance:{tags}});
    const panel=await f.app.openManager({speaker:'阿青'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const q=s=>f.dom.window.document.querySelector('.bam-design '+s);
    const input=q('input[type=file]');
    Object.defineProperty(input,'files',{value:[new Blob([portable],{type:'image/webp'})]});
    input.dispatchEvent(new f.dom.window.Event('change'));await tick();
    assert.equal(q('.bam-tags-new').textContent,tags);
    assert.equal(q('.bam-portrait-tags input').checked,false);
    assert.equal(await f.db.get(getCurrentCharId(),'阿青'),null);
    assert.equal(host.requests.length,0);
    assert.equal(host.pictures.size,0);
  } finally {host.restore();await f.close();}
});

test('portrait trials default to the assigned image, reuse it on retry and keep adoption separate from tags',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const scope=getCurrentCharId(),doc=f.dom.window.document,service=f.app.controller.imageService;
    f.context.extensionSettings.connectionManager={selectedProfile:'main',profiles:[{mode:'cc',name:'连接',id:'main'}]};
    const proposal={subject:'girl',before:'短发',after:'黑色长发',diagnosis:'新增发色',tags:'black hair, long hair'};
    f.context.ConnectionManagerRequestService={sendRequest:async()=>({content:JSON.stringify(proposal)})};
    host.settings.api.format='novelai';
    await service.refresh({mode:'manual',styleId:'1'});
    await f.db.add(scope,'林雪',new Blob(['original'],{type:'image/webp'}));
    const original={name:'林雪',tags:'short hair',locked:false};
    await f.app.setSettings({portraitRules:{[scope]:{appearances:[original]}}});
    const panel=await f.app.openManager();
    panel._getImageMeta=async()=>({width:200,height:200});
    const find=s=>doc.querySelector('.bam-design '+s);
    async function open() {
      panel._row('林雪').querySelector('.bam-person-design').click();await tick();
      find('.bam-design-open').click();
      find('.bam-design-run').click();await tick();
      return find('.bam-trial-reference input');
    }
    const toggle=await open();
    assert.equal(toggle.checked,true);
    assert.match(find('.bam-trial-cost').textContent,/10 Anlas/);
    assert.equal(host.requests.length,0);
    const preview=service.previewImage.bind(service);
    service.previewImage=(url,body,...args)=>{
      if (body.trial==='proposal') throw new Error('暂时失败');
      return preview(url,body,...args);
    };
    const draw=async()=>{find('.bam-trial-start').click();await tick();};
    await draw();
    assert.equal(host.requests.length,1);
    assert.match(find('.bam-trial-cost').textContent,/5 Anlas/);
    service.previewImage=preview;
    await draw();
    assert.equal(host.requests.length,2);
    const [a,b]=host.requests.map(request=>request.body);
    assert.equal(atob(a.references[0].data),'original');
    assert.equal(a.references[0].source,'avatar');
    assert.deepEqual({...a,trial:'proposal',tags:proposal.tags},b);
    toggle.click();
    assert.equal(find('.bam-trial-results').hidden,true);
    assert.doesNotMatch(find('.bam-trial-cost').textContent,/Anlas/);
    await draw();
    assert.equal(host.requests.length,4);
    for (const {body} of host.requests.slice(2)) {
      assert.deepEqual(body.references,[]);
      assert.equal(body.seed,a.seed);
    }
    const use=find('.bam-trial-use');
    use.click();await tick();
    assert.equal(await (await f.db.get(scope,'林雪')).imageBlob.text(),'trial');
    assert.equal(use.disabled,true);
    assert.equal(find('.bam-trial-results').hidden,false);
    assert.equal(find('.bam-tag-content').value,proposal.tags);
    assert.deepEqual(f.context.extensionSettings.dialogue_renderer.portraitRules[scope].appearances[0],original);
    assert.equal(host.requests.length,4);
    find('.bam-tag-goal').value='保持原方案';
    find('.bam-design-run').click();await tick();
    assert.equal(toggle.checked,false);
    toggle.click();await draw();
    assert.equal(atob(host.requests.at(-1).body.references[0].data),'trial');
    find('.bam-design-reset').click();
    find('.bam-back').click();
    await f.db.addMoodAvatar(scope,'林雪',IMAGE_REFERENCE,new Blob(['dedicated'],{type:'image/webp'}));
    assert.equal((await open()).checked,true);
    assert.match(find('.bam-trial-reference').textContent,/参考专属图/);
    await draw();
    assert.deepEqual(host.requests.at(-1).body.references,[{name:'林雪',source:'custom',data:btoa('dedicated')}]);
    find('.bam-design-reset').click();
    find('.bam-back').click();
    await service.refresh({mode:'manual',styleId:'1',references:false});
    const disabled=await open();
    assert.equal(disabled.disabled,true);
    assert.equal(disabled.checked,false);
    await draw();
    assert.deepEqual(host.requests.at(-1).body.references,[]);
  } finally {host.restore();await f.close();}
});

test('design uses a chosen profile for text and photos, previews both variants at one seed and only applies on request',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,doc=win.document,scope=getCurrentCharId(),calls=[];
    const profiles=[{name:'主聊天',model:'text',mode:'cc',id:'primary'},{name:'看图',model:'vision',mode:'cc',id:'vision'},
      {name:'向量',id:'embed',mode:'embed'},{name:'排序',id:'sort',mode:'rerank'}];
    f.context.extensionSettings.connectionManager={profiles,selectedProfile:'primary'};
    let response={subject:'girl',before:'蓝眼睛',after:'琥珀色眼睛',diagnosis:'原来的眼睛颜色不符。',tags:'black hair, amber eyes'};
    f.context.ConnectionManagerRequestService={sendRequest:async(...args)=>{calls.push(args);return {content:JSON.stringify(response)};}};
    win.createImageBitmap=async()=>({width:200,height:200,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,ZmFrZQ==';
    host.settings.api.format='novelai';
    await f.app.controller.imageService.refresh({mode:'manual',styleId:'1'});
    const original={name:'林雪',tags:'black hair, blue eyes',locked:true};
    await f.app.setSettings({portraitRules:{[scope]:{appearances:[original]}}});
    const saved=()=>f.context.extensionSettings.dialogue_renderer.portraitRules[scope].appearances[0];
    const panel=await f.app.openManager();
    panel._getImageMeta=async()=>({width:200,height:200});
    const find=s=>doc.querySelector('.bam-design '+s);
    assert.equal(doc.querySelector('#bam-nav-avatar').getAttribute('aria-label'),'角色设置');
    const open=async()=>{
      panel._row('林雪').querySelector('.bam-person-design').click();await tick();
      find('.bam-design-open').click();
    };
    const select=doc.querySelector('#bam-tab-modules #bam-ai-profile');
    assert.equal(select.options.length,3);
    assert.equal(select.value,'');
    select.value='vision';select.dispatchEvent(new win.Event('change',{bubbles:true}));await tick();
    assert.equal(f.context.extensionSettings.connectionManager.selectedProfile,'primary');
    assert.equal(f.context.extensionSettings.dialogue_renderer.aiProfileId,'vision');
    await open();
    assert.equal(find('.bam-design-profile'),null);
    assert.match(find('.bam-design-hint').textContent,/看图/);
    find('.bam-tag-goal').value='把眼睛改成琥珀色，其他保持不变';
    assert.equal(calls.length,0);
    find('.bam-design-run').click();await tick();
    assert.equal(calls[0][0],'vision');
    assert.match(calls[0][1][1].content,/琥珀色.*其他保持不变/);
    assert.doesNotMatch(JSON.stringify(calls[0][1]),/原始内容/);
    assert.equal(calls[0][3].includePreset,false);
    assert.equal(find('[data-result=after]').textContent,'琥珀色眼睛');
    assert.equal(find('.bam-trial-reference input').disabled,true);
    assert.equal(find('.bam-trial-reference input').checked,false);
    assert.equal(host.requests.length,0);
    assert.deepEqual(saved(),original);
    find('.bam-trial-start').click();await tick();
    assert.equal(host.requests.length,2);
    const [a,b]=host.requests.map(request=>request.body);
    assert.equal(a.tags,original.tags);
    assert.deepEqual(a.references,[]);
    assert.equal(b.tags,response.tags);
    assert.deepEqual({...a,tags:b.tags,trial:b.trial},b);
    assert.equal(a.name,'林雪');
    assert.equal(a.card,'card:card.png');
    assert.equal(a.trial,'original');
    assert.equal(b.trial,'proposal');
    assert.equal(host.pictures.size,2);
    assert.match(find('.bam-tool-status').textContent,/已存入/);
    assert.equal(a.styleId,'1');
    assert.ok(Number.isInteger(a.seed));
    find('.bam-design-portrait-tab').click();
    const file=find('input[type=file]');
    Object.defineProperty(file,'files',{value:[new Blob(['original metadata'],{type:'image/png'})]});
    file.dispatchEvent(new win.Event('change'));await tick();
    assert.equal(calls.length,1);
    response={...response,tags:'long hair, dark purple hair, smile, earrings'};
    find('.bam-design-open').click();
    assert.equal(find('.bam-tag-content').value,'black hair, amber eyes');
    find('.bam-use-preview').click();await tick();
    const parts=calls[1][1][1].content;
    assert.match(parts[0].text,/black hair, amber eyes/);
    assert.equal(parts[1].image_url.url,'data:image/jpeg;base64,ZmFrZQ==');
    const changeColor=find('.bam-design-labels .bam-trait-choice[data-kind=conflict] input');
    assert.equal(changeColor.checked,false);
    assert.equal(find('.bam-tag-content').value,'black hair, amber eyes, long hair');
    changeColor.click();await tick();
    assert.equal(find('.bam-tag-content').value,'amber eyes, long hair, dark purple hair');
    assert.equal(host.requests.length,2,'reviewing traits does not generate another preview');
    changeColor.click();await tick();
    find('.bam-trial-start').click();await tick();
    assert.equal(host.requests.length,3);
    assert.equal(host.requests[2].body.tags,'black hair, amber eyes, long hair');
    assert.equal(host.requests[2].body.seed,a.seed);
    assert.equal(host.requests[2].body.trial,'proposal');
    assert.deepEqual(host.requests[2].body.references,[],'unadopted drafts are not sent as references');
    assert.equal(host.pictures.size,3,'the original profile preview is not duplicated');
    assert.equal(await f.db.get(scope,'林雪'),null);
    assert.deepEqual(saved(),original);
    find('.bam-design-apply').click();await tick();
    assert.deepEqual(saved(),{...original,tags:'black hair, amber eyes, long hair'});
    assert.equal(find('.bam-tag-content').value,saved().tags);
    find('.bam-design-portrait-tab').click();
    assert.equal(find('.bam-tool-save').hidden,false);
    find('.bam-discard').click();
    find('.bam-back').click();
    assert.equal(doc.querySelector('.bam-design'),null);
    await open();
    assert.equal(select.value,'vision');
    response={...response,tags:'bad;@image:private'};
    find('.bam-design-run').click();await tick();
    assert.match(find('[role=status].bam-tool-status').textContent,/标签格式无效/);
    assert.equal(find('.bam-design-apply').disabled,true);
    assert.equal(saved().tags,'black hair, amber eyes, long hair');
    panel.close();
  } finally {host.restore();await f.close();}
});

test('design never falls back to another profile and discards results after a card switch or cancellation',async()=>{
  const f=await fixture({settings:{aiProfileId:'missing'}});
  try {
    const doc=f.dom.window.document,profiles=[{name:'主聊天',model:'text',mode:'cc',id:'primary'}];
    f.context.extensionSettings.connectionManager={profiles,selectedProfile:'primary'};
    let finish,signal,count=0;
    f.context.ConnectionManagerRequestService={sendRequest:async(id,messages,tokens,opts)=>{
      count++;
      signal=opts.signal;
      return new Promise(resolve=>{finish=()=>resolve({content:JSON.stringify({
        before:'未设置',diagnosis:'新增发色',after:'黑发',subject:'girl',tags:'black hair',
      })});});
    }};
    const panel=await f.app.openManager();
    const open=async()=>{
      panel.roles.open('林雪','tags');await tick();
    };
    await open();
    assert.ok(doc.querySelector('.bam-design-run').disabled);
    assert.match(doc.querySelector('.bam-design-hint').textContent,/全局 AI 连接/);
    doc.querySelector('.bam-design .bam-back').click();
    const select=doc.querySelector('#bam-ai-profile');
    assert.match(select.selectedOptions[0].textContent,/失效/);
    select.value='primary';
    select.dispatchEvent(new f.dom.window.Event('change'));await tick();
    const request=async()=>{
      await open();
      doc.querySelector('.bam-design .bam-tag-goal').value='黑色头发';
      doc.querySelector('.bam-design-run').click();
    };
    await request();
    assert.equal(count,1);
    f.context.characters.push({avatar:'other.png'});
    f.context.characterId=1;
    finish();await tick();
    assert.match(doc.querySelector('.bam-design .bam-tool-status').textContent,/角色卡已切换/);
    assert.ok(doc.querySelector('.bam-design-apply').disabled);
    f.context.characterId=0;
    doc.querySelector('.bam-design .bam-back').click();
    await request();
    f.dom.window.confirm=()=>true;
    doc.querySelector('.bam-design .bam-back').click();
    assert.equal(signal.aborted,true);
    finish();await tick();
    assert.deepEqual(f.context.extensionSettings.dialogue_renderer.portraitRules,{});
    assert.equal(doc.querySelector('.bam-design'),null);
    panel.close();
  } finally {await f.close();}
});

test('new NAI replies save per-card appearance once, keep aliases and temporary changes out of the profile and support locks',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  const doc=f.dom.window.document,body=doc.querySelector('.mes_text');
  const scope=getCurrentCharId(),rules=()=>f.context.extensionSettings.dialogue_renderer.portraitRules;
  const send=async(lines,received=true)=>{
    const mes=lines.join('\n');
    f.context.chat[0]={mes};
    body.innerHTML=lines.map(l=>'<p>'+l+'</p>').join('');
    if (received) for (const call of f.events.get('received')) call(0,'normal');
    await tick();await tick();
  };
  try {
    host.settings.api.format='novelai';
    await f.app.controller.imageService.refresh({mode:'auto'});
    await f.app.setSettings({portraitRules:{[scope]:{aliases:[{name:'林雪',aliases:['小雪']}]},
      _global_:{appearances:[{name:'测试用户',tags:'black hair',locked:true}]}}});
    const scene='1girl, 1boy, two-shot. By the window, she smiles at him. He holds the camera.';
    const image='@image:摄影社|陈砚|小雪、我|窗边合影 @frame:square @nai:'+scene+';girl, smiling;boy, standing, holding camera';
    const profile='@appearance:林雪|brown hair, green eyes';
    await send([image,profile],false);
    assert.equal(rules()[scope].appearances,undefined);
    assert.equal(host.requests.length,0);
    await send([image,profile,'@appearance:旁人|tall','@appearance:我|red hair']);
    assert.doesNotMatch(body.textContent,/@appearance|@frame|@nai|green eyes|By the window|holding camera/);
    assert.deepEqual(rules()[scope].appearances,[{name:'林雪',tags:'brown hair, green eyes',locked:false}]);
    assert.match(f.prompts.get(PROMPT_IDS.image).text,/已建外貌档案.*林雪/);
    assert.equal(host.requests.length,1);
    assert.equal(host.requests[0].body.frame,'square');
    assert.deepEqual(host.requests[0].body.naiTags,[scene,'girl, smiling, brown hair, green eyes','boy, standing, holding camera, black hair']);
    const panel=await f.app.openManager({speaker:'林雪'});
    await tick();
    doc.querySelector('.bam-design-open').click();
    const field=s=>doc.querySelector('.bam-design-labels '+s);
    assert.equal(field('.bam-tag-content').value,'brown hair, green eyes');
    field('[role=switch]').click();
    doc.querySelector('.bam-design-apply').click();await tick();
    assert.equal(rules()[scope].appearances[0].locked,true);
    panel.close();
    await send(['@image:林雪|染了蓝发 @frame:portrait @nai:1girl, full body;girl, blue hair, walking','@appearance:林雪|blue hair']);
    assert.equal(rules()[scope].appearances[0].tags,'brown hair, green eyes');
    assert.equal(host.requests.at(-1).body.naiTags[1],'girl, blue hair, walking, green eyes');
    f.context.characters.push({avatar:'other.png'});
    f.context.characterId=1;
    for (const call of f.events.get('chat')) call();
    await send(['@image:林雪|远景 @nai:1girl, forest;girl, standing']);
    assert.equal(host.requests.at(-1).body.naiTags[1],'girl, standing');
    assert.equal(host.requests.at(-1).body.frame,'portrait');
    assert.doesNotMatch(f.prompts.get(PROMPT_IDS.image).text,/已建外貌档案.*林雪/);
  } finally {host.restore();await f.close();}
});

test('inline editor and gallery share per-image NAI changes, leave original chat and defaults intact',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const doc=f.dom.window.document;
    host.settings.api.format='novelai';
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:['nai-diffusion-5-full'],styleId:'1'});
    await f.app.controller.imageService.refresh();
    const body=doc.querySelector('.mes_text');
    const line='@image:林雪|翻书 @frame:portrait @nai:1girl, full body;girl, reading';
    f.context.chat[0].mes=line;
    body.innerHTML='<p>'+line+'</p><p>@appearance:林雪|brown hair</p>';
    f.context.chat[0].mes+='\n@appearance:林雪|brown hair';
    for (const call of f.events.get('received')) call(0,'normal');
    await tick();await tick();
    assert.equal(host.requests.length,0);
    body.querySelector('.bd-image-action').click();await tick();
    assert.equal(host.requests[0].body.frame,'portrait');
    body.querySelector('.bd-image-edit').click();await tick();
    const find=s=>doc.querySelector('.bd-redraw '+s);
    assert.equal(find('.bd-redraw-tags label:nth-child(2) textarea').value,'girl, reading, brown hair');
    find('select').value='6';
    find('select').dispatchEvent(new f.dom.window.Event('change'));
    find('.bd-redraw-description').value='微笑';
    assert.equal(find('.bd-redraw-tags label').textContent,'场景提示词');
    const scene='1girl, close-up. In the soft light, she smiles.';
    find('.bd-redraw-tags textarea').value=scene;
    find('.bd-redraw-tags label:nth-child(2) textarea').value='girl, smiling';
    find('.bd-redraw-negative').value='blurry';
    find('[value=square]').click();
    find('.bd-redraw-seed button').click();
    find('.bd-redraw-submit').click();await tick();
    const second=host.requests[1].body;
    assert.equal(second.seed,123);
    assert.equal(second.styleId,'6');
    assert.equal(second.negative,'blurry');
    assert.equal(second.keepOriginal,true);
    assert.equal(second.frame,'square');
    assert.equal(second.id,host.requests[0].body.id);
    assert.deepEqual(second.naiTags,[scene,'girl, smiling']);
    assert.equal(body.querySelector('.bd-photo-text').textContent,'微笑');
    assert.equal(host.settings.styleId,'1');
    assert.ok(f.context.chat[0].mes.startsWith(line));
    await f.app.openManager({tab:'gallery'});
    doc.querySelector('.bam-gallery-tile').click();
    doc.querySelector('[data-action=edit]').click();await tick();
    assert.equal(find('.bd-redraw-description').value,'微笑');
    assert.equal(find('.bd-redraw-tags textarea').value,scene);
    assert.equal(find('select').value,'6');
    find('header button').click();await tick();
    assert.equal(host.requests.length,2);
  } finally {host.restore();await f.close();}
});

test('NAI keeps English scene prose together and binds prop and action tags to the right actors',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    host.settings.api.format='novelai';
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:['nai-diffusion-5-full'],styleId:'1'});
    await f.app.openManager({tab:'gallery'});
    await tick();
    const doc=f.dom.window.document;
    const prompt=f.prompts.get(PROMPT_IDS.image).text;
    assert.match(prompt,/主动地配图/);
    assert.match(prompt,/独特魅力/);
    assert.match(prompt,/优先画关键互动/);
    assert.doesNotMatch(prompt,/[0-9一二三四五六七八九十]+\s*张/);
    assert.match(prompt,/source#hug.*target#hug/);
    assert.doesNotMatch(prompt,/画面描述应独立、具体/);
    assert.match(f.prompts.get(PROMPT_IDS.chat).text,/@image:会话.* @nai:场景提示词;人物标签/);
    const examples=prompt.split('\n').filter(line=>line.startsWith('@image:'));
    const entries=examples.map(line=>parseDialogueLine(line));
    for (const entry of entries) {
      assert.equal(entry.kind,'dialogue');
      assert.equal(entry.naiTags.length,entry.participants.length+1);
      assert.doesNotMatch(entry.text,/@nai:/);
    }
    const empty=entries.find(e=>!e.participants.length);
    assert.match(empty.naiTags[0],/^no humans,.*\. A blue umbrella .*\. Warm light/);
    const pair=entries.find(e=>e.participants.length===2);
    assert.match(prompt,/全身动作时才用 full body/);
    assert.match(prompt,/近景省略鞋袜/);
    assert.equal(pair.frame,'landscape');
    assert.match(pair.naiTags[0],/^1girl, 1boy.*upper body, two-shot.*\. Soft light.*offers him a book\. He looks down.*fingertips/);
    assert.doesNotMatch(pair.naiTags.join(','),/full body|barefoot|shoes/);
    assert.match(pair.naiTags[1],/^girl, standing, on the left,.*holding book/);
    assert.match(pair.naiTags[2],/^boy, standing, on the right,.*reaching out/);
    assert.match(pair.naiTags[1],/pos:30\/48$/);
    assert.match(pair.naiTags[2],/pos:70\/52$/);
    assert.match(prompt,/越肩视角/);
    assert.doesNotMatch(pair.naiTags[2],/holding book/);
    const body=doc.querySelector('.mes_text');
    const line=examples[entries.indexOf(pair)];
    f.context.chat[0].mes=line;
    const paragraph=doc.createElement('p');
    paragraph.textContent=line;
    body.replaceChildren(paragraph);
    await tick();
    assert.equal(body.querySelector('.bd-photo-text').textContent,pair.text);
    assert.doesNotMatch(body.textContent,/@nai:|standing|two-shot|offers him|fingertips/);
    body.querySelector('.bd-image-action').click();
    await tick();
    assert.deepEqual(host.requests[0].body.naiTags,pair.naiTags);
    assert.deepEqual(host.requests[0].body.participants,pair.participants);
    assert.equal(host.requests[0].body.description,pair.text);
    await f.app.setSettings({imagesEnabled:false});
    assert.equal(f.prompts.get(PROMPT_IDS.image).text,'');
    assert.doesNotMatch(f.prompts.get(PROMPT_IDS.chat).text,/@image:|@nai:/);
  } finally {host.restore();await f.close();}
});

test('legacy pacing is retained across direct NAI, GPT, Banana and description-only, with separate provider formats',async()=>{
  const f=await fixture({settings:{naiPacing:'high'}});
  const host=imageHost(f.context);
  try {
    const win=f.dom.window,doc=win.document;
    const prompt=()=>f.prompts.get(PROMPT_IDS.image).text;
    const change=async(format,mode)=>{
      host.settings.api.format=format;
      host.settings.mode=mode;
      win.dispatchEvent(new win.Event('online'));await tick();
    };
    await f.app.openManager({tab:'gallery'});await tick();
    const pacing=doc.querySelector('.bam-image-pacing');
    const nai=doc.querySelector('[data-template=imageNai] textarea');
    const plain=doc.querySelector('[data-template=image] textarea');
    assert.equal(pacing.hidden,false);
    assert.equal(pacing.querySelector('[role=radiogroup]').getAttribute('aria-label'),'配图节奏');
    assert.equal(pacing.querySelector('strong').textContent,'配图节奏');
    assert.match(prompt(),/沿剧情推进积极写/);
    assert.equal(plain.value,prompt());
    await change('novelai','manual');
    assert.equal(pacing.hidden,false);
    assert.equal(pacing.querySelector(':checked').value,'high');
    assert.match(prompt(),/沿剧情推进积极写/);
    assert.equal(nai.value,prompt());
    pacing.querySelector('[value=low]').click();await tick();
    assert.match(prompt(),/克制配图/);
    assert.equal(nai.value,prompt());
    for (const [format,mode] of [['novelai','off'],['openai','auto'],['gemini','manual']]) {
      await change(format,mode);
      assert.equal(pacing.hidden,false);
      assert.match(prompt(),/克制配图/);
      assert.doesNotMatch(prompt(),/@nai:|@appearance:|@rating:/);
      assert.equal(plain.value,prompt());
      pacing.querySelector('[value=medium]').click();await tick();
      assert.equal(prompt(),moduleFor('image').prompt);
      assert.equal(plain.value,prompt());
      pacing.querySelector('[value=low]').click();await tick();
      assert.equal(f.context.extensionSettings.dialogue_renderer.imagePacing,'low');
      assert.match(plain.value,/克制配图/);
    }
    await change('novelai','auto');
    assert.match(prompt(),/克制配图/);
    assert.equal(pacing.querySelector(':checked').value,'low');
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('NAI and general image templates keep separate drafts, saves and resets across format and mode changes',async()=>{
  const general='我的通用配图规则';
  const f=await fixture({settings:{modulePrompts:{image:general}}});
  const host=imageHost(f.context);
  try {
    const doc=f.dom.window.document;
    const panel=await f.app.openManager({tab:'gallery'});
    const prompt=()=>f.prompts.get(PROMPT_IDS.image).text;
    const editor=id=>doc.querySelector('[data-module=image] [data-template="'+id+'"]');
    const plain=editor('image'),nai=editor('imageNai');
    const change=(box,text)=>{
      const field=box.querySelector('textarea');
      field.value=text;
      field.dispatchEvent(new f.dom.window.Event('input',{bubbles:true}));
    };
    const refresh=async(format,mode)=>{
      const previous=f.prompts.get(PROMPT_IDS.image);
      host.settings.api.format=format;
      host.settings.mode=mode;
      f.dom.window.dispatchEvent(new f.dom.window.Event('online'));
      // The editor updates before the asynchronous prompt rebuild has finished.
      for (let i=0;i<25 && previous===f.prompts.get(PROMPT_IDS.image);i++) await tick();
      assert.notEqual(f.prompts.get(PROMPT_IDS.image),previous,'image prompt was not refreshed');
    };
    assert.equal(prompt(),general);
    assert.equal(nai.hidden,true);
    change(plain,'通用草稿');
    await refresh('novelai','auto');
    const original=prompt();
    assert.match(original,/@nai:/);
    assert.doesNotMatch(original,/我的通用配图规则/);
    assert.equal(nai.hidden,false);
    assert.equal(nai.querySelector('textarea').value,original);
    assert.match(plain.querySelector('summary').textContent,/未保存/);
    assert.equal(plain.hidden,false);
    const custom='仅为转折配图，使用 @nai:英文标签';
    change(nai,custom);
    nai.querySelector('.bam-save-module').click();await tick();
    assert.equal(prompt(),custom);
    assert.deepEqual(f.context.extensionSettings.dialogue_renderer.modulePrompts,{image:general,imageNai:custom});
    assert.equal(panel.modules.dirty(),true);
    assert.equal(plain.querySelector('textarea').value,'通用草稿');
    plain.querySelector('.bam-save-module').click();await tick();
    assert.equal(plain.hidden,true);
    assert.equal(prompt(),custom);
    for (const [format,mode] of [['novelai','off'],['gemini','auto'],['openai','manual']]) {
      await refresh(format,mode);
      assert.equal(nai.hidden,true);
      assert.equal(plain.hidden,false);
      assert.equal(prompt(),'通用草稿');
      assert.doesNotMatch(f.prompts.get(PROMPT_IDS.chat).text,/@nai:/);
    }
    await refresh('novelai','manual');
    assert.equal(prompt(),custom);
    nai.querySelector('.bam-reset-module').click();
    assert.equal(prompt(),custom);
    nai.querySelector('.bam-save-module').click();await tick();
    assert.equal(prompt(),original);
    assert.deepEqual(f.context.extensionSettings.dialogue_renderer.modulePrompts,{image:'通用草稿'});
    assert.equal(panel.modules.dirty(),false);
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('Explore links only use the public origin and reject inaccessible, mismatched and oversized posts',async t=>{
  const id='12345678-1234-4321-8000-0123456789ab';
  const link='https://novelai.net/explore/image/'+id;
  const calls=[];
  let response;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push({url,options});
    return response;
  });
  for (const invalid of ['',link+'/other',link.replace('https','http'),link.replace('.net/','.net.example/'),
    link.replace('novelai.net','name@novelai.net'),link.replace(id,'not-an-id')]) {
    await assert.rejects(importExplore(null,invalid),/作品链接/);
  }
  assert.equal(calls.length,0);
  for (const [result,message] of [
    [new Response(null,{status:404}),/公开作品/],
    [new Response(null,{status:429}),/频繁/],
    [new Response('<html>'),/作品信息/],
    [Response.json({id,deleted:true,image:{}}),/不可用/],
    [Response.json({id:'another',image:{}}),/不可用/],
    [new Response('data',{headers:{'content-length':2**21}}),/参数过大/],
    [new Response(new Uint8Array(2**20+1)),/参数过大/],
  ]) {
    response=result;
    await assert.rejects(importExplore(null,' '+link+'/?share=ignored#abc '),message);
  }
  for (const {url,options} of calls) {
    assert.equal(url,'https://explore.novelai.net/post/'+id);
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers,undefined);
  }
});

test('NAI reference choices survive a refresh and WebP alpha checks ignore metadata noise',async()=>{
  const pixels=new Uint8ClampedArray(16*4).fill(254);
  assert.equal(transparentEdges(pixels,4),false);
  pixels.fill(0,0,16);
  assert.equal(transparentEdges(pixels,4),true);
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window;
    host.settings.mode='manual';
    host.settings.api.formats.find(f=>f.id==='novelai').hasKey=true;
    await f.app.openManager({tab:'gallery'});
    const box=win.document.querySelector('.bam-image-settings');
    const strength=box.querySelector('#bam-image-strength'),same=box.querySelector('#bam-image-outfit');
    assert.equal(strength.value,'balanced');
    assert.equal(same.checked,false);
    const ref=box.querySelector('#bam-image-references');
    ref.click();
    assert.ok(box.querySelector('.bam-nai-reference').hidden);
    ref.click();
    assert.ok(!box.querySelector('.bam-nai-reference').hidden);
    strength.value='strict';
    strength.dispatchEvent(new win.Event('change',{bubbles:true}));
    same.click();
    box.querySelector('.bam-primary').click();await tick();
    assert.equal(host.settings.naiStrength,'strict');
    assert.equal(host.settings.naiSameOutfit,true);
    assert.equal(host.requests.length,0);
    assert.equal(host.settings.api.format,'openai');
  } finally {host.restore();await f.close();}
});

test('Explore import keeps a canonical work ID with its thumbnail, including after a rename',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const id='12345678-1234-4321-8000-0123456789ab';
    const link='https://novelai.net/explore/image/'+id;
    const endpoint='https://explore.novelai.net/post/';
    const win=f.dom.window;
    win.createImageBitmap=async()=>({width:1024,height:1024,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/webp;base64,ZmFrZQ==';
    const requests=[];
    const previous=globalThis.fetch;
    globalThis.fetch=async (url,options)=>{
      if (!url.startsWith(endpoint)) return previous(url,options);
      requests.push(url);
      assert.equal(options.credentials,'omit');
      assert.equal(options.headers,undefined);
      if (url===endpoint+'blob/'+id) return new Response(new Uint8Array([255,216,255]));
      const meta={Source:'NovelAI Diffusion V5 0ADF9AB7',Comment:JSON.stringify({
        prompt:'private subject, anime coloring, 1.2::year 2025::, fuzzy shading',seed:34122,steps:23,scale:5,cfg_rescale:0,
        v4_negative_prompt:{caption:{base_caption:'watermark, film grain',char_captions:[{char_caption:'private'}]}},
        sampler:'k_euler_ancestral',noise_schedule:'karras',
      })};
      return Response.json({id,title:'冬日',image:{nai_metadata:JSON.stringify(meta)}});
    };
    const panel=await f.app.openManager({tab:'gallery'});
    const find=selector=>win.document.querySelector('.bam-gallery-overlay '+selector) || win.document.querySelector('.bam-image-settings '+selector);
    const format=find('#bam-image-format');
    format.value='novelai';
    format.dispatchEvent(new win.Event('change',{bubbles:true}));
    await tick();
    find('.bam-nai-open').click();
    find('.bam-nai-link').click();
    const input=find('.bam-nai-url');
    assert.equal(win.document.activeElement,input);
    input.value='https://example.org/';
    find('.bam-nai-read').click();
    await tick();
    assert.match(find('.bam-nai-note').textContent,/作品链接/);
    assert.equal(requests.length,0);
    find('.bam-nai-link').click();
    assert.equal(input.value,'');
    assert.equal(format.disabled,false);
    find('.bam-nai-link').click();
    input.value=link+'?ignored=private';
    input.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    await tick();
    assert.deepEqual(requests,[endpoint+id,endpoint+'blob/'+id]);
    assert.equal(find('.bam-nai-editor').hidden,false);
    assert.equal(find('.bam-nai-version').value,'nai-diffusion-5-full');
    assert.equal(find('.bam-nai-name').value,'冬日');
    assert.equal(find('.bam-nai-negative').value,'watermark, film grain');
    assert.equal(find('.bam-nai-advanced').open,false);
    assert.equal(find('[name=noise_schedule]').options.length,1);
    assert.equal(find('[name=steps]').value,'23');
    assert.match(find('.bam-tool-head strong').textContent,/画风库/);
    assert.match(find('.bam-nai-note').textContent,/已提取画风标签/);
    assert.match(find('.bam-nai-suggestions').textContent,/fuzzy shading/);
    assert.doesNotMatch(find('.bam-nai-suggestions').textContent,/private subject/);
    assert.equal(find('.bam-nai-tags').value,'');
    assert.equal(find('.bam-nai-style').value,'anime coloring, 1.2::year 2025 ::');
    assert.equal(host.templateRequests.length,0);
    assert.equal(panel.modules.dirty(),true);
    find('.bam-nai-store').click();
    await tick();
    assert.equal(host.templateRequests.length,1);
    assert.deepEqual(host.templateRequests[0].body,{name:'冬日',model:'nai-diffusion-5-full',importSource:{kind:'explore',id},
      artists:'',style:'anime coloring, 1.2::year 2025 ::',preview:'ZmFrZQ==',negative:'watermark, film grain',
      styleOptions:{source:'anime coloring, 1.2::year 2025 ::, fuzzy shading',words:['fuzzy shading']},
      sampling:{sampler:'k_euler_ancestral',noise_schedule:'karras',steps:23,scale:5,cfg_rescale:0}});
    find('.bam-nai-link').click();
    input.value=link;
    find('.bam-nai-read').click();await tick();
    assert.match(find('.bam-nai-duplicate').textContent,/冬日/);
    find('.bam-nai-suggestions button').click();
    assert.match(find('.bam-nai-style').value,/, fuzzy shading$/);
    assert.equal(find('.bam-nai-suggestions button').getAttribute('aria-pressed'),'true');
    find('.bam-nai-style').value='anime coloring, 1.2::year 2025 ::';
    const steps=find('[name=steps]');
    steps.value='24';
    steps.dispatchEvent(new win.Event('input',{bubbles:true}));
    assert.equal(find('.bam-nai-duplicate').textContent,'');
    assert.equal(find('.bam-nai-similar').textContent,'');
    find('.bam-nai-cancel').click();
    assert.equal(host.templateRequests.length,1);
    find('.bam-nai-edit').click();
    assert.equal(find('.bam-nai-duplicate').textContent,'');
    assert.equal(find('.bam-nai-tags').value,'');
    assert.equal(find('.bam-nai-style').value,'anime coloring, 1.2::year 2025 ::');
    find('.bam-nai-tags').value='artist:example';
    assert.equal(find('.bam-nai-source a').href,link);
    assert.equal(find('.bam-nai-source a').getAttribute('referrerpolicy'),'no-referrer');
    let copied;
    Object.defineProperty(win.navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});
    find('.bam-nai-copy').click();await tick();
    assert.equal(copied,link);
    find('.bam-nai-name').value='新名字';
    const change=(selector,value)=>{
      find(selector).value=value;
      find(selector).dispatchEvent(new win.Event('change',{bubbles:true}));
    };
    change('.bam-nai-version','nai-diffusion-4-5-full');
    change('[name=noise_schedule]','exponential');
    change('[name=sampler]','k_dpmpp_2m');
    change('.bam-nai-version','nai-diffusion-5-full');
    assert.equal(find('[name=noise_schedule]').value,'karras');
    change('.bam-nai-version','nai-diffusion-4-5-full');
    assert.equal(find('[name=noise_schedule]').value,'exponential');
    change('[name=steps]','51');
    find('.bam-nai-store').click();
    assert.equal(host.templateRequests.length,1);
    assert.ok(find('.bam-nai-advanced').open);
    change('[name=steps]','32');
    assert.equal(find('.bam-nai-cost').hidden,false);
    change('[name=scale]','5.7');
    change('[name=cfg_rescale]','0.39');
    find('.bam-nai-negative').value='';
    find('.bam-nai-store').click();
    await tick();
    assert.equal(host.templateRequests[1].body.artists,'artist:example');
    assert.equal(host.templateRequests[1].body.style,host.templateRequests[0].body.style);
    assert.deepEqual(host.templateRequests[1].body.sampling,{sampler:'k_dpmpp_2m',noise_schedule:'exponential',steps:32,scale:5.7,cfg_rescale:0.39});
    assert.equal(host.templateRequests[1].body.negative,'');
    find('.bam-nai-edit').click();
    assert.equal(find('.bam-nai-name').value,'新名字');
    assert.equal(find('.bam-nai-source a').href,link);
    assert.equal(requests.length,4);
    assert.equal(find('.bam-nai-negative').value,'');
    assert.equal(find('.bam-nai-advanced').open,false);
    assert.equal(find('[name=steps]').value,'32');
    find('.bam-nai-reset-negative').click();
    find('.bam-nai-reset-sampling').click();
    assert.match(find('.bam-nai-negative').value,/lowres/);
    assert.equal(find('[name=steps]').value,'28');
    assert.equal(find('.bam-nai-cost').hidden,true);
    find('.bam-nai-cancel').click();
    assert.equal(host.settings.api.format,'openai');
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('NAI imports compare effective settings, keep the draft on cancel and only save a duplicate on confirmation',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    host.settings.api.format='novelai';
    const win=f.dom.window,find=s=>win.document.querySelector('.bam-gallery-overlay '+s);
    win.createImageBitmap=async()=>({width:512,height:512,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/webp;base64,ZmFrZQ==';
    await f.app.openManager({tab:'gallery'});await tick();
    win.document.querySelector('.bam-nai-open').click();
    const input=find('input[type=file]');
    const meta=JSON.stringify({Comment:JSON.stringify({prompt:'artist:one, forest',seed:42,steps:28})});
    const file=new Blob([new Uint8Array([255,216,255]),'NovelAI Diffusion V5 0ADF9AB7',meta]);
    Object.defineProperty(file,'name',{value:'另一张图.jpg'});
    Object.defineProperty(input,'files',{value:[file]});
    input.dispatchEvent(new win.Event('change',{bubbles:true}));await tick();
    const warning=()=>find('.bam-nai-duplicate').textContent;
    const similar=()=>find('.bam-nai-similar').textContent;
    const change=(selector,value,event='input')=>{
      find(selector).value=value;
      find(selector).dispatchEvent(new win.Event(event,{bubbles:true}));
    };
    assert.match(warning(),/酒吧暖光/);
    assert.equal(similar(),'');
    assert.match(find('.bam-nai-note').textContent,/默认值/);
    assert.equal(host.templateRequests.length,0);
    change('.bam-nai-name','另一个名字');
    change('.bam-nai-tags','  artist:one  ');
    assert.match(warning(),/酒吧暖光/);
    for (const [selector,value] of [
      ['.bam-nai-version','nai-diffusion-5-curated'],['.bam-nai-tags','1.2::artist:one::'],
      ['.bam-nai-style','watercolor'],['.bam-nai-negative',''],['[name=sampler]','k_euler'],
      ['[name=steps]','29'],['[name=scale]','5.1'],['[name=cfg_rescale]','0.3'],
    ]) {
      const old=find(selector).value;
      change(selector,value,'change');
      assert.equal(warning(),'',selector);
      if (selector==='.bam-nai-tags') assert.equal(similar(),'');
      else assert.match(similar(),/画师串相同.*酒吧暖光/);
      change(selector,old,'change');
      assert.equal(similar(),'');
      assert.match(warning(),/酒吧暖光/);
    }
    change('.bam-nai-negative','');
    find('.bam-nai-reset-negative').click();
    assert.match(warning(),/酒吧暖光/);
    change('[name=steps]','');
    assert.equal(warning(),'');
    assert.equal(similar(),'');
    assert.equal(find('.bam-nai-advanced').open,false);
    find('.bam-nai-reset-sampling').click();
    assert.match(warning(),/酒吧暖光/);
    // Simulate another device saving a V4.5 template after the local list was read.
    change('.bam-nai-version','nai-diffusion-4-5-full','change');
    change('[name=noise_schedule]','exponential','change');
    change('.bam-nai-style','watercolor, 1.2::year 2025::');
    change('.bam-nai-negative','watermark,   text');
    assert.equal(warning(),'');
    await f.app.controller.imageService.post('nai-save',{model:'nai-diffusion-4-5-full',name:'异地模板',
      artists:'artist:one',style:'watercolor,1.2::year 2025 ::',negative:'watermark,text',
      sampling:{noise_schedule:'exponential'},preview:'YWJjZA=='});
    const confirmations=[];
    win.confirm=message=>{confirmations.push(message);return confirmations.length>1;};
    find('.bam-nai-store').click();await tick();
    assert.match(confirmations[0],/异地模板.*另存/);
    assert.match(similar(),/酒吧暖光.*V5 Full → V4.5 Full.*噪声调度 karras → exponential/);
    assert.doesNotMatch(similar(),/异地模板/);
    assert.equal(host.templateRequests.length,1);
    assert.equal(find('.bam-nai-editor').hidden,false);
    assert.equal(find('.bam-nai-name').value,'另一个名字');
    assert.match(warning(),/异地模板/);
    change('[name=noise_schedule]','karras','change');
    assert.equal(warning(),'');
    change('[name=noise_schedule]','exponential','change');
    change('.bam-nai-style','1.2::year 2025::, watercolor');
    assert.equal(warning(),'');
    const order=find('.bam-nai-similar details:last-child');
    order.open=true;await tick();
    assert.match(order.textContent,/异地模板.*顺序不同/);
    change('.bam-nai-style','watercolor, 1.2::year 2025::');
    assert.match(warning(),/异地模板/);
    find('.bam-nai-store').click();await tick();
    assert.equal(host.templateRequests.length,2);
    assert.equal(host.templateRequests[1].body.id,undefined);
    assert.equal(host.templateRequests[1].body.name,'另一个名字');
    assert.equal(host.templateRequests[1].body.preview,'ZmFrZQ==');
    assert.equal(find('.bam-nai-editor').hidden,true);
    assert.equal(warning(),'');
    assert.equal(similar(),'');
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('same artist mixes show specific changes without confirming or overwriting another template',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    host.settings.api.format='novelai';
    const win=f.dom.window,find=s=>win.document.querySelector('.bam-gallery-overlay '+s);
    const questions=[];
    win.confirm=text=>{questions.push(text);return false;};
    const existing={model:'nai-diffusion-5-full',name:'松城',artists:'artist:one, 1.2::artist:two::',
      style:'lineart, 1.5::anime, painting::, {blue, green}, lineart',negative:'blurry, text',preview:'YWJjZA=='};
    await f.app.controller.imageService.post('nai-save',existing);
    await f.app.controller.imageService.post('nai-save',{...existing,name:'松城变体',sampling:{steps:22},
      style:'lineart, anime, painting, {blue, green}',negative:'text, <img src=x>'});
    await f.app.openManager({tab:'gallery'});await tick();
    win.document.querySelector('.bam-nai-open').click();
    find('.bam-nai-grid button:last-child').click();
    find('.bam-nai-edit').click();
    const similar=find('.bam-nai-similar');
    assert.equal(find('.bam-nai-duplicate').textContent,'');
    assert.match(similar.textContent,/「松城」.*步数 28 → 22.*画风标签.*负面提示词/);
    assert.doesNotMatch(similar.textContent,/松城变体|酒吧暖光|模型|CFG/);
    const details=similar.querySelector('details');
    details.open=true;await tick();
    assert.match(details.textContent,/减少 · 1.5::anime,painting::, lineart/);
    assert.match(details.textContent,/新增 · anime, painting/);
    assert.doesNotMatch(details.textContent,/blue|green/);
    assert.match(details.textContent,/减少 · blurry.*新增 · <img src=x>/);
    assert.equal(similar.querySelector('img'),null);
    const steps=find('[name=steps]');
    steps.value='25';
    steps.dispatchEvent(new win.Event('input',{bubbles:true}));await tick();
    assert.ok(similar.querySelector('details').open);
    assert.match(similar.textContent,/28 → 25/);
    find('.bam-nai-store').click();await tick();
    assert.deepEqual(questions,[]);
    assert.equal(host.templateRequests.length,3);
    assert.equal(host.templateRequests[2].body.id,'8');
    assert.equal(host.templateRequests[2].body.sampling.steps,25);
    assert.equal(find('.bam-nai-editor').hidden,true);
    assert.equal(similar.textContent,'');
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('NAI library filters, pauses and restores independently of selection, with a guarded permanent delete',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    host.settings.api.format='novelai';
    const routes={sfw:{format:'novelai',randomVersion:'v5'},nsfw:{format:'novelai',styleId:'3'}};
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:host.settings.api.formats[2].models,styleId:'1',routes});
    await f.app.openManager({tab:'gallery'});await tick();
    const win=f.dom.window,doc=win.document,find=s=>doc.querySelector('.bam-gallery-overlay '+s);
    const open=doc.querySelector('.bam-nai-open');
    const choices=doc.querySelector('.bam-route-choices');
    const choose=id=>find('.bam-nai-grid button[value="'+id+'"]').click();
    const filter=(selector,value,event='change')=>{
      const el=find(selector);
      el.value=value;
      el.dispatchEvent(new win.Event(event,{bubbles:true}));
    };
    assert.equal(find('.bam-nai-grid'),null);
    open.click();
    assert.match(open.textContent,/酒吧暖光.*6 个已启用/);
    const toggle=find('.bam-nai-toggle');
    const questions=[];
    win.confirm=text=>{questions.push(text);return questions.length>1;};
    for (const id of [1,3]) {
      choose(id);
      toggle.click();
      assert.match(find('.bam-nai-note').textContent,/正在使用.*保存设置/);
    }
    assert.equal(host.templateRequests.length,0);
    filter('.bam-nai-filter','v4.5');
    assert.equal(find('.bam-nai-grid').children.length,1);
    assert.match(find('.bam-nai-actions').textContent,/暖光人物/);
    filter('.bam-nai-filter','v5');
    assert.equal(find('.bam-nai-grid').children.length,5);
    find('.bam-nai-tabs [value=unused]').click();
    filter('input[type=search]','ARTIST:TWO','input');
    assert.equal(find('.bam-nai-grid').children.length,1);
    find('.bam-nai-view').click();
    assert.equal(doc.querySelector('#bam-image-preview img').alt,'东京街拍');
    doc.querySelector('#bam-image-preview').click();
    find('.bam-nai-edit').click();
    assert.ok(find('.bam-nai-delete').hidden);
    find('.bam-back').click();
    assert.equal(find('input[type=search]').value,'ARTIST:TWO');
    toggle.click();toggle.click();await tick();
    assert.deepEqual(host.templateRequests.map(r=>r.body),[{id:'2',revision:'a',disabled:true}]);
    assert.match(open.textContent,/酒吧暖光.*5 个已启用.*1 个已停用/);
    assert.doesNotMatch(choices.textContent,/东京街拍/);
    assert.match(choices.textContent,/4 个模板/);
    assert.equal(find('.bam-nai-grid').children.length,0);
    const undo=find('.bam-nai-undo');
    assert.ok(!undo.hidden && toggle.hidden);
    undo.click();await tick();
    assert.ok(undo.hidden && !toggle.hidden);
    assert.match(find('.bam-nai-grid [aria-pressed=true]').textContent,/东京街拍/);
    assert.equal(find('.bam-nai-filter').value,'v5');
    toggle.click();await tick();
    find('.bam-nai-tabs [value=disabled]').click();
    assert.match(find('.bam-nai-grid').textContent,/东京街拍/);
    assert.ok(find('.bam-nai-use').hidden);
    assert.equal(toggle.textContent,'恢复');
    toggle.click();await tick();
    assert.match(choices.textContent,/东京街拍/);
    assert.match(choices.textContent,/5 个模板/);
    find('.bam-nai-tabs [value=active]').click();
    toggle.click();await tick();
    find('.bam-nai-tabs [value=disabled]').click();
    find('.bam-nai-edit').click();
    const remove=find('.bam-nai-delete');
    assert.equal(remove.hidden,false);
    remove.click();
    assert.match(questions[0],/永久删除.*东京街拍.*已生成的图片会保留/);
    assert.equal(host.templateRequests.length,5);
    remove.click();await tick();
    assert.deepEqual(host.templateRequests.at(-1).body,{id:'2',revision:'a11111'});
    assert.equal(find('.bam-nai-editor').hidden,true);
    assert.equal(find('.bam-nai-grid').children.length,0);
    find('.bam-back').click();
    assert.equal(doc.querySelector('.bam-gallery-overlay'),null);
    assert.equal(host.settings.styleId,'1');
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('NAI style selection and import control the model and scope tag instructions to enabled NAI requests',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  const prompt=()=>f.prompts.get(PROMPT_IDS.image).text;
  try {
    const doc=f.dom.window.document;
    await f.app.openManager({tab:'gallery'});
    const box=doc.querySelector('.bam-image-settings');
    const find=s=>doc.querySelector('.bam-gallery-overlay '+s) || box.querySelector(s);
    const setFormat=async value=>{
      find('#bam-image-format').value=value;
      find('#bam-image-format').dispatchEvent(new f.dom.window.Event('change',{bubbles:true}));
      await tick();
    };
    assert.doesNotMatch(prompt(),/@nai:/);
    await setFormat('novelai');
    const editor=()=>doc.querySelector('[data-module=image] .bam-template:not([hidden]) textarea').value;
    assert.equal(editor(),prompt());
    assert.doesNotMatch(prompt(),/@nai:/);
    assert.equal(find('#bam-image-base').value,'https://image.novelai.net');
    assert.equal(find('#bam-image-models').parentElement.hidden,true);
    assert.equal(find('#bam-image-model').parentElement.hidden,true);
    assert.equal(find('.bam-nai').hidden,false);
    assert.equal(find('#bam-image-model').value,'nai-diffusion-5-full');
    find('.bam-nai-open').click();
    find('.bam-nai-grid button:nth-child(3)').click();
    assert.equal(find('#bam-image-model').value,'nai-diffusion-5-full');
    find('.bam-nai-use').click();
    assert.equal(find('#bam-image-model').value,'nai-diffusion-5-curated');
    find('.bam-nai-open').click();
    const uploader=find('input[type=file]');
    const win=f.dom.window;
    win.createImageBitmap=async()=>({width:1024,height:1024,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/webp;base64,ZmFrZQ==';
    async function selectFile(file) {
      Object.defineProperty(file,'name',{value:'绘境测试.jpg'});
      Object.defineProperty(uploader,'files',{value:[file],configurable:true});
      uploader.dispatchEvent(new win.Event('change',{bubbles:true}));
      await tick();
    }
    await selectFile(new Blob(['bad file']));
    assert.match(find('.bam-nai-note').textContent,/请选择 PNG/);
    assert.ok(!find('.bam-nai-import').hidden);
    const jpeg=new Uint8Array([255,216,255]);
    await selectFile(new Blob([jpeg]));
    assert.equal(find('.bam-nai-editor').hidden,false);
    assert.match(find('.bam-nai-note').textContent,/未找到 NAI/);
    assert.equal(find('.bam-nai-version').value,'');
    assert.equal(find('.bam-nai-tags').value,'');
    assert.equal(find('.bam-nai-style').value,'');
    find('.bam-nai-cancel').click();
    await selectFile(new Blob([jpeg,'NovelAI Diffusion V5 0ADF9AB7']));
    assert.match(find('.bam-nai-note').textContent,/V5 Full.*没有找到画师串/);
    find('.bam-nai-cancel').click();
    const meta=JSON.stringify({Comment:JSON.stringify({prompt:'1.2::artist:example, anime coloring, private content::, film grain',
      uc:'lowres, blurry',sampler:'k_dpmpp_2m_sde',noise_schedule:'polyexponential',steps:24,scale:6,cfg_rescale:0.3})});
    await selectFile(new Blob([jpeg,'NovelAI Diffusion V4.5 4BDE2A90',meta]));
    assert.equal(host.templateRequests.length,0);
    assert.equal(find('.bam-nai-name').value,'绘境测试');
    assert.equal(find('.bam-nai-source span').textContent,'绘境测试.jpg');
    assert.ok(find('.bam-nai-source a').hidden && find('.bam-nai-recheck').hidden);
    assert.equal(find('.bam-nai-tags').value,'1.2::artist:example::');
    assert.equal(find('.bam-nai-style').value,'1.2::anime coloring::, film grain');
    assert.equal(find('.bam-nai-negative').value,'lowres, blurry');
    assert.equal(find('[name=noise_schedule]').value,'polyexponential');
    assert.match(find('.bam-nai-note').textContent,/已提取画师串和画风标签/);
    assert.equal(find('.bam-nai-version').value,'nai-diffusion-4-5-full');
    assert.equal(box.querySelector('.bam-primary').disabled,true);
    find('.bam-nai-store').click();await tick();
    assert.equal(find('#bam-image-model').value,'nai-diffusion-5-curated');
    find('.bam-nai-use').click();
    assert.equal(find('#bam-image-model').value,'nai-diffusion-4-5-full');
    assert.equal(host.settings.api.format,'openai');
    assert.equal(host.requests.length,0);
    find('[value=manual]').click();
    find('#bam-image-key').value='private-api-key';
    find('.bam-primary').click();await tick();
    assert.equal(host.templateRequests.length,1);
    assert.equal(host.templateRequests[0].body.preview,'ZmFrZQ==');
    assert.equal(host.templateRequests[0].body.artists,'1.2::artist:example::');
    assert.deepEqual(host.templateRequests[0].body.importSource,{kind:'file',name:'绘境测试.jpg'});
    assert.equal(host.templateRequests[0].body.style,'1.2::anime coloring::, film grain');
    assert.equal(host.templateRequests[0].body.negative,'lowres, blurry');
    assert.equal(host.templateRequests[0].body.sampling.sampler,'k_dpmpp_2m_sde');
    assert.doesNotMatch(JSON.stringify(host.templateRequests),/private content|previewUrl|nai-inspect/);
    assert.equal(host.settings.styleId,'7');
    assert.equal(host.settings.model,'nai-diffusion-4-5-full');
    assert.equal(find('#bam-image-key').value,'');
    assert.match(prompt(),/@nai:/);
    assert.equal(editor(),prompt());
    assert.doesNotMatch(prompt(),/artist:example|private-api-key/);
    await setFormat('openai');
    find('.bam-primary').click();await tick();
    assert.doesNotMatch(prompt(),/@nai:/);
    assert.equal(editor(),prompt());
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('gallery multi-select survives pagination, confirms only visible versions and skips changed pictures',async()=>{
  const f=await fixture();
  const host=imageHost(f.context);
  try {
    const key=i=>String(i).padStart(64,'0');
    for(let i=1;i<=51;i++) host.pictures.set(key(i),{id:key(i),version:String(i),time:i,
      type:i%2?'story':'avatar',participants:['甲'],card:'card:card.png',description:'图'+i});
    const panel=await f.app.openManager({tab:'gallery'});
    const root=f.dom.window.document.querySelector('#bam-tab-gallery .bam-gallery-browser');
    const find=s=>root.querySelector(s);
    const tile=i=>root.querySelectorAll('.bam-gallery-tile')[i];
    const total=()=>find('.bam-gallery-batch strong').textContent;
    find('.bam-gallery-select').click();
    assert.equal(find('.bam-batch-delete').disabled,true);
    tile(0).click();
    assert.equal(total(),'已选 1 张');
    assert.equal(f.dom.window.document.querySelector('.bam-gallery-overlay'),null);
    await panel.gallery.refresh();
    assert.equal(total(),'已选 1 张');
    find('.bam-gallery-more').click();await tick();
    tile(24).click();
    assert.equal(total(),'已选 2 张');
    find('.bam-batch-all').click();
    assert.equal(total(),'已选 48 张');
    find('.bam-batch-all').click();
    assert.equal(total(),'已选 0 张');
    tile(0).click(); tile(24).click();
    let warning;
    f.dom.window.confirm=msg=>{warning=msg;return false;};
    find('.bam-batch-delete').click();
    assert.match(warning,/选中的 2 张/);
    assert.equal(host.batchRequests.length,0);
    assert.equal(host.pictures.size,51);
    host.pictures.get(key(27)).version='9999';
    f.dom.window.confirm=()=>true;
    find('.bam-batch-delete').click();
    find('.bam-batch-delete').click();await tick();
    assert.deepEqual(host.batchRequests,[{items:[{id:key(51),version:'51'},{id:key(27),version:'27'}]}]);
    assert.ok(!host.pictures.has(key(51)) && host.pictures.has(key(27)));
    assert.match(find('.bam-gallery-message').textContent,/已删除 1 张.*跳过 1 张/);
    assert.equal(find('.bam-gallery-count').textContent,'50 张');
    find('.bam-gallery-select').click();
    tile(0).click();
    find('[value=story]').click();await tick();
    assert.equal(find('.bam-gallery-batch').hidden,true);
    find('.bam-gallery-select').click();
    assert.equal(total(),'已选 0 张');
    find('.bam-batch-cancel').click();
    panel.gallery.pick('选择图片',{selected:()=>{}});
    assert.equal(f.dom.window.document.querySelector('.bam-gallery-overlay .bam-gallery-select'),null);
  } finally {host.restore(); await f.close();}
});

test('foreground updates NAI selection and keeps the loaded gallery, settings drafts and library edits',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,doc=win.document,q=s=>doc.querySelector(s);
    host.settings.api.format='novelai';
    host.settings.api.followNaiStyle=true;
    host.settings.api.cardRoutes={};
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:host.settings.api.formats[2].models,styleId:'1',
      routes:{sfw:{format:'novelai',randomVersion:'v5'},nsfw:{format:'novelai',followStyle:true,styleId:'1'}}});
    const add=i=>{
      const id=String(i).padStart(64,'0');
      host.pictures.set(id,{id,version:String(i),time:i,styleId:'2',participants:[],model:host.settings.model});
    };
    for(let i=1;i<=38;i++)add(i);
    await f.app.openManager({tab:'gallery'});await tick();
    q('.bam-gallery-more').click();await tick();
    const tile=q('.bam-gallery-tile');
    const resume=async()=>{doc.dispatchEvent(new win.Event('visibilitychange'));await tick();};
    add(39);
    host.settings.styleId='2';
    host.settings.routes.nsfw.styleId='2';
    host.settings.api.revision='updated';
    await resume();
    assert.equal(q('.bam-gallery-tile'),tile);
    assert.equal(doc.querySelectorAll('.bam-gallery-tile').length,38);
    assert.ok(!q('.bam-gallery-changes').hidden);
    assert.equal(q('.bam-nai-open strong').textContent,'东京街拍');
    assert.match(q('.bam-route-choices [role=status]').textContent,/东京街拍/);
    q('.bam-gallery-changes').click();await tick();
    assert.equal(q('.bam-gallery-count').textContent,'39 张');
    q('.bam-nai-open').click();
    q('.bam-nai-results').click();await tick();
    assert.equal(host.galleryRequests.at(-1).styleId,'2');
    assert.equal(doc.querySelectorAll('.bam-gallery-overlay').length,2);
    doc.querySelectorAll('.bam-gallery-overlay .bam-back')[1].click();await tick();
    const pool=q('.bam-nai-extras input');
    pool.click();await tick();
    assert.equal(pool.checked,false);
    assert.match(q('.bam-route-choices [role=status]').textContent,/4 个模板/);
    assert.match(q('.bam-route-choices').textContent,/东京街拍/);
    q('.bam-nai-edit').click();
    q('.bam-nai-name').value='草稿';
    win.confirm=()=>false;
    q('.bam-gallery-overlay .bam-back').click();
    await resume();
    assert.equal(q('.bam-nai-name').value,'草稿');
    assert.equal(q('.bam-nai-editor').hidden,false);
    win.confirm=()=>true;
    q('.bam-gallery-overlay .bam-back').click();
    q('.bam-gallery-overlay .bam-back').click();
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('both redraw entry points merge new appearances, keeping explicit overrides and legacy tags',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,q=s=>win.document.querySelector(s);
    host.settings.api.format='novelai';
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:host.settings.api.formats[2].models,styleId:'1'});
    const service=f.app.controller.imageService;
    await service.refresh();
    const set=tags=>f.app.setSettings({portraitRules:{_global_:{appearances:[{name:'林雪',tags,locked:true}]}}});
    await set('black hair, green eyes');
    const data={text:'读书',participants:['林雪'],naiTags:['1girl, library','girl, reading']};
    const picture=service.picture(['card:card.png','chat',123],data,'我');
    const original=await picture.generate(undefined,false);
    const item=host.pictures.get(original.id);
    assert.equal(item.naiTags[1],'girl, reading, black hair, green eyes');
    await set('brown hair, blue eyes');
    await service.redraw(item,new AbortController().signal);
    assert.equal(host.requests.at(-1).body.naiTags[1],'girl, reading, brown hair, blue eyes');
    await set('white hair, brown eyes');
    await picture.generate(host.pictures.get(original.id).version,false);
    assert.equal(host.requests.at(-1).body.naiTags[1],'girl, reading, white hair, brown eyes');
    await set('pink hair');
    await f.app.openManager({tab:'gallery'});await tick();
    q('.bam-gallery-tile').click();q('[data-action=edit]').click();await tick();
    const appearance=q('.bd-redraw-appearance select');
    const actor=q('.bd-redraw-tags label:nth-child(2) textarea');
    assert.match(actor.value,/pink hair/);
    appearance.value='saved';appearance.dispatchEvent(new win.Event('change'));
    assert.match(actor.value,/white hair/);
    actor.value='girl, reading, red hair';
    q('.bd-redraw-submit').click();await tick();
    await picture.generate(host.pictures.get(original.id).version,false);
    assert.equal(host.requests.at(-1).body.naiTags[1],'girl, reading, red hair');
    await service.redraw({...item,sourceTags:undefined},new AbortController().signal);
    assert.equal(host.requests.at(-1).body.naiTags[1],item.naiTags[1]);
  } finally {host.restore();await f.close();}
});

test('card-specific choices leave global settings and prompts for other cards alone',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,q=s=>win.document.querySelector(s);
    host.settings.api.cardRoutes={};
    host.settings.api.formats[2].hasKey=true;
    host.settings.mode='manual';
    host.settings.routes=null;
    await f.app.openManager({tab:'gallery'});await tick();
    const choose=(selector,value)=>{
      const field=q(selector);
      field.value=value;
      field.dispatchEvent(new win.Event('change',{bubbles:true}));
    };
    choose('.bam-route-mode','single');await tick();
    choose('[name=card-default]',JSON.stringify({format:'novelai',styleId:'1'}));
    q('.bam-image-settings .bam-primary').click();await tick();
    assert.equal(host.settings.api.cardRoutes['card:card.png'].default.styleId,'1');
    assert.equal(host.settings.api.format,'openai');
    assert.match(f.prompts.get(PROMPT_IDS.image).text,/@nai:/);
    const service=f.app.controller.imageService;
    assert.equal(service.storyConfig('card:different.png').api.format,'openai');
    assert.equal(service.storyConfig().api.format,'novelai');
    choose('.bam-route-mode','inherit');
    q('.bam-image-settings .bam-primary').click();await tick();
    assert.equal(service.storyConfig().api.format,'openai');
    assert.doesNotMatch(f.prompts.get(PROMPT_IDS.image).text,/@nai:/);
  } finally {host.restore();await f.close();}
});

test('gallery uses thumbnails, presents original avatar model and cancels only queued jobs',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,doc=win.document,q=s=>doc.querySelector(s);
    Object.assign(host.settings.api,{format:'novelai',avatarModel:true,imageTasks:true,thumbnails:true});
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:host.settings.api.formats[2].models,
      styleId:'1',styleName:'酒吧暖光'});
    const id='b'.repeat(64);
    host.pictures.set(id,{id,version:'1',time:1,participants:['甲'],type:'avatar',description:'绿色衬衫',format:'openai',
      model:'gpt-image-2.6-sunburst',width:1024,height:1024,references:[{name:'甲',source:'avatar'}]});
    for (const state of ['running','queued']) host.tasks.push({id:state,state,type:'story',time:1,model:'nai-diffusion-5-full',ahead:state==='queued'?1:0});
    await f.app.openManager({tab:'gallery'});await tick();
    const confirmations=[];
    win.confirm=message=>{confirmations.push(message);return true;};
    assert.match(q('.bam-gallery-tile img').src,/thumbnail\//);
    q('.bam-task-open').click();await tick();
    assert.equal(doc.querySelectorAll('.bam-task button').length,1);
    q('.bam-task button').click();await tick();
    assert.equal(host.tasks[1].state,'cancelled');
    q('.bam-back').click();await tick();
    q('.bam-gallery-tile').click();await tick();
    assert.match(q('.bam-gallery-stage img').src,/file\//);
    assert.match(q('.bam-gen-details').textContent,/甲 · 角色头像/);
    const select=q('.bam-redraw-model select');
    assert.equal(select.value,'original');
    assert.equal(select.options.length,2);
    assert.match(select.options[1].textContent,/酒吧暖光/);
    win.confirm=message=>{confirmations.push(message);return false;};
    q('[data-action=redraw]').click();await tick();
    assert.match(confirmations.at(-1),/原模型.*GPT Image.*参考/);
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('historical reference preview resolves identical bytes and rejects a replaced portrait',async()=>{
  const f=await fixture();
  try {
    const blob=new Blob(['original'],{type:'image/png'});
    const ref={name:'林雪',source:'avatar',digest:await contentId(blob)};
    const scope=getCurrentCharId(),service=f.app.controller.imageService;
    await f.db.add(scope,ref.name,blob);
    const signal=new AbortController().signal;
    assert.equal(await (await service.readReference(ref,signal)).text(),'original');
    await f.db.update(scope,ref.name,new Blob(['replacement'],{type:'image/png'}));
    await assert.rejects(service.readReference(ref,signal),/原始参考图/);
  } finally {await f.close();}
});

test('NAI imports ask the configured chat only about ambiguous terms, merge locally and support undo',async()=>{
  const f=await fixture({settings:{aiProfileId:'chosen'}}),host=imageHost(f.context);
  try {
    host.settings.api.format='novelai';
    const win=f.dom.window,ctx=f.context,doc=win.document;
    win.createImageBitmap=async()=>({width:512,height:512,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/webp;base64,ZmFrZQ==';
    ctx.extensionSettings.connectionManager={selectedProfile:'main',profiles:[
      {id:'main',name:'主聊天',mode:'cc'},{id:'chosen',name:'标签助手',mode:'cc'}]};
    const calls=[];
    let reply=()=>({content:JSON.stringify({keep:[1],summary:'保留细腻的笔触，去掉固定的夜间光照。'})});
    ctx.ConnectionManagerRequestService={sendRequest:async(id,messages,_,options)=>{
      calls.push({id,messages,options});
      return reply();
    }};
    await f.app.openManager({tab:'gallery'});await tick();
    doc.querySelector('.bam-nai-open').click();
    const q=s=>doc.querySelector('.bam-gallery-overlay '+s);
    const upload=async prompt=>{
      const content={prompt,uc:'private negative',steps:25,seed:12345};
      const meta=JSON.stringify({Comment:JSON.stringify(content)});
      const file=new Blob([new Uint8Array([255,216,255]),'NovelAI Diffusion V5 0ADF9AB7',meta]);
      Object.defineProperty(file,'name',{value:'private.jpg'});
      const uploader=q('input[type=file]');
      Object.defineProperty(uploader,'files',{value:[file],configurable:true});
      uploader.dispatchEvent(new win.Event('change',{bubbles:true}));await tick();
    };
    const style=q('.bam-nai-style'),review=q('.bam-nai-review'),cancel=q('.bam-nai-cancel');
    assert.match(q('.bam-nai-auto').textContent,/标签助手/);
    await upload('artist:abc, smooth shading, 1girl, long hair, soft_shadows');
    assert.equal(calls.length,0);
    assert.ok(review.hidden);
    cancel.click();
    const prompt='1.3::artist:abc, anime coloring, cloud shading, private subject::, night lighting';
    await upload(prompt);
    assert.equal(calls.length,1);
    const [{id,messages,options}]=calls;
    assert.equal(id,'chosen');
    assert.equal(options.includePreset,false);
    assert.equal(options.includeInstruct,false);
    assert.deepEqual(JSON.parse(messages[1].content),[{id:1,tag:'1.3::cloud shading::'},{id:2,tag:'night lighting'}]);
    assert.doesNotMatch(JSON.stringify(messages),/private|12345|image_url|artist:abc|anime coloring/);
    assert.equal(style.value,'1.3::anime coloring, cloud shading::');
    assert.equal(q('.bam-nai-tags').value,'1.3::artist:abc::');
    assert.equal(q('.bam-nai-negative').value,'private negative');
    assert.equal(q('[name=steps]').value,'25');
    assert.match(review.textContent,/保留细腻的笔触/);
    assert.equal(host.templateRequests.length,0);
    q('.bam-nai-undo-review').click();
    assert.equal(style.value,'1.3::anime coloring::');
    reply=()=>({content:'{"keep":[8],"summary":"bad","tags":"not allowed"}'});
    q('.bam-nai-decide').click();await tick();
    assert.match(review.textContent,/保留原结果/);
    assert.equal(style.value,'1.3::anime coloring::');
    assert.equal(q('.bam-nai-store').disabled,false);
    assert.equal(calls.length,2);
    cancel.click();
    q('.bam-nai-auto input').click();await tick();
    assert.equal(ctx.extensionSettings.dialogue_renderer.naiAutoReview,false);
    await upload(prompt);
    assert.equal(calls.length,2);
    let resolve;
    reply=()=>new Promise(done=>{resolve=done;});
    q('.bam-nai-decide').click();
    assert.equal(q('.bam-nai-store').disabled,true);
    style.value='manual';
    style.dispatchEvent(new win.Event('input',{bubbles:true}));
    resolve({content:'{"keep":[2],"summary":"late"}'});await tick();
    assert.equal(style.value,'manual');
    assert.ok(calls.at(-1).options.signal.aborted);
    cancel.click();
    await upload(prompt);
    reply=()=>({content:{keep:[2],summary:'保留第二个词'}});
    q('.bam-nai-decide').click();await tick();
    q('.bam-nai-store').click();await tick();
    assert.equal(host.templateRequests.length,1);
    const body=host.templateRequests[0].body;
    assert.equal(body.style,'1.3::anime coloring::, night lighting');
    assert.doesNotMatch(JSON.stringify(body),/private subject|styleSource|suggestions|保留第二个词/);
    assert.deepEqual(body.styleOptions,{source:'1.3::anime coloring, cloud shading::, night lighting',
      words:['1.3::cloud shading::','night lighting']});
    q('.bam-nai-edit').click();
    assert.ok(!review.hidden);
    assert.match(q('.bam-nai-suggestions summary').textContent,/1 \/ 2/);
    q('.bam-nai-suggestions button[aria-pressed=false]').click();
    assert.equal(style.value,'1.3::anime coloring, cloud shading::, night lighting');
    q('.bam-nai-suggestions button:last-child').click();
    assert.equal(style.value,'1.3::anime coloring, cloud shading::');
    q('.bam-nai-store').click();await tick();
    assert.equal(host.templateRequests[1].body.styleOptions,undefined);
    await f.app.openManager({tab:'gallery'});await tick();
    doc.querySelector('.bam-nai-open').click();
    q('.bam-nai-grid button:last-child').click();
    q('.bam-nai-edit').click();
    assert.match(q('.bam-nai-suggestions button[aria-pressed=false]').textContent,/night lighting/);
    assert.equal(q('.bam-nai-style').value,'1.3::anime coloring, cloud shading::');
    q('.bam-nai-suggestions button:first-child').click();
    assert.equal(q('.bam-nai-style').value,'1.3::anime coloring::');
    assert.equal(calls.length,4);
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('checking an Explore source only offers missing tags, leaving edits, unchecked choices and saved settings intact',async()=>{
  const f=await fixture(),host=imageHost(f.context);
  try {
    const win=f.dom.window,doc=win.document,id='ab123456-1234-4321-8000-0123456789ab';
    const find=s=>doc.querySelector('.bam-gallery-overlay '+s);
    const saved={name:'原名',model:'nai-diffusion-5-full',artists:'artist:mine',style:'1.2::anime coloring::',
      negative:'my own UC',importSource:{kind:'explore',id},styleOptions:{source:'1.2::anime coloring, fuzzy shading::',words:['1.2::fuzzy shading::']}};
    await f.app.controller.imageService.post('nai-save',saved);
    host.settings.api.format='novelai';
    const oldFetch=globalThis.fetch,requests=[];
    let missing=false;
    globalThis.fetch=async (url,options)=>{
      if (!url.startsWith('https://explore.novelai.net/')) return oldFetch(url,options);
      requests.push(url);
      if (missing) return new Response(null,{status:404});
      const meta={Source:'NovelAI Diffusion V5 0ADF9AB7',Comment:{
        prompt:'artist:new, 1.2::anime coloring, fuzzy shading, smooth shading::, 1girl, new lighting',
        uc:'different negative',steps:12}};
      return Response.json({id,title:'new',image:{nai_metadata:meta}});
    };
    await f.app.openManager({tab:'gallery'});await tick();
    doc.querySelector('.bam-nai-open').click();
    find('.bam-nai-grid button:last-child').click();find('.bam-nai-edit').click();
    assert.equal(requests.length,0);
    find('.bam-nai-recheck').click();await tick();
    assert.deepEqual(requests,['https://explore.novelai.net/post/'+id]);
    assert.match(find('.bam-nai-note').textContent,/发现 2 个/);
    assert.equal(find('.bam-nai-style').value,saved.style);
    assert.equal(find('.bam-nai-tags').value,saved.artists);
    assert.equal(find('.bam-nai-negative').value,saved.negative);
    assert.equal(find('.bam-nai-suggestions summary').textContent,'备选标签 · 已选 0 / 3');
    find('.bam-nai-recheck').click();await tick();
    assert.match(find('.bam-nai-note').textContent,/没有新的/);
    missing=true;
    find('.bam-nai-recheck').click();await tick();
    assert.match(find('.bam-nai-note').textContent,/找不到公开作品/);
    assert.equal(host.templateRequests.length,1);
    find('.bam-nai-suggestions button:nth-child(2)').click();
    assert.equal(find('.bam-nai-style').value,'1.2::anime coloring, smooth shading::');
    find('.bam-nai-store').click();await tick();
    assert.equal(host.templateRequests[1].body.styleOptions.words.length,3);
    find('.bam-nai-edit').click();
    assert.equal(find('.bam-nai-suggestions summary').textContent,'备选标签 · 已选 1 / 3');
    assert.equal(host.requests.length,0);
  } finally {host.restore();await f.close();}
});

test('portrait style pin survives another role, never changes story config and blocks a missing template',async()=>{
  const f=await fixture(),host=imageHost(f.context,()=>new Response(new Blob(['portrait'],{type:'image/webp'})));
  try {
    Object.assign(host.settings.api,{avatarModel:true});
    Object.assign(host.settings.api.formats[2],{hasKey:true,styleId:'1'});
    host.settings.mode='manual';
    const baseline=structuredClone(host.settings);
    await f.app.controller.imageService.refresh();
    const panel=await f.app.openManager({speaker:'林雪'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const win=f.dom.window,get=s=>win.document.querySelector('.bam-design '+s);
    const click=async s=>{get(s).click();await tick();};
    const choose=(s,match)=>{
      const field=get(s);
      field.value=[...field.options].find(o=>o.textContent.includes(match)).value;
      field.dispatchEvent(new win.Event('change'));
    };
    choose('.bam-avatar-model','V5 Full');
    choose('.bam-avatar-style','东京街拍');
    await click('.bam-pin-style');
    assert.equal(panel.getSettings().portraitStyleId,'2');
    await click('.bam-back');
    panel.roles.open('小陈');await tick();
    assert.equal(get('.bam-avatar-style').value,'2');
    assert.equal(get('.bam-pin-style').hidden,true);
    get('textarea').value='short hair, freckles';
    get('textarea').dispatchEvent(new win.Event('input'));
    await click('.bam-tool-start');
    assert.deepEqual(host.requests[0].body.avatarRoute,{format:'novelai',styleId:'2',styleRevision:'a'});
    assert.deepEqual(host.settings,baseline);
    await click('.bam-back');
    await f.app.setSettings({portraitStyleId:'missing'});
    panel.roles.open('夏树');await tick();
    assert.equal(get('.bam-avatar-model').value,'stale');
    assert.equal(get('.bam-tool-start').disabled,true);
    await click('.bam-unpin-style');
    assert.equal(get('.bam-avatar-model').value,'');
    assert.ok(!panel.getSettings().portraitStyleId);
    assert.deepEqual(host.settings,baseline);
  } finally {host.restore();await f.close();}
});

test('portrait batch reuses one visual request, keeps the original and explicitly switches the reference for edits',async()=>{
  const f=await fixture(),host=imageHost(f.context,n=>new Response(new Blob(['generated'+n],{type:'image/webp'})));
  try {
    const win=f.dom.window,ctx=f.context,calls=[];
    ctx.extensionSettings.connectionManager={selectedProfile:'main',profiles:[{mode:'cc',name:'连接',id:'main'}]};
    ctx.ConnectionManagerRequestService={sendRequest:async(id,messages)=>{
      calls.push(messages[1].content);
      return {content:JSON.stringify({prompt:'long hair, brown eyes, smile',tags:'long hair, brown eyes',
        sourceTags:'long hair, black eyes',summary:'棕色眼睛'})};
    }};
    win.createImageBitmap=async()=>({width:128,height:128,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,ZmFrZQ==';
    await f.db.add(getCurrentCharId(),'林雪',new Blob(['original'],{type:'image/webp'}));
    Object.assign(host.settings.api,{format:'novelai',avatarModel:true});
    Object.assign(host.settings,{mode:'manual',model:'nai-diffusion-5-full',models:host.settings.api.formats[2].models,styleId:'1'});
    await f.app.controller.imageService.refresh();
    const panel=await f.app.openManager({speaker:'林雪'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const get=s=>win.document.querySelector('.bam-design '+s),click=async s=>{get(s).click();await tick();};
    const type=v=>{get('textarea').value=v;get('textarea').dispatchEvent(new win.Event('input'));};
    const ref=n=>atob(host.requests[n].body.references[0].data);
    type('温柔一点');
    get('.bam-amount').value='2';
    await click('.bam-tool-start');
    assert.equal(calls.length,1);
    assert.equal(calls[0][1].type,'image_url');
    assert.deepEqual([ref(0),ref(1)],['original','original']);
    assert.equal(get('.bam-amount').value,'1');
    assert.equal(get('.bam-round-list').childElementCount,3);
    await click('.bam-tool-start');
    assert.equal(calls.length,1);
    assert.equal(ref(2),'original');
    type('换件毛衣');
    await click('.bam-tool-start');
    assert.match(calls[1],/参考图特征.*black eyes/);
    assert.equal(ref(3),'original');
    await click('.bam-round-list button:nth-child(2)');
    assert.equal(get('.bam-chat-sample .dc-msg-avatar img').src,get('.bam-tool-preview img').src);
    await click('.bam-refine-pick');
    type('改成侧脸');
    await click('.bam-tool-start');
    assert.equal(calls[2][1].type,'image_url');
    assert.equal(ref(4),'generated1');
    await click('.bam-retry-original');
    await click('.bam-tool-start');
    assert.equal(ref(5),'original');
    assert.equal(await (await f.db.get(getCurrentCharId(),'林雪')).imageBlob.text(),'original');
    await click('.bam-round-list button:nth-child(3)');
    await click('.bam-tool-save');
    assert.equal(await (await f.db.get(getCurrentCharId(),'林雪')).imageBlob.text(),'generated2');
    assert.equal(host.pictures.size,6);
  } finally {host.restore();await f.close();}
});

test('world book one-click creation omits the image and stops the batch at the first failure without losing prior results',async()=>{
  const f=await fixture(),host=imageHost(f.context,n=>n===2?Response.json({error:'额度不足'},{status:429}):new Response(new Blob(['first'],{type:'image/webp'})));
  try {
    const ctx=f.context,calls=[];
    ctx.characters[0].data={extensions:{world:'小镇'}};
    ctx.loadWorldInfo=async()=>({entries:[{key:['林雪'],content:'外貌：棕色长发，绿眼睛。'}]});
    ctx.extensionSettings.connectionManager={selectedProfile:'draft',profiles:[{id:'draft',mode:'cc',name:'助手'}]};
    ctx.ConnectionManagerRequestService={sendRequest:async(id,messages)=>{
      calls.push(JSON.parse(messages[1].content));
      return {content:JSON.stringify({prompt:'棕色长发，绿眼睛',tags:'long hair, green eyes',summary:'绿眼睛'})};
    }};
    await f.app.controller.imageService.refresh({mode:'manual'});
    const panel=await f.app.openManager({speaker:'林雪'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const get=s=>f.dom.window.document.querySelector('.bam-design '+s);
    assert.equal(get('[data-method=lore]').getAttribute('aria-pressed'),'true');
    assert.equal(get('.bam-tool-start').disabled,false);
    get('.bam-amount').value='4';
    get('.bam-tool-start').click();await tick();await tick();
    assert.equal(calls.length,1);
    assert.deepEqual(calls[0].外貌片段,['外貌：棕色长发，绿眼睛。']);
    assert.equal(host.requests.length,2);
    assert.deepEqual(host.requests[0].body.references,[]);
    assert.equal(get('.bam-round-list').childElementCount,1);
    assert.match(get('.bam-tool-status').textContent,/已保留 1 张/);
    assert.equal(get('.bam-tool-save').disabled,false);
    assert.equal(get('.bam-tags-new').textContent,'long hair, green eyes');
    assert.equal(get('textarea').value,'');
  } finally {host.restore();await f.close();}
});

test('portrait vision can be disabled or run explicitly on a chosen upload, stopping a batch preserves the first result',async()=>{
  let respond;
  const f=await fixture(),host=imageHost(f.context,()=>new Promise(resolve=>{respond=resolve;}));
  try {
    const win=f.dom.window,ctx=f.context,calls=[];
    ctx.extensionSettings.connectionManager={selectedProfile:'main',profiles:[{mode:'cc',name:'连接',id:'main'}]};
    ctx.ConnectionManagerRequestService={sendRequest:async(id,messages)=>{
      calls.push(messages[1].content);
      return {content:JSON.stringify({before:'原档案',after:'黑色长发',diagnosis:'增加发色',subject:'girl',tags:'black hair, long hair'})};
    }};
    win.createImageBitmap=async()=>({width:200,height:200,close(){}});
    win.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){},fillRect(){}});
    win.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/jpeg;base64,ZmFrZQ==';
    await f.app.controller.imageService.refresh({mode:'manual'});
    const panel=await f.app.openManager({speaker:'林雪'});await tick();
    panel._getImageMeta=async()=>({width:200,height:200});
    const get=s=>win.document.querySelector('.bam-design '+s);
    const file=get('input[type=file]');
    Object.defineProperty(file,'files',{value:[new Blob(['original'],{type:'image/png'})]});
    file.dispatchEvent(new win.Event('change'));await tick();
    assert.equal(calls.length,0);
    get('.bam-scan-pick').click();await tick();
    assert.equal(calls[0][1].type,'image_url');
    assert.equal(get('.bam-tags-new').textContent,'black hair, long hair');
    assert.ok(!panel.getSettings().portraitRules[getCurrentCharId()]);
    get('.bam-vision input').click();
    get('textarea').value='保持原来的发型';
    get('textarea').dispatchEvent(new win.Event('input'));
    get('.bam-amount').value='4';
    get('.bam-tool-start').click();await tick();
    assert.equal(get('.bam-stop-portraits').hidden,false);
    get('.bam-stop-portraits').click();
    respond(new Response(new Blob(['generated'],{type:'image/webp'})));
    await tick();await tick();
    assert.equal(host.requests.length,1);
    assert.equal(calls.length,1,'no additional image sent to the chat connection');
    assert.equal(atob(host.requests[0].body.references[0].data),'original');
    assert.equal(get('.bam-round-list').childElementCount,2);
    assert.equal(get('.bam-stop-portraits').hidden,true);
    assert.match(get('.bam-tool-status').textContent,/停止/);
    assert.equal(get('.bam-portrait-tags').hidden,true);
    get('.bam-scan-pick').click();await tick();
    assert.equal(calls.length,2);
    get('.bam-portrait-tags input').click();
    get('.bam-tool-save').click();await tick();await tick();
    assert.equal(panel.getSettings().portraitRules[getCurrentCharId()].appearances[0].tags,'black hair, long hair');
    assert.equal(await (await f.db.get(getCurrentCharId(),'林雪')).imageBlob.text(),'generated');
  } finally {host.restore();await f.close();}
});
