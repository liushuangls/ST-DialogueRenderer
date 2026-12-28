import test from 'node:test';
import assert from 'node:assert/strict';
import { PUPPY_GROUPS, findPuppy, stickerPrompt } from "../src/puppy-stickers.js?v=2.42.2";
import { JSDOM } from 'jsdom';
import showdown from 'showdown';
import { decorateMessage } from "../src/dom-renderer.js?v=2.42.2";
import { STYLE_DEFAULTS } from "../src/config.js?v=2.42.2";
import { DialogueController } from "../src/controller.js?v=2.42.2";
import { recentAiMessageIds, readSettings } from "../src/settings.js?v=2.42.2";

const converter = new showdown.Converter({ simpleLineBreaks: true, tables: true });
function fixture() {
  const dom = new JSDOM('<!doctype html><div id="chat"></div>', { pretendToBeVisual: true, url: 'https://example.test/' });
  const assets = { settings: { ...STYLE_DEFAULTS }, cache: new Map(),
    getMood: value => value === '平静' ? { id: 'mood-calm', color: '#22c55e' } : null,
    resolve: async (_, mood) => ({ avatar: mood === '平静' ? 'https://example.test/calm.png' : 'https://example.test/base.png' }),
    onError: error => { throw error; } };
  return { dom, document: dom.window.document, assets };
}
function addMessage(document, id, text) {
  const mes = document.createElement('div'); mes.className = 'mes'; mes.setAttribute('mesid', id);
  const content = document.createElement('div'); content.className = 'mes_text';
  content.innerHTML = converter.makeHtml(text); mes.append(content); document.getElementById('chat').append(mes);
  return content;
}
const tick = () => new Promise(resolve => setTimeout(resolve, 40));
const raw = '@say:测试用户|平静|**说出口的话**\n@think:测试用户|欲言又止|未说出口的话';
const contextFor = chat => ({ chat, characterId: 0, chatId: 'one', extensionSettings: {}, eventTypes: {}, eventSource: { on() {}, removeListener() {} } });

test('counting is by AI replies even with consecutive replies and tool/system/user messages', () => {
  const chat = [{}, { is_user: true }, {}, {}, { is_system: true }, { role: 'tool' }, {}, { extra: { type: 'narrator' } }];
  assert.deepEqual([...recentAiMessageIds(chat, 3)], [6, 3, 2]);
  assert.deepEqual(readSettings(), { masterEnabled:true, enabled:true, thoughtEnabled:true, thoughtMaskEnabled:true, onlineEnabled:true, imagesEnabled:true,
    puppyDailyEnabled:true, puppySocialEnabled:true, puppyReactionEnabled:true, puppyCompanyEnabled:true,
    callsEnabled:true, notificationsEnabled:true, momentsEnabled:true, sceneEnabled:true, socialEnabled:true,
    trendsEnabled:true, lettersEnabled:true, memosEnabled:true, mailEnabled:true, newsEnabled:true, bankEnabled:true,
    recentAiCount:3, modulePrompts:{}, portraitRules:{}, cardModules:{}, aiProfileId:'',imagePacing:'medium',naiAutoReview:true });
  assert.equal(readSettings({naiPacing:'low'}).imagePacing,'low');
  assert.equal(readSettings({imagePacing:'high',naiPacing:'low'}).imagePacing,'high');
  assert.throws(()=>readSettings({imagePacing:'other'}),/配图节奏/);
  assert.equal(readSettings({ enabled: false, recentAiCount: 2 }).onlineEnabled, true);
  assert.equal(readSettings({bankEnabled:false}).bankEnabled,false);
  assert.throws(()=>readSettings({bankEnabled:1}),/银行账户/);
  for (const key of ['masterEnabled','enabled','thoughtEnabled','thoughtMaskEnabled','onlineEnabled','notificationsEnabled','momentsEnabled','sceneEnabled','socialEnabled','trendsEnabled','lettersEnabled','memosEnabled','mailEnabled','newsEnabled']) {
    assert.equal(readSettings({[key]:false})[key],false, key);
  }
  assert.equal(readSettings({puppyDailyEnabled:false}).puppyDailyEnabled,false);
  assert.throws(() => readSettings({ puppySocialEnabled:1 }),/互动/);
  assert.throws(() => readSettings({ onlineEnabled:'true' }), /在线聊天/);
  assert.throws(() => readSettings({ recentAiCount: 0 }), /1–100/);
  assert.throws(() => readSettings({ recentAiCount: 2.5 }), /1–100/);
});

test('bank snapshots show the stated balance and only their own adjacent rows in written order',()=>{
  const f=fixture();
  const text=['@bank:林雪|青川银行|0082|CNY|10000','','@txn:周五|稿费|+3500','@txn:周三|房租|-3000',
    '三个月后，林雪再次出场。','@bank:林雪|-|-|CNY|23000','@txn:今天|工资|+9000',
    '@bank:林雪|-|-|CNY|24000','@bank:我|-|-|JPY|8000'].join('\n');
  const content=addMessage(f.document,0,text);
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{userName:'小雨'});
  const cards=content.querySelectorAll('.bd-bank');
  assert.equal(cards.length,4);
  assert.match(cards[0].querySelector('.bd-bank-amount').textContent,/10,000\.00/);
  assert.match(cards[0].textContent,/青川银行.*0082/);
  assert.deepEqual([...cards[0].querySelectorAll('.bd-bank-summary')].map(n=>n.textContent),['稿费','房租']);
  assert.match(cards[1].querySelector('.bd-bank-amount').textContent,/23,000\.00/);
  assert.doesNotMatch(cards[1].textContent,/青川银行|0082|稿费|房租/);
  assert.equal(cards[1].querySelectorAll('.bd-bank-row').length,1);
  assert.equal(cards[1].querySelector('.bd-bank-time').textContent,'今天');
  assert.match(cards[2].textContent,/24,000\.00/);
  assert.equal(cards[2].querySelector('.bd-bank-ledger'),null);
  assert.match(cards[3].textContent,/小雨.*JPY.*8,000$/);
  assert.equal(view.diagnostics.length,0);
  cards[1].querySelector('.bd-bank-eye').click();
  assert.doesNotMatch(cards[1].textContent,/23,000|9,000/);
  assert.match(cards[0].textContent,/10,000/);
  cards[1].querySelector('.bd-bank-eye').click();
  assert.match(cards[1].textContent,/23,000/);
  view.dispose();
  assert.equal(content.innerHTML,original);
  assert.equal(decorateMessage(content,f.assets,{bankEnabled:false}).count,0);
  f.dom.window.close();
});

test('bank rows cannot cross narration or owners, and partial streaming amounts never flash',()=>{
  const f=fixture();
  const content=addMessage(f.document,0,['@bank:小雪|银行|0023|JPY|12000','@txn:小雪|周五|稿费|+500',
    '@txn:小雪|退款|+800','@txn:小雨|周四|不属于她|+100','@bank:小雪|-|-|JPY|8000','@txn:今天|错误|-0.10',
    '她关掉了手机。','@txn:昨天|房租|-5000','@balance:小雪'].join('\n'));
  const view=decorateMessage(content,f.assets);
  assert.deepEqual([...content.querySelectorAll('.bd-bank-time')].map(n=>n.textContent),['周五']);
  assert.equal(content.querySelectorAll('.bd-bank-row').length,2);
  assert.match(content.textContent,/@balance:小雪/);
  assert.match(view.diagnostics[0].reason,/户主/);
  assert.match(view.diagnostics[1].reason,/整数/);
  assert.match(view.diagnostics[2].reason,/紧跟/);
  view.dispose();
  const tail=addMessage(f.document,1,'@bank:甲|-|-|CNY|13000\n@txn:昨天|工资|+20');
  const live=decorateMessage(tail,f.assets,{streaming:true});
  assert.equal(tail.querySelectorAll('.bd-bank-row').length,0);
  assert.match(tail.querySelector('.bd-bank-amount').textContent,/13,000/);
  live.dispose();
  const partial=addMessage(f.document,2,'@bank:甲|-|-|CNY|1');
  const next=decorateMessage(partial,f.assets,{streaming:true});
  assert.equal(next.count,0);
  assert.equal(next.diagnostics.length,0);
  f.dom.window.close();
});

test('editing earlier messages cannot change or unmask a current bank snapshot',()=>{
  const f=fixture();
  const chat=[{mes:'@bank:甲|-|-|CNY|20000'},{mes:'@txn:甲|房租|-5000'},{mes:'@bank:甲|-|-|CNY|43000'}];
  const context=contextFor(chat);
  context.extensionSettings.dialogue_renderer={recentAiCount:1};
  const content=addMessage(f.document,2,chat[2].mes);
  const controller=new DialogueController({getContext:()=>context,assets:f.assets,document:f.document});
  controller.reconcile();
  const amount=content.querySelector('.bd-bank-amount');
  const eye=content.querySelector('.bd-bank-eye');
  assert.match(amount.textContent,/43,000\.00/);
  eye.click();
  chat[0].mes='@bank:甲|-|-|CNY|96000';
  chat[1].mes='@txn:甲|稿费|+3000';
  controller.reconcile();
  assert.equal(content.querySelector('.bd-bank-amount'),amount);
  assert.match(amount.textContent,/••/);
  eye.click();
  assert.match(amount.textContent,/43,000\.00/);
  assert.equal(content.querySelectorAll('.bd-bank-row').length,0);
  controller.setSettings({bankEnabled:false});
  assert.equal(content.textContent,chat[2].mes);
  controller.dispose();
  f.dom.window.close();
});

test('explicit speech/thought types preserve rich text, avatars and exact DOM restoration', async () => {
  const f = fixture(); const content = addMessage(f.document, 0, '# 标题\n\n开头\n' + raw + '\n结尾');
  const before = content.innerHTML; const paragraph = content.querySelector('p');
  const view = decorateMessage(content, f.assets); await tick();
  assert.equal(content.querySelectorAll('.dc-msg').length, 2);
  assert.equal(content.querySelector('[data-thought="0"] strong').textContent, '说出口的话');
  assert.equal(content.querySelector('[data-thought="1"] .dc-msg-text-content').textContent, '未说出口的话');
  assert.equal(content.querySelector('[data-mood-group="mood-calm"] img').src, 'https://example.test/calm.png');
  assert.equal(content.querySelector('[data-mood-group=""] img').src, 'https://example.test/base.png');
  assert.doesNotMatch(content.textContent, /欲言又止|平静/);
  assert.equal(content.querySelector('[data-thought="0"] .dc-msg-text').textContent, '说出口的话');
  assert.ok(content.querySelector('h1').classList.contains('bd-narration'));
  assert.equal(content.querySelectorAll('iframe').length, 0);
  view.dispose();
  assert.equal(content.innerHTML, before); assert.equal(content.querySelector('p'), paragraph);
  assert.equal(content.hasAttribute('style'), false); assert.equal(content.hasAttribute('data-bd-color-mode'), false);
  f.dom.window.close();
});

test('group messages join across Markdown paragraphs, break on narration and room changes, and restore all nodes', async () => {
  const f = fixture();
  const content = addMessage(f.document, 0, [
    '她点开手机。', '@chat:摄影社|小雪|**出发** | A', '', '@chat:摄影社|我|好',
    '@chat:摄影社|小周|集合啦', '@say:小雪|平静|走吧。', '@chat:摄影社|刘爽|稍等',
    '@chat:小雪|小雪|到门口了', '手机又震了一下。', '@chat:小雪|{{user}}|收到',
  ].join('\n'));
  const original = content.innerHTML;
  const first = content.firstChild;
  const names = [];
  f.assets.resolve = async (name, mood) => { names.push([name, mood]); return { avatar:'/face.png' }; };
  const view = decorateMessage(content, f.assets, { userName:'刘爽' });
  await tick();
  const rooms = [...content.querySelectorAll('.bd-chat')];
  assert.deepEqual(rooms.map(room => room.dataset.room), ['摄影社','摄影社','小雪','小雪']);
  assert.deepEqual(rooms.map(room => room.querySelectorAll('.bd-chat-row').length), [3,1,1,1]);
  assert.equal(content.querySelector('.bd-chat-text strong').textContent, '出发');
  assert.equal(content.querySelector('.bd-chat-text').textContent, '出发 | A');
  assert.equal(content.querySelectorAll('.bd-chat-row[data-own=true]').length, 3);
  assert.equal(content.querySelectorAll('.bd-chat-row img').length, 6);
  assert.deepEqual(names.filter(([n]) => n === '刘爽'), Array(3).fill(['刘爽', '']));
  assert.equal(content.querySelectorAll('.dc-msg').length, 1);
  assert.equal(content.textContent.includes('@chat:'), false);
  view.dispose();
  assert.equal(content.innerHTML, original);
  assert.equal(content.firstChild, first);
  f.dom.window.close();
});

test('online-only mode leaves code, reasoning and dialogue alone, including during streaming', () => {
  const f = fixture();
  const content = addMessage(f.document, 0, '开头\n\n@say:小林|平静|你好\n\n@chat:小林|小林|到了\n@chat:小林|');
  content.insertAdjacentHTML('afterbegin', '<details><p>@chat:备注|甲|测试</p></details><p><code>@chat:忽略|乙|代码</code></p>');
  const before = content.innerHTML;
  const options = { enabled:false, onlineEnabled:true };
  const view = decorateMessage(content, f.assets, { ...options, streaming:true });
  assert.equal(view.count, 1);
  assert.equal(view.diagnostics.length, 0);
  assert.match(content.textContent, /@say:小林/);
  assert.equal(content.querySelectorAll('.dc-msg,.bd-narration').length, 0);
  assert.equal(content.querySelector('code').textContent, '@chat:忽略|乙|代码');
  view.dispose();
  const final = decorateMessage(content, f.assets, options);
  assert.equal(final.diagnostics.length, 1);
  content.innerHTML = content.innerHTML;
  final.dispose();
  assert.equal(content.innerHTML, before);
  f.dom.window.close();
});

test('Markdown italics do not change speech type and body punctuation remains literal', () => {
  const f = fixture();
  const content = addMessage(f.document, 0, '@say:Alice|平静|_这句话说出来了_\n@think:Alice|疑惑|请按 [Enter]，也可以选 A | B。');
  const view = decorateMessage(content, f.assets);
  assert.equal(content.querySelectorAll('[data-thought="0"]').length, 1);
  assert.equal(content.querySelector('[data-thought="0"] em').textContent, '这句话说出来了');
  assert.equal(content.querySelector('[data-thought="1"] .dc-msg-text-content').textContent, '请按 [Enter]，也可以选 A | B。');
  view.dispose(); f.dom.window.close();
});

test('code examples and embedded frontend nodes are not claimed or restyled', () => {
  const f = fixture(); const content = addMessage(f.document, 0, '```text\n@say:A|平静|代码示例\n```\n\n' + raw);
  const iframe = f.document.createElement('iframe'); content.append(iframe);
  const details = f.document.createElement('details'); details.innerHTML = '<p>@say:A|平静|总结</p>'; content.append(details);
  const reasoning = f.document.createElement('div'); reasoning.className = 'TH-render';
  reasoning.innerHTML = '<p>@think:A|平静|思考栏中的示例</p>'; content.prepend(reasoning);
  const before = content.innerHTML;
  const pre = content.querySelector('pre');
  const view = decorateMessage(content, f.assets);
  assert.equal(view.count, 2); assert.deepEqual(view.diagnostics, []);
  assert.equal(content.querySelector('iframe'), iframe); assert.equal(content.querySelector('pre'), pre);
  assert.equal(content.querySelector('details'), details);
  assert.equal(reasoning.firstElementChild.className, '');
  view.dispose();
  assert.equal(content.innerHTML, before);
  content.innerHTML = converter.makeHtml('```text\n@say:A|平静|代码示例\n```');
  const codeHtml = content.outerHTML;
  const codeOnly = decorateMessage(content, f.assets);
  assert.equal(content.outerHTML, codeHtml); assert.equal(codeOnly.count, 0);
  f.dom.window.close();
});

test('opening narration skips initial empty lines but keeps interior breaks and restores the original HTML', () => {
  const f = fixture();
  const content = addMessage(f.document, 0, raw);
  content.insertAdjacentHTML('afterbegin', '<details><p><br>思考</p><hr></details><p>\n<br> <br><em>第一段</em><br>另起一行</p><p>第二段<br>续行</p><p><br></p><hr>');
  const before = content.innerHTML;
  const view = decorateMessage(content, f.assets);
  const first = content.querySelector('p.bd-narration');
  assert.deepEqual([...first.querySelectorAll('br')].map(br => br.hasAttribute('data-bd-leading-break')), [true,true,false]);
  assert.equal(content.querySelectorAll('[data-bd-leading-break]').length, 2);
  assert.ok(content.querySelector(':scope > hr.bd-narration'));
  assert.equal(content.querySelector('details hr').className, '');
  const copy = content.cloneNode(true);
  view.dispose({ replacementRoot:copy });
  assert.equal(content.innerHTML, before);
  assert.equal(copy.innerHTML, before);
  f.dom.window.close();
});

test('malformed completed markers report reasons without losing text; streaming tails defer errors', () => {
  const f = fixture(); const content = addMessage(f.document, 0, '@say:Alice||这句缺少情绪');
  const before = content.outerHTML;
  assert.match(decorateMessage(content, f.assets).diagnostics[0].reason, /情绪不能为空/);
  assert.equal(content.outerHTML, before);
  content.innerHTML = converter.makeHtml('@say:Alice|');
  assert.deepEqual(decorateMessage(content, f.assets, { streaming: true }).diagnostics, []);
  assert.equal(decorateMessage(content, f.assets).diagnostics.length, 1);
  content.innerHTML = converter.makeHtml('@say:Alice|\n@say:Alice|');
  assert.equal(decorateMessage(content, f.assets, { streaming: true }).diagnostics.length, 1, 'only the final occurrence is incomplete');
  f.dom.window.close();
});

test('legacy text colors select a light or dark fixed palette, including character-color profiles', async () => {
  const f = fixture(); f.assets.settings.style_textColorMode = 'character';
  f.assets.resolve = async () => ({ color: '#ff0000' });
  const content = addMessage(f.document, 0, raw); const view = decorateMessage(content, f.assets); await tick();
  assert.equal(content.dataset.bdColorMode, 'dark');
  assert.equal(content.style.getPropertyValue('--bd-speech-color'), '#EFEDE8');
  view.updateStyles({ ...STYLE_DEFAULTS, style_textColorMode: 'global', style_globalTextColor: '#113311' });
  assert.equal(content.dataset.bdColorMode, 'light');
  assert.equal(content.style.getPropertyValue('--bd-paper'), 'transparent');
  assert.equal(content.style.getPropertyValue('--bd-speech-color'), '#2D2B27');
  assert.equal(content.querySelector('.dc-msg-name').style.color, '');
  view.dispose(); f.dom.window.close();
});

test('late avatar completion and pre-aborted render cannot mutate a released message', async () => {
  const f = fixture(); const content = addMessage(f.document, 0, raw);
  let resolve; const pending = new Promise(done => { resolve = done; }); f.assets.resolve = () => pending;
  const before = content.innerHTML; const view = decorateMessage(content, f.assets); view.dispose();
  resolve({ avatar: 'https://example.test/late.png' }); await tick();
  assert.equal(content.innerHTML, before);
  const abort = new f.dom.window.AbortController(); abort.abort();
  decorateMessage(content, f.assets, { signal: abort.signal });
  assert.equal(content.innerHTML, before); assert.equal(content.className, 'mes_text');
  f.dom.window.close();
});

test('resource refresh updates avatars and mood mapping in place and removes stale values', async () => {
  const f = fixture(); const content = addMessage(f.document, 0, '@say:Alice|平静|保留正文');
  f.assets.resolve = async () => ({ avatar: '/first.png', color: '#ff0000' });
  const view = decorateMessage(content, f.assets); await tick();
  const bubble = content.querySelector('.dc-msg'); const body = content.querySelector('.dc-msg-text-content');
  const image = bubble.querySelector('img');
  view.updateAssets(); await tick();
  assert.equal(bubble.querySelector('img'), image);
  f.assets.settings.style_dialogueFontSize = 20;
  f.assets.getMood = () => ({ id: 'new-group', color: '#0000ff' });
  f.assets.resolve = async () => ({ avatar: '/second.png', color: null });
  view.updateAssets(); await tick();
  assert.equal(content.querySelector('.dc-msg'), bubble);
  assert.equal(content.querySelector('.dc-msg-text-content'), body);
  assert.equal(bubble.querySelector('img'), image);
  assert.equal(image.getAttribute('src'), '/second.png');
  assert.equal(bubble.dataset.moodGroup, 'new-group');
  assert.equal(content.style.getPropertyValue('--bd-dialogue-size'), '20px');
  f.assets.resolve = async () => ({}); f.assets.getMood = () => null;
  view.updateAssets(); await tick();
  assert.equal(bubble.querySelector('img'), null);
  assert.equal(bubble.querySelector('.dc-msg-avatar-ph').textContent, '');
  assert.ok(bubble.querySelector('.dc-msg-avatar-ph').style.backgroundColor);
  assert.equal(bubble.dataset.moodGroup, '');
  assert.doesNotMatch(bubble.textContent, /平静/);
  view.dispose(); f.dom.window.close();
});

test('unconfigured speakers use a stable colored silhouette independent of mood', () => {
  const f = fixture();
  const root = addMessage(f.document, 0, '@say:林雪|平静|看雨。\n@say:阿遥|惊讶|真的！\n@think:林雪|担心|晚点再走。');
  const view = decorateMessage(root, f.assets);
  const colors = () => [...root.querySelectorAll('.dc-msg-avatar-ph')].map(node => node.style.backgroundColor);
  assert.deepEqual(colors(), ['rgb(64, 152, 103)', 'rgb(82, 107, 171)', 'rgb(64, 152, 103)']);
  view.dispose();
  const again = decorateMessage(root, f.assets);
  assert.deepEqual(colors(), ['rgb(64, 152, 103)', 'rgb(82, 107, 171)', 'rgb(64, 152, 103)']);
  again.dispose(); f.dom.window.close();
});

test('an older avatar request cannot overwrite resources applied by a newer refresh', async () => {
  const f = fixture(); const content = addMessage(f.document, 0, '@say:Alice|平静|正文');
  const pending = []; f.assets.resolve = () => new Promise(resolve => pending.push(resolve));
  const view = decorateMessage(content, f.assets);
  view.updateAssets();
  pending[1]({ avatar: '/new.png', color: '#0000ff' }); await tick();
  pending[0]({ avatar: '/old.png', color: '#ff0000' }); await tick();
  assert.equal(content.querySelector('img').getAttribute('src'), '/new.png');
  content.querySelector('img').dispatchEvent(new f.dom.window.Event('error'));
  assert.ok(content.querySelector('.dc-msg-avatar-ph').style.backgroundColor);
  view.dispose(); view.updateAssets();
  assert.equal(pending.length, 2);
  f.dom.window.close();
});

test('a decoration failure restores earlier patches before propagating the error', () => {
  const f = fixture(); const content = addMessage(f.document, 0, '@say:A|平静|第一句\n\n@think:A|疑惑|第二句');
  const before = content.outerHTML;
  f.assets.getMood = mood => { if (mood === '疑惑') throw new Error('资源状态错误'); return null; };
  assert.throws(() => decorateMessage(content, f.assets), /资源状态错误/);
  assert.equal(content.outerHTML, before);
  f.dom.window.close();
});

test('ordinary Markdown needs no container protocol and cleanup preserves other style changes', () => {
  const f = fixture();
  const content = addMessage(f.document, 0, '@say:A|平静|台词\n\n正文 `代码`\n\n| 表头 |\n| --- |\n| 内容 |');
  const before = content.innerHTML; const view = decorateMessage(content, f.assets);
  assert.equal(view.count, 1); assert.ok(content.querySelector('table').classList.contains('bd-narration'));
  assert.ok(content.querySelector('p code').parentElement.classList.contains('bd-narration'));
  content.style.setProperty('background-color', 'red'); view.dispose();
  assert.equal(content.innerHTML, before); assert.equal(content.style.backgroundColor, 'red');
  f.dom.window.close();
});

test('static lifecycle restores expired messages and handles edits without observing metadata', async () => {
  const f = fixture(); const chat = Array.from({ length: 6 }, (_, i) => ({ mes: '@say:A|平静|回复' + i }));
  const original = chat.map((message, id) => addMessage(f.document, id, message.mes).innerHTML);
  const newestRow = f.document.querySelector('.mes[mesid="5"]');
  const counter = f.document.createElement('span'); counter.className = 'mes_timer'; counter.textContent = '0s'; newestRow.prepend(counter);
  let resolves = 0; f.assets.resolve = async () => { resolves++; return {}; };
  const context = contextFor(chat); const controller = new DialogueController({ getContext: () => context, assets: f.assets, document: f.document });
  controller.start(); await tick();
  assert.deepEqual([...controller.active.keys()], [5, 4, 3]);
  const first = resolves; const bubble = newestRow.querySelector('.dc-msg');
  counter.textContent = '1s'; await tick();
  assert.equal(resolves, first); assert.equal(newestRow.querySelector('.dc-msg'), bubble);
  chat.push({ mes: '@say:A|平静|新回复' }); addMessage(f.document, 6, chat[6].mes); await tick();
  assert.deepEqual(new Set(controller.active.keys()), new Set([6, 5, 4]));
  assert.equal(f.document.querySelector('.mes[mesid="3"] .mes_text').innerHTML, original[3]);
  const newest = f.document.querySelector('.mes[mesid="6"] .mes_text');
  chat[6].mes = '@think:A|强作镇定|编辑后的内容'; newest.innerHTML = converter.makeHtml(chat[6].mes); await tick();
  assert.equal(newest.querySelector('.dc-msg-text-content').textContent, '编辑后的内容');
  controller.setSettings({ enabled: false, recentAiCount: 3 });
  assert.equal(f.document.querySelectorAll('.dc-msg').length, 0); assert.equal(newest.innerHTML, converter.makeHtml(chat[6].mes));
  controller.setSettings({ enabled: true, recentAiCount: 1 }); assert.deepEqual([...controller.active.keys()], [6]);
  controller.dispose(); assert.equal(f.document.querySelectorAll('.bd-content').length, 0);
  f.dom.window.close();
});

test('finishing a stream validates the pending tail even without a final DOM mutation', async () => {
  const f = fixture(); const content = addMessage(f.document, 0, '@say:A|');
  const context = contextFor([{ mes: '@say:A|' }]); context.streamingProcessor = { messageId: 0, isFinished: false };
  let issues = [];
  const controller = new DialogueController({ getContext: () => context, assets: f.assets, document: f.document, onDiagnostics: value => { issues = value; } });
  controller.start(); await tick(); assert.deepEqual(issues, []);
  context.streamingProcessor.isFinished = true; controller.schedule(); await tick();
  assert.equal(issues.length, 1); assert.equal(issues[0].mesid, 0); assert.equal(content.textContent, '@say:A|');
  controller.dispose(); f.dom.window.close();
});

test('rewriting message HTML preserves dialogue styling and can still restore copied projections', async () => {
  const f = fixture();
  const source = '# 标题\n\n' + raw + '\n\n普通正文\n\n```html\n<div>独立前端</div>\n```';
  const content = addMessage(f.document, 0, source);
  const context = contextFor([{ mes: source }]);
  const controller = new DialogueController({ getContext: () => context, assets: f.assets, document: f.document });
  try {
    controller.start(); await tick();
    // HTML frontends may replace a code block by rewriting the complete message HTML.
    content.innerHTML = content.innerHTML.replace(/<pre>[\s\S]*?<\/pre>/, '<div class="external-view"><iframe title="独立前端"></iframe></div>');
    const external = content.querySelector('.external-view');
    const iframe = external.querySelector('iframe');
    await tick();
    assert.equal(content.classList.contains('bd-content'), true);
    assert.equal(content.querySelectorAll('.dc-msg').length, 2);
    assert.equal(content.querySelectorAll('.dc-msg .dc-msg').length, 0);
    assert.equal(content.style.getPropertyValue('--bd-avatar-size'), 'var(--bd-auto-avatar)');
    assert.equal(content.querySelector('strong').textContent, '说出口的话');
    assert.equal(content.querySelector('iframe'), iframe);
    const rendered = content.innerHTML; await tick();
    assert.equal(content.innerHTML, rendered, 'a rewrite must settle without repeated rendering');
    controller.setSettings({ enabled: false });
    assert.equal(content.querySelectorAll('.dc-msg,.bd-narration,[data-bd-owned],[data-bd-narration]').length, 0);
    assert.match(content.textContent, /@say:测试用户/);
    assert.equal(content.querySelector('.external-view'), external);
    assert.equal(content.querySelector('iframe'), iframe);
    assert.equal(context.chat[0].mes, source);
    assert.equal(content.hasAttribute('style'), false);
  } finally { controller.dispose(); f.dom.window.close(); }
});

test('a copied message root is restored before being decorated again', async () => {
  const f = fixture(); const content = addMessage(f.document, 0, '# 标题\n\n' + raw);
  const before = content.outerHTML;
  const context = contextFor([{ mes: raw }]);
  const controller = new DialogueController({ getContext: () => context, assets: f.assets, document: f.document });
  try {
    controller.start(); await tick();
    const replacement = content.cloneNode(true); content.replaceWith(replacement); await tick();
    assert.equal(controller.active.get(0)?.content, replacement);
    assert.equal(replacement.querySelectorAll('.dc-msg').length, 2);
    controller.setSettings({ enabled: false });
    assert.equal(replacement.outerHTML, before);
  } finally { controller.dispose(); f.dom.window.close(); }
});

test('ChatSurface content abort and unmount release all owned views', async () => {
  const f = fixture(); const content = addMessage(f.document, 0, raw); const before = content.innerHTML;
  const context = contextFor([{ mes: raw }]); let participant;
  const controller = new DialogueController({ getContext: () => context, assets: f.assets, document: f.document,
    chatSurface: { isManagedOwnershipRequired: () => true, protocolVersion: 1,
      registerParticipant(value) { participant = value; return { fault(error) { throw error; } }; } } });
  controller.start(); assert.equal(controller.observer, undefined);
  const abort = new f.dom.window.AbortController();
  const cleanup = participant.didCommitContent({ mesid: 0, content, signal: abort.signal });
  assert.equal(typeof cleanup, 'function'); await tick(); assert.equal(content.querySelectorAll('.dc-msg').length, 2);
  abort.abort(); cleanup(); assert.equal(content.innerHTML, before); assert.equal(controller.mounted.size, 0);
  controller.dispose(); f.dom.window.close();
});

test('managed asynchronous decoration failures notify the ChatSurface owner', async () => {
  const f = fixture(); const content = addMessage(f.document, 0, raw); const before = content.outerHTML;
  const context = contextFor([{ mes: raw }]); let participant; let fault; let reported;
  f.assets.getMood = () => { throw new Error('资源状态错误'); };
  const controller = new DialogueController({ getContext: () => context, assets: f.assets, document: f.document,
    onError: error => { reported = error; },
    chatSurface: { isManagedOwnershipRequired: () => true, protocolVersion: 1,
      registerParticipant(value) { participant = value; return { fault(error) { fault = error; } }; } } });
  controller.start();
  const abort = new f.dom.window.AbortController();
  const cleanup = participant.didCommitContent({ mesid: 0, content, signal: abort.signal });
  await tick();
  assert.match(reported.message, /资源状态错误/); assert.equal(fault, reported); assert.equal(content.outerHTML, before);
  abort.abort(); cleanup(); controller.dispose(); f.dom.window.close();
});

test('lock screen notifications stand apart from chats, keep rich text and reuse caller avatars',async()=>{
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@chat:工作室|我|我在路上','@notice:工作室|群通知',
    '@notify:微信|21:33|小雪|到了 **南门** | B 区',
    '@phone:来电|小雪|21:35|-','@phone:未接来电|小雪|21:37|2 次',
    '@phone:通话结束|我|-|03:24','@notify:自定义应用|-|提醒|带伞',
    '@call:工作室|我|语音通话 03:24',
  ].join('\n'));
  const original=content.innerHTML;
  const lookups=[], opened=[];
  f.assets.resolve=async name=>{lookups.push(name);return {avatar:'/avatar.png'};};
  const view=decorateMessage(content,f.assets,{userName:'阿林',onAvatar:name=>opened.push(name)});
  await tick();
  const cards=content.querySelectorAll('.bd-lock-card');
  assert.equal(cards.length,5);
  assert.equal(content.querySelectorAll('.bd-chat').length,2);
  assert.equal(content.querySelector('.bd-notice').textContent,'群通知');
  assert.equal(content.querySelector('.bd-chat .bd-lock-card'),null);
  assert.equal(content.querySelector('[data-kind=call] .bd-chat-text').textContent,'语音通话 03:24');
  assert.equal(cards[0].querySelector('.bd-lock-source').textContent,'微信');
  assert.equal(cards[0].querySelector('.bd-lock-time').textContent,'21:33');
  assert.equal(cards[0].querySelector('.bd-lock-title').textContent,'小雪');
  assert.equal(cards[0].querySelector('strong').textContent,'南门');
  assert.equal(cards[0].querySelector('.bd-lock-body').textContent,'到了 南门 | B 区');
  assert.equal(cards[1].querySelector('.bd-lock-body'),null);
  assert.equal(cards[1].querySelectorAll('.bd-lock-signals svg').length,2);
  assert.ok(cards[1].querySelector('.dc-msg-avatar img'));
  cards[1].querySelector('.dc-msg-avatar').click();
  assert.deepEqual(opened,['小雪']);
  assert.equal(cards[2].dataset.state,'未接来电');
  assert.equal(cards[2].querySelector('.bd-lock-signals'),null);
  assert.equal(cards[3].querySelector('.bd-lock-title').textContent,'阿林');
  assert.equal(cards[3].querySelector('.bd-lock-body').textContent,'03:24');
  assert.equal(cards[3].querySelector('.bd-lock-time'),null);
  assert.equal(cards[4].querySelector('.bd-lock-badge').dataset.symbol,'bell');
  assert.equal(content.querySelector('.bd-lock-card a[href^="tel:"]'),null);
  assert.deepEqual(lookups,['阿林','小雪','小雪','阿林','阿林']);
  view.dispose();
  assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('notification-only mode respects streaming, orphan comments and original markup',()=>{
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@moment:小雪|刚刚|下雨啦','@notify:天气|今晚|暴雨预警|出行注意安全',
    '@comment:小雪|-|留言','@notice:群|通知','@phone:来电|小雪|',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{onlineEnabled:false,streaming:true});
  assert.equal(content.querySelectorAll('.bd-lock-card').length,1);
  assert.equal(view.diagnostics.length,1);
  assert.match(view.diagnostics[0].reason,/紧跟/);
  assert.equal(content.querySelector('.bd-chat'),null);
  assert.match(content.textContent,/@notice:群/);
  view.dispose();
  assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('mixed story cards attach interactions only to the preceding post and retain rich content and source', async () => {
  const f = fixture();
  const source = [
    '@scene:周五|下午|公园|小雨','@moment:林雪|刚刚|买了 **咖啡** | B','','@like:甲、乙','@comment:甲|乙|等我',
    '@post:校园论坛|林雪|@lin|昨天|**日出**','@quote:陈锋|chen|赶上了','@stats:1|2|3|4','@postreply:我|self|好',
    '普通正文','@comment:甲|-|孤立评论','@say:甲|平静|出发。',
  ].join('\n');
  const content = addMessage(f.document,0,source);
  const original = content.innerHTML;
  const view = decorateMessage(content,f.assets,{userName:'小许'});
  await tick();
  assert.equal(view.diagnostics.length,1);
  assert.equal(content.querySelectorAll('.bd-scene-item').length,3);
  assert.match(content.querySelector('.bd-moment .bd-comment').textContent,/甲 回复 乙/);
  assert.ok(content.querySelector('.bd-moment .bd-likes'));
  assert.equal(content.querySelector('.bd-moment .bd-feed-text strong').textContent,'咖啡');
  assert.equal(content.querySelector('.bd-post .bd-handle').textContent,'@lin');
  assert.equal(content.querySelector('.bd-post .bd-platform').textContent,'· 校园论坛');
  assert.equal(content.querySelector('.bd-post .bd-postreply strong').textContent,'小许');
  assert.equal(content.querySelectorAll('.bd-post-stats span').length,4);
  assert.equal(content.querySelectorAll('.bd-feed img').length,4);
  assert.equal(content.querySelectorAll('.dc-msg').length,1);
  assert.match(content.textContent,/@comment:甲/);
  view.dispose();assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('feed bodies display escaped line breaks without changing inline markup, attachments or source',()=>{
  const f=fixture();
  const source=[
    '@post:Twitter|海梦 Marin|marin_kitagawa|刚刚|期末考全科安全着陆——！！🎉\\n用**宇治金时冰**庆祝\\n\\n[照片](#photo)',
    '@image:-|抹茶刨冰','@quote:林雪|snow|看着好棒\\n下次一起',
    '@postreply:小林|lin|好耶\\r\\n等我','@moment:林雪|刚刚|点单\\n开吃',
    '@comment:小林|林雪|吃完了\\n代码里的 `\\n` 要保留',
  ].join('\n');
  const content=addMessage(f.document,0,source);
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets);
  assert.deepEqual(view.diagnostics,[]);
  const body=content.querySelector('.bd-post > .bd-feed-main > .bd-feed-text');
  assert.equal(body.querySelectorAll('br').length,3);
  assert.doesNotMatch(body.textContent,/\\n/);
  assert.equal(body.querySelector('strong').textContent,'宇治金时冰');
  assert.equal(body.querySelector('a').getAttribute('href'),'#photo');
  assert.equal(content.querySelector('.bd-post .bd-photo-text').textContent,'抹茶刨冰');
  for (const selector of ['.bd-quote','.bd-postreply','.bd-moment .bd-feed-text','.bd-comment']) {
    assert.equal(content.querySelectorAll(selector+' br').length,1,selector);
  }
  assert.equal(content.querySelector('.bd-comment code').textContent,'\\n');
  assert.match(content.querySelector('.bd-comment').textContent,/小林 回复 林雪：吃完了/);
  view.dispose();
  assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('public posts keep platform and author separate, hide unknown fields and preserve zero counts',()=>{
  const f=fixture();
  const source=[
    '@post:校园论坛|阿晴|-|昨天|集合时间 **六点** | 西门',
    '@quote:小林|-|我先去','@stats:0|-|12|-','@postreply:晓月|-|收到',
    '@post:-|书店|-|-|新书到了','@stats:-|-|-|-','@postreply:我|me|我去看看',
  ].join('\n');
  const content=addMessage(f.document,0,source);
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{userName:'小雨'});
  assert.deepEqual(view.diagnostics,[]);
  const [first,second]=content.querySelectorAll('.bd-post');
  assert.equal(first.querySelector('.bd-author').textContent,'阿晴');
  assert.equal(first.querySelector('.bd-post-time').textContent,'· 昨天');
  assert.equal(first.querySelector('.bd-feed-text').textContent,'集合时间 六点 | 西门');
  assert.equal(first.querySelector('.bd-handle'),null);
  assert.deepEqual([...first.querySelectorAll('.bd-post-stats span')].map(n=>n.getAttribute('aria-label')),['回复 0','点赞 12']);
  assert.equal(first.querySelector('.bd-postreply .bd-author').textContent,'晓月');
  assert.equal(second.querySelector('.bd-platform,.bd-post-time,.bd-post-stats'),null);
  assert.equal(second.querySelector('.bd-postreply .bd-author').textContent,'小雨');
  assert.equal(second.querySelector('.bd-handle').textContent,'@me');
  view.dispose();
  assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('thought covers reveal independently, leave speech and host reasoning alone and survive asset refresh', () => {
  const f=fixture();
  const content=addMessage(f.document,0,raw+'\n@think:甲|高兴|**太好了** [更多](#more)');
  content.insertAdjacentHTML('afterbegin','<div class="mes_reasoning"><p>@think:主机|高兴|不处理</p></div>');
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets);
  const [one,two]=content.querySelectorAll('.bd-thought-toggle');
  assert.equal(content.querySelectorAll('.bd-thought-toggle').length,2);
  assert.equal(content.querySelector('[data-thought="0"] button,.mes_reasoning button'),null);
  assert.equal(one.getAttribute('aria-expanded'),'false');
  const text=two.nextElementSibling;
  assert.equal(text.getAttribute('aria-hidden'),'true');
  assert.ok(text.hasAttribute('inert'));
  two.click();
  assert.equal(two.getAttribute('aria-expanded'),'true');
  assert.equal(one.getAttribute('aria-expanded'),'false');
  assert.equal(text.hasAttribute('inert'),false);
  assert.equal(text.hasAttribute('aria-hidden'),false);
  assert.equal(text.querySelector('strong').textContent,'太好了');
  text.querySelector('a').dispatchEvent(new f.dom.window.Event('click',{bubbles:true}));
  view.updateAssets();
  assert.equal(two.getAttribute('aria-expanded'),'true');
  text.querySelector('strong').click();
  assert.equal(two.getAttribute('aria-expanded'),'false');
  view.dispose();
  assert.equal(content.innerHTML,original);
  const unmasked=decorateMessage(content,f.assets,{thoughtMaskEnabled:false});
  assert.equal(content.querySelector('.bd-thought-toggle,[inert]'),null);
  assert.equal(content.querySelectorAll('.dc-msg-text-content-thought').length,2);
  unmasked.dispose();
  f.dom.window.close();
});

test('mail and SMS are independent from chat, paper and notification settings and preserve rich text', () => {
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@sms:林雪|我|09:00|**到了** | A','@sms:我|林雪|-|收到','@email:team@example.org|我|周四|会议|你好\\n**请查收**',
    '@email:-|-|-|-|无主题','@chat:林雪|我|你好','@notify:邮件|早上|通知|一封新邮件','@letter:我|夏树|-|晚安',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{userName:'小夏',onlineEnabled:false,notificationsEnabled:false,lettersEnabled:false});
  assert.equal(view.count,4);
  assert.equal(content.querySelector('.bd-sms .bd-mail-recipient').textContent,'收件人 小夏');
  assert.equal(content.querySelector('.bd-sms[data-outgoing=true] .bd-mail-sender').textContent,'小夏');
  assert.equal(content.querySelector('.bd-sms strong').textContent,'到了');
  assert.equal(content.querySelector('.bd-email .bd-mail-subject').textContent,'会议');
  assert.equal(content.querySelector('.bd-email strong').textContent,'请查收');
  assert.ok(content.querySelector('.bd-email br'));
  assert.equal(content.querySelectorAll('.bd-email .bd-mail-routing,.bd-email .bd-mail-time,.bd-mail-subject').length,3);
  assert.match(content.textContent,/@chat:/);
  view.dispose();
  assert.equal(content.innerHTML,original);
  const noMail=decorateMessage(content,f.assets,{mailEnabled:false});
  assert.equal(content.querySelector('.bd-mail-card'),null);
  assert.equal(noMail.count,3);
  noMail.dispose();
  f.dom.window.close();
});

test('news comments attach only to their article, never to a public post or across intervening prose', () => {
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@news:晚报|今天|标题|报道\\n**正文** | A','','@newscomment:林雪|0|原来如此','@newscomment:我|-|收到',
    '@news:-|-|快讯|短讯','旁白。','@newscomment:路人|1|不合并','@post:社区|阿晓|-|-|动态',
    '@newscomment:路人|-|不串帖','@news:报社|今天|',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{streaming:true,userName:'阿言'});
  const articles=content.querySelectorAll('.bd-news');
  assert.equal(articles.length,2);
  assert.equal(articles[0].querySelector('strong').textContent,'正文');
  assert.equal(articles[0].querySelector('.bd-news-likes').textContent,'0');
  assert.equal(articles[0].querySelectorAll('.bd-news-likes').length,1);
  assert.match(articles[0].textContent,/阿言/);
  assert.equal(articles[1].querySelector('.bd-news-comment,.bd-news-time'),null);
  assert.equal(content.querySelector('.bd-post .bd-news-comment'),null);
  assert.equal(view.diagnostics.length,2);
  assert.match(view.diagnostics[0].reason,/新闻/);
  view.dispose();
  assert.equal(content.innerHTML,original);
  const noNews=decorateMessage(content,f.assets,{newsEnabled:false});
  assert.equal(noNews.count,1);
  assert.match(content.textContent,/@newscomment:/);
  noNews.dispose();
  f.dom.window.close();
});

test('profiles group across paragraphs, preserve unknown counts, render real zeros and only display requested tabs',()=>{
  const f=fixture();
  const text=[
    '@profile:摄影社|林雪|@snow|0|12.6万|-|300|**简介** | 摄影','',
    '@account:认证|私密|关注了你|东京|2021 年','@profileitem:媒体|昨日|海边',
    '@profileitem:帖子|刚刚|拍照','@profileitem:置顶|-|**活动**','',
    '@profile:-|陈砚|-|-|-|-|-|-','结束。','@profileitem:回复|-|未关联',
  ].join('\n');
  const content=addMessage(f.document,0,text);
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets);
  const [card,other]=content.querySelectorAll('.bd-profile');
  assert.equal(view.diagnostics.length,1);
  assert.match(view.diagnostics[0].reason,/主页/);
  assert.match(content.textContent,/@profileitem:回复/);
  assert.equal(card.querySelector('.bd-profile-handle').textContent,'@snow');
  assert.equal(card.querySelector('.bd-profile-bio strong').textContent,'简介');
  assert.deepEqual([...card.querySelectorAll('.bd-profile-stat')].map(el=>el.textContent),['0 关注','12.6万 粉丝','300 获赞']);
  assert.ok(card.querySelector('.bd-profile-verified'));
  assert.ok(card.querySelector('.bd-profile-lock'));
  assert.equal(card.querySelector('.bd-profile-relation').textContent,'关注了你');
  assert.equal(card.querySelector('.bd-profile-item:first-child strong').textContent,'活动');
  assert.equal(card.querySelectorAll('.bd-profile-tab').length,2);
  card.querySelector('.bd-profile-tab[data-category="媒体"]').click();
  view.updateAssets();
  assert.equal(card.querySelectorAll('.bd-profile-item:not([hidden])').length,1);
  assert.match(card.querySelector('.bd-profile-item:not([hidden])').textContent,/海边/);
  assert.equal(other.textContent,'陈砚');
  view.dispose();
  assert.equal(content.innerHTML,original);
  assert.equal(decorateMessage(content,f.assets,{socialEnabled:false}).count,0);
  f.dom.window.close();
});

test('profile identity labels keep the pinned item without inventing verification or repeating the joined suffix',()=>{
  const f=fixture();
  const msg=addMessage(f.document,0,[
    '@profile:社区|林雪|snow|12|34|5|6|摄影日记',
    '@account:摄影师、设计师|公开|已关注|杭州|2023年7月加入','',
    '@profileitem:置顶|周五|**夏日胶片**',
  ].join('\n'));
  const raw=msg.innerHTML;
  const view=decorateMessage(msg,f.assets);
  assert.deepEqual(view.diagnostics,[]);
  assert.equal(msg.querySelector('.bd-profile-verified'),null);
  assert.deepEqual([...msg.querySelectorAll('.bd-profile-meta span')].map(el=>el.textContent),
    ['摄影师、设计师','杭州','2023年7月加入']);
  assert.equal(msg.querySelector('.bd-profile-item strong').textContent,'夏日胶片');
  assert.doesNotMatch(msg.textContent,/@account:|@profileitem:/);
  view.dispose();
  assert.equal(msg.innerHTML,raw);
  f.dom.window.close();
});

test('post and reply avatars use the active chat history even when the profile is outside the rendering window',()=>{
  const f=fixture();
  const history='@profile:论坛|小雪|snow|32|108|-|-|早上好';
  const post='@post:论坛|小林|lin|早上|你好🎉\\n开吃！\n@quote:小周|zhou|好吃\\n推荐\n@postreply:小雪|snow|收到';
  const context=contextFor([{mes:history},{mes:post}]);
  context.extensionSettings.dialogue_renderer={recentAiCount:1};
  const old=addMessage(f.document,0,history);
  const content=addMessage(f.document,1,post);
  const opened=[];
  const controller=new DialogueController({getContext:()=>context,document:f.document,assets:f.assets,onAvatar:n=>opened.push(n)});
  controller.reconcile();
  assert.equal(old.querySelector('.bd-profile'),null);
  const avatar=content.querySelector('.bd-post > .dc-msg-avatar');
  assert.equal(avatar.getAttribute('aria-label'),'查看小林的个人主页');
  avatar.click();
  const basic=f.document.querySelector('dialog[open]');
  assert.equal(basic.querySelector('.bd-profile-name').textContent,'小林');
  assert.equal(basic.querySelector('.bd-profile-handle').textContent,'@lin');
  assert.equal(basic.querySelector('.bd-profile-stat,.bd-profile-bio'),null);
  assert.equal(basic.querySelectorAll('.bd-profile-item').length,1);
  assert.ok(basic.querySelector('.bd-profile-text br'));
  basic.querySelector('.bd-profile-close').click();
  content.querySelector('.bd-quote .dc-msg-avatar').dispatchEvent(new f.dom.window.KeyboardEvent('keydown',{key:'Enter'}));
  const quoted=f.document.querySelector('dialog[open]');
  assert.equal(quoted.querySelector('.bd-profile-name').textContent,'小周');
  assert.match(quoted.querySelector('.bd-profile-text').textContent,/好吃推荐/);
  quoted.querySelector('.bd-profile-close').click();
  assert.deepEqual(opened,[]);
  const reply=content.querySelector('.bd-postreply .dc-msg-avatar');
  reply.click();
  const popup=f.document.querySelector('dialog[open]');
  assert.match(popup.textContent,/108 粉丝/);
  popup.querySelector('.dc-msg-avatar').click();
  assert.deepEqual(opened,['小雪']);
  assert.equal(popup.isConnected,false);
  reply.click();
  context.chatId='other'; context.chat[0].mes='';
  controller.reconcile();
  assert.equal(f.document.querySelector('dialog'),null);
  content.querySelector('.bd-postreply .dc-msg-avatar').click();
  const fallback=f.document.querySelector('dialog[open]');
  assert.equal(fallback.querySelector('.bd-profile-name').textContent,'小雪');
  assert.equal(fallback.querySelector('.bd-profile-item[data-category="回复"]').textContent,'收到');
  assert.doesNotMatch(fallback.textContent,/108 粉丝/);
  assert.deepEqual(opened,['小雪']);
  controller.dispose();
  f.dom.window.close();
});

test('trends merge by platform across paragraphs and stay separate from social threads', () => {
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@trend:同城|1|爆|234 万|**日出** | A','','@trend:同城|4|↓|0|返程',
    '@trend:校园|2|新|-|开学','她继续往下翻。','@trend:校园|-|-|-|匿名话题',
    '@post:校园|阿言|-|-|见面','@stats:0|0|0|0','@trend:校园|5|↑|123|摄影展',
    '@postreply:我|-|不应合并','@trend:-|-|-|-|无平台',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{socialEnabled:true});
  const boards=[...content.querySelectorAll('.bd-trends')];
  assert.deepEqual(boards.map(el=>el.querySelectorAll('.bd-trend-item').length),[2,1,1,1,1]);
  assert.equal(boards[0].querySelector('strong').textContent,'日出');
  assert.equal(boards[0].querySelector('.bd-trend-head').textContent,'热门趋势');
  assert.equal(boards[0].querySelector('.bd-trend-meta .bd-trend-badge').textContent,'热度飙升');
  assert.equal(boards[0].querySelector('.bd-trend-topic').nextElementSibling.className,'bd-trend-data');
  assert.equal(boards.at(-1).querySelector('.bd-trend-meta'),null);
  assert.equal(boards[0].querySelector('.bd-trend-heat').textContent,'234 万');
  assert.equal(boards[0].querySelector('.bd-trend-item:last-child .bd-trend-heat').textContent,'0');
  assert.equal(boards.at(-1).querySelector('.bd-trend-platform,.bd-trend-heat,.bd-trend-badge'),null);
  assert.equal(content.querySelectorAll('.bd-post .bd-post-stats').length,1);
  assert.equal(view.diagnostics.length,1);
  assert.match(content.textContent,/@postreply/);
  view.dispose();
  assert.equal(content.innerHTML,original);
  const noTrends=decorateMessage(content,f.assets,{trendsEnabled:false});
  assert.ok(content.querySelector('.bd-post'));
  assert.equal(content.querySelector('.bd-trends'),null);
  assert.match(content.textContent,/@trend:/);
  noTrends.dispose();
  f.dom.window.close();
});

test('paper cards preserve rich text and escaped line breaks without changing chat or code', () => {
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@letter:我|夏树|周日|早安\\n\\n**回信** | B','@note:-|记得带伞',
    '@memo:出门|八点|☑ **相机**\\n☐ 饼干','@diary:-|-|第一次\\n`a\\nb`',
    '@say:小夏|担忧|普通\\n正文',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{userName:'林雪'});
  assert.deepEqual(view.diagnostics,[]);
  assert.equal(content.querySelector('.bd-letter-head').textContent,'致 林雪');
  assert.equal(content.querySelector('.bd-letter .bd-signature').textContent,'夏树');
  assert.equal(content.querySelectorAll('.bd-letter br').length,2);
  assert.equal(content.querySelector('.bd-letter strong').textContent,'回信');
  assert.match(content.querySelector('.bd-letter').textContent,/\| B/);
  assert.equal(content.querySelector('.bd-note').textContent,'记得带伞');
  assert.equal(content.querySelector('.bd-memo strong').textContent,'相机');
  assert.deepEqual([...content.querySelectorAll('.bd-memo-mark')].map(el=>el.dataset.done),['true','false']);
  assert.equal(content.querySelector('.bd-diary .bd-paper-title,.bd-diary .bd-paper-date'),null);
  assert.equal(content.querySelector('.bd-diary code').textContent,'a\\nb');
  assert.equal(content.querySelector('.dc-msg-text').textContent,'普通\\n正文');
  view.dispose();
  assert.equal(content.innerHTML,original);
  const memoOnly=decorateMessage(content,f.assets,{lettersEnabled:false,enabled:false});
  assert.equal(content.querySelectorAll('.bd-paper-card').length,2);
  assert.match(content.textContent,/@letter:/);
  memoOnly.dispose();
  f.dom.window.close();
});

test('group announcements and polls use sender identity and only show shares when all counts are known', () => {
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@chat:摄影社|小夏|明天去哪儿？','','@poll:摄影社|我|投票|湖边=4；海滩=1；天台=0',
    '@announce:摄影社|陈砚|**八点集合** | 带水','@notice:摄影社|小夏加入了群聊',
    '@poll:读书社|小夏|几点？|六点=-；七点=0','@poll:读书社|我|哪天？|明天=0；后天=0',
    '@poll:读书社|我|未完成|今天=',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{userName:'林雪',streaming:true});
  assert.deepEqual(view.diagnostics,[]);
  assert.equal(content.querySelectorAll('.bd-chat').length,2);
  const [a,b,c]=content.querySelectorAll('[data-kind=poll]');
  assert.equal(a.dataset.own,'true');
  assert.equal(a.querySelector('.bd-chat-name').textContent,'林雪');
  assert.deepEqual([...a.querySelectorAll('.bd-poll-bar')].map(el=>el.style.getPropertyValue('--bd-share')),['80%','20%','0%']);
  assert.match(a.textContent,/5 票.*4 票 · 80%/);
  assert.equal(content.querySelector('[data-kind=announce] strong').textContent,'八点集合');
  assert.equal(content.querySelector('.bd-chat-notice').textContent,'小夏加入了群聊');
  assert.equal(b.querySelector('.bd-poll-total,.bd-poll-bar'),null);
  assert.equal(b.querySelector('.bd-poll-count').textContent,'0 票');
  assert.equal(c.querySelector('.bd-poll-total').textContent,'0 票');
  assert.doesNotMatch(c.textContent,/%|NaN/);
  view.dispose();
  assert.equal(content.innerHTML,original);
  assert.equal(decorateMessage(content,f.assets,{onlineEnabled:false}).count,0);
  f.dom.window.close();
});

test('calls use existing portraits, keep a single self view, draw groups and never start actual media',async()=>{
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@rtc:语音|通话中|林雪|03:26|-|**到家了吗**',
    '@rtc:视频|通话中|陈砚|01:18|他靠近屏幕。|在听吗？',
    '@rtc:视频|通话中|林雪、陈砚、我|00:36|-|-',
    '@rtc:视频|来电|陈砚|21:56|-|-','@rtc:语音|未接|林雪|-|-|-',
    '@rtc:语音|挂断|林雪|03:26|-|-','@rtc:语音|拨出|林雪|-|-|-',
    '@rtc:语音|已拒接|陈砚|-|-|-','@rtc:视频|已取消|陈砚|-|-|-',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{userName:'阿林',notificationsEnabled:false,onlineEnabled:false});
  await tick();
  assert.equal(view.count,9);
  assert.deepEqual(view.diagnostics,[]);
  const [audio,video,group,incoming,missed,end,dial]=content.querySelectorAll('.bd-rtc');
  assert.ok(audio.querySelector('.bd-rtc-blur img'));
  assert.ok(audio.querySelector('.bd-rtc-wave'));
  assert.equal(audio.querySelector('strong').textContent,'到家了吗');
  assert.equal(video.dataset.mode,'video');
  assert.equal(video.querySelector('.bd-rtc-visual').textContent,'他靠近屏幕。');
  assert.equal(video.querySelectorAll('.bd-rtc-tile img').length,2);
  assert.equal(group.dataset.mode,'grid');
  assert.equal(group.querySelectorAll('.bd-rtc-tile').length,3);
  assert.equal(group.querySelectorAll('[data-self]').length,1);
  assert.equal(incoming.querySelectorAll('.bd-rtc-action').length,2);
  assert.equal(incoming.querySelector('.bd-rtc-tile'),null);
  assert.equal(missed.dataset.state,'未接来电');
  assert.equal(end.dataset.state,'通话结束');
  assert.equal(dial.querySelector('.bd-rtc-action').textContent,'取消');
  assert.equal(content.querySelector('audio,video,iframe,button'),null);
  view.dispose();
  assert.equal(content.innerHTML,original);
  assert.equal(decorateMessage(content,f.assets,{callsEnabled:false}).count,0);
  f.dom.window.close();
});

test('receipts stay on the prior matching message and disclosures keep their state through refresh',()=>{
  const f=fixture();
  const content=addMessage(f.document,0,[
    '@chat:摄影社|我|走吧','','@receipt:摄影社|已读',
    '@forward:摄影社|小苏|聊天记录|林雪：六点出发\\n我：没问题',
    '@photo:摄影社|林雪|一朵**向日葵**','@receipt:摄影社|发送失败',
    '@location:摄影社|小苏|南门|150m|街角','@typing:摄影社|林雪|正在录音',
    '@receipt:摄影社|已读','@chat:小苏|我|你好','@receipt:摄影社|未读',
    '@chat:小苏|我|喂？','@receipt:小苏|被拒收','@receipt:小苏|需验证',
    '@typing:小苏|小苏|输入中断','@chat:小苏|我|你好','旁白','@receipt:小苏|已读',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{userName:'阿林'});
  assert.equal(view.diagnostics.length,4);
  assert.equal(content.querySelectorAll('.bd-receipt').length,3);
  assert.equal(content.querySelector('[data-kind=chat] .bd-receipt').textContent,'已读');
  assert.equal(content.querySelectorAll('.bd-receipt-alert').length,2);
  assert.equal(content.querySelectorAll('.bd-typing-dots').length,1);
  assert.match(content.querySelector('.bd-map-title').textContent,/南门150m/);
  assert.equal(content.querySelector('.bd-map-address').textContent,'街角');
  assert.equal(content.querySelectorAll('.bd-forward-line').length,2);
  assert.match(content.querySelector('.bd-forward-list').textContent,/阿林没问题/);
  assert.equal(content.querySelector('.bd-photo-text strong').textContent,'向日葵');
  for (const card of content.querySelectorAll('.bd-expand')) {
    assert.ok(!card.open);
    card.querySelector('summary').click();
    view.updateAssets();
    assert.ok(card.open);
  }
  view.dispose();
  assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('contact dialog aggregates only this conversation and links to the avatar editor',()=>{
  const f=fixture();
  const chat=[
    {mes:'@contact:林雪|小雪|snow|东京|同学|喜欢摄影\n@friend:林雪|已通过|摄影社|你好'},
    {mes:'@chat:林雪|我|先走了\n@chat:摄影社|林雪|群消息\n@chat:摄影社|我|收到\n@chat:别的群|林雪|你好\n@chat:路人|我|另一个人的秘密'},
    {mes:'@moment:林雪|昨天|日出\n@image:朋友圈|林雪|-|海岸\n@moment:我|今天|出发\n@image:朋友圈|我|-|车站'},
    {mes:'@phone:未接来电|林雪|08:30|-\n@rtc:视频|已挂断|林雪|02:36|-|-'},
    {mes:'@contact:林雪|假的|-|-|-|-',is_user:true},
    {mes:'<think>\n@chat:林雪|林雪|隐藏内容\n</think>\n```\n@chat:林雪|林雪|示例\n```'},
    {mes:'@friend:林雪|被删除|-|-\n@chat:林雪|林雪|改天见'},
  ];
  const context=contextFor(chat);
  context.name1='阿林';
  context.extensionSettings.dialogue_renderer={recentAiCount:1,socialEnabled:false};
  const content=addMessage(f.document,chat.length-1,chat.at(-1).mes);
  const names=[];
  const controller=new DialogueController({getContext:()=>context,document:f.document,assets:f.assets,onAvatar:n=>names.push(n)});
  controller.reconcile();
  assert.match(content.querySelector('.bd-friend').textContent,/好友验证/);
  const open=()=>content.querySelector('.bd-chat-row .dc-msg-avatar').click();
  open();
  const dialog=f.document.querySelector('.bd-contact-dialog[open]');
  assert.match(dialog.textContent,/小雪被删除/);
  assert.match(dialog.textContent,/东京/);
  assert.equal([...dialog.querySelectorAll('.bd-person-line')].some(row=>row.textContent==='朋友圈'),false);
  for (const text of ['共同群聊','摄影社','日出','先走了','改天见','02:36','未接来电']) assert.ok(dialog.textContent.includes(text),text);
  assert.doesNotMatch(dialog.textContent,/另一个人的秘密|别的群|假的|隐藏内容|示例/);
  dialog.querySelector('.dc-msg-avatar').click();
  assert.deepEqual(names,['林雪']);
  assert.ok(!dialog.isConnected);
  open();
  context.chatId='next';
  controller.reconcile();
  assert.equal(f.document.querySelector('dialog'),null);
  controller.dispose();
  f.dom.window.close();
});

test('chat variants, sticker fallback and retract notices remain part of the same thread', async () => {
  const f=fixture();
  const {MODULES}=await import("../src/modules.js?v=2.42.2");
  const sample=MODULES.find(m=>m.id==='chat').sample;
  f.assets.db={getBlobUrl: async (_,name)=>name==='猫咪'?'/cat.gif':null};
  const content=addMessage(f.document,0,sample+'\n@sticker:摄影社|我|猫咪\n@sticker:摄影社|陈砚|未找到');
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets,{userName:'林遥'});
  await tick();
  assert.equal(content.querySelectorAll('.bd-chat').length,1);
  assert.equal(content.querySelectorAll('.bd-chat-notice').length,3);
  assert.equal(content.querySelectorAll('.bd-envelope').length,2);
  assert.equal(content.querySelector('.bd-chat-row[data-kind=reply]').dataset.own,'true');
  assert.ok(content.querySelector('.bd-citation'));
  assert.ok(content.querySelector('[data-kind=call]'));
  assert.match(content.querySelector('.bd-chat-text').textContent,/😋$/);
  assert.equal(content.querySelector('.bd-emoji').textContent,'🤭');
  assert.ok(content.querySelector('img[src="/cat.gif"]'));
  assert.match(content.textContent,/\[表情\] 未找到/);
  const voice=content.querySelector('details.bd-voice');
  voice.querySelector('summary').click();
  assert.ok(voice.open);
  view.updateAssets(); await tick();
  assert.ok(voice.open);
  view.dispose();assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('single native emoji use a large bubble-free style, including flags, skin tones and joined emoji', () => {
  const f=fixture();
  const standalone=['🤭','❤️','👩🏽‍💻','👨‍👩‍👧‍👦','👍🏼','🇨🇳','1️⃣','🏳️‍🌈'];
  const normal=['到了😊','😊😊','微笑','[微笑]','1','#','*','™','😂！'];
  const content=addMessage(f.document,0,[...standalone,...normal].map(s=>'@chat:群|我|'+s).join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets);
  const texts=selector=>[...content.querySelectorAll(selector)].map(node=>node.textContent);
  assert.deepEqual(texts('.bd-chat-text.bd-emoji'),standalone);
  assert.deepEqual(texts('.bd-chat-text:not(.bd-emoji)'),normal);
  assert.equal(content.querySelector('.bd-chat-text img'),null);
  view.dispose();
  assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('emoji preserve quoted replies, rich text and host markup without interpreting bracket names', () => {
  const f=fixture();
  const content=addMessage(f.document,0,[
    '旁白[微笑]','@say:林雪|惊讶|你好😊',
    '@chat:摄影社|林雪|到了**😊**[捂脸]',
    '@chat:摄影社|林雪|<a href="/docs">🤭</a>',
    '@reply:摄影社|我|到了[捂脸]😊|👍🏽',
    '@reply:摄影社|我|🤭|好🤭！',
  ].join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets);
  const bubbles=content.querySelectorAll('.bd-chat-text');
  assert.equal(bubbles.length,4);
  assert.equal(content.querySelectorAll('.bd-emoji').length,1);
  assert.equal(bubbles[0].querySelector('strong').textContent,'😊');
  assert.equal(bubbles[0].textContent,'到了😊[捂脸]');
  assert.equal(bubbles[1].querySelector('a').textContent,'🤭');
  assert.ok(bubbles[2].classList.contains('bd-emoji'));
  assert.equal(bubbles[2].nextElementSibling.textContent,'到了[捂脸]😊');
  assert.equal(bubbles[3].textContent,'好🤭！');
  assert.equal(bubbles[3].nextElementSibling.textContent,'🤭');
  assert.ok(content.textContent.includes('你好😊'));
  view.dispose();
  assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('named custom stickers still load and revert to text on deletion', async () => {
  const f=fixture();
  let url='/mine.webp';
  f.assets.db={getBlobUrl:async()=>url};
  const content=addMessage(f.document,0,'@sticker:摄影社|我|偷笑');
  const view=decorateMessage(content,f.assets);
  await tick();
  const bubble=content.querySelector('.bd-chat-text');
  assert.equal(bubble.querySelector('img').getAttribute('src'),'/mine.webp');
  url=null;
  view.updateAssets(); await tick();
  assert.equal(bubble.querySelector('img'),null);
  assert.equal(bubble.textContent,'[表情] 偷笑');
  view.dispose();
  f.dom.window.close();
});

test('all 96 puppy stickers use fixed unique URLs and restore their original text', () => {
  const f=fixture();
  const items=PUPPY_GROUPS.flatMap(group=>group.items);
  assert.deepEqual(PUPPY_GROUPS.map(group=>group.items.length),[24,24,24,24]);
  assert.equal(new Set(items.map(item=>item.url)).size,96);
  assert.equal(new Set(items.map(item=>item.action)).size,96);
  const lines=items.map(item=>'@sticker:摄影社|我|线条小狗:'+item.action);
  const content=addMessage(f.document,0,lines.join('\n'));
  const original=content.innerHTML;
  const view=decorateMessage(content,f.assets);
  const images=content.querySelectorAll('.bd-sticker-image');
  assert.equal(images.length,96);
  for (const [i,img] of images.entries()) {
    assert.equal(img.src,items[i].url);
    assert.match(img.src,/^https:\/\/cdn2?\.cdnstep\.com\/[a-zA-Z0-9]{20}\/\d+-1\.thumb128\.png$/);
    assert.equal(img.crossOrigin,'anonymous');
    assert.equal(img.referrerPolicy,'no-referrer');
    assert.ok(img.alt.endsWith(items[i].action));
  }
  view.updateAssets();
  assert.equal(content.querySelector('.bd-puppy'),images[0]);
  images[0].dispatchEvent(new f.dom.window.Event('error'));
  assert.equal(content.querySelector('.bd-chat-text').textContent,'[线条小狗·开心]');
  view.dispose();
  assert.equal(content.innerHTML,original);
  f.dom.window.close();
});

test('puppy pack selection stays consistent in all sixteen combinations and respects prior opt-outs',()=>{
  const optedOut=readSettings({puppyDailyEnabled:false,puppySocialEnabled:false});
  assert.equal(stickerPrompt(optedOut,[]),'');
  const migrated=readSettings({puppyDailyEnabled:false,puppySocialEnabled:true});
  assert.equal(migrated.puppyDailyEnabled,false);
  assert.equal(migrated.puppyReactionEnabled,true);
  assert.equal(migrated.puppyCompanyEnabled,true);
  for (let bits=0;bits<(1<<PUPPY_GROUPS.length);bits++) {
    const flags=Object.fromEntries(PUPPY_GROUPS.map(({key},i)=>[key,!!(bits & (1<<i))]));
    const settings=readSettings(flags);
    const prompt=stickerPrompt(settings,[]);
    const actions=prompt ? prompt.split('动作选一项：')[1].split(' ') : [];
    for (const {key,items} of PUPPY_GROUPS) {
      for (const item of items) {
        assert.equal(actions.includes(item.action),flags[key],item.action);
        assert.equal(findPuppy(settings,item.action),flags[key] ? item : undefined);
      }
    }
  }
});

test('disabled, unknown and uploaded stickers stay separate from the puppy catalogue', async () => {
  const f=fixture();
  const requested=[];
  f.assets.db={getBlobUrl:async (_,name)=>{requested.push(name);return '/custom.gif';}};
  const content=addMessage(f.document,0,[
    '@sticker:群|我|线条小狗:开心','@sticker:群|我|线条小狗：抱抱',
    '@sticker:群|我|线条小狗:https://example.org/user.png','@sticker:群|我|抱抱',
    '@chat:群|我|🤭',
  ].join('\n'));
  const view=decorateMessage(content,f.assets,{puppyDailyEnabled:false});
  await tick();
  const bubbles=content.querySelectorAll('.bd-chat-text');
  assert.equal(bubbles[0].textContent,'[线条小狗·开心]');
  assert.equal(bubbles[1].querySelector('.bd-puppy').alt,'线条小狗·抱抱');
  assert.equal(bubbles[2].querySelector('img'),null);
  assert.deepEqual(requested,['抱抱']);
  assert.equal(bubbles[3].querySelector('img').getAttribute('src'),'/custom.gif');
  assert.equal(bubbles[4].textContent,'🤭');
  view.dispose();
  f.dom.window.close();
});

test('image descriptions attach to feeds and news across paragraphs, preserve reactions, receipts and standalone art',()=>{
  const f=fixture();
  const msg=addMessage(f.document,0,[
    '@moment:林雪|昨天|下雪了！','','@image:-|下雪的**公园**','@image:陈砚|穿蓝衣服的陈砚',
    '@like:夏树','@comment:夏树|-|好美！',
    '@post:社区|我|me|刚刚|早安','@image:-|花园','@stats:1|2|3|4',
    '@news:校报|今天|校园新闻|春游开始了。','@image:阿言|阿言在合唱','@newscomment:小苏|2|好耶',
    '第二天，阳光明媚。','@image:-|山谷','@chat:摄影社|小苏|发来看看','@image:摄影社|我|小林|小林在山顶拍照','@receipt:摄影社|已读',
  ].join('\n'));
  const raw=msg.innerHTML;
  const view=decorateMessage(msg,f.assets,{userName:'王五'});
  assert.deepEqual(view.diagnostics,[]);
  assert.equal(msg.querySelectorAll('.bd-story-image').length,6);
  assert.equal(msg.querySelectorAll('.bd-moment .bd-story-image').length,2);
  assert.equal(msg.querySelector('.bd-moment .bd-story-image strong').textContent,'公园');
  assert.equal(msg.querySelector('.bd-moment .bd-post-time').previousElementSibling.querySelector('.bd-photo-text').textContent,'穿蓝衣服的陈砚');
  assert.ok(msg.querySelector('.bd-moment .bd-likes + .bd-comment'));
  assert.ok(msg.querySelector('.bd-post .bd-story-image + .bd-reactions .bd-post-stats'));
  assert.ok(msg.querySelector('.bd-news .bd-story-image + .bd-news-replies .bd-news-comment'));
  assert.equal(msg.querySelector('.bd-segment > .bd-story-image').textContent,'山谷');
  assert.equal(msg.querySelector('.bd-chat [data-kind=image][data-own=true] .bd-receipt').textContent,'已读');
  assert.equal(msg.querySelectorAll('.bd-chat').length,1);
  assert.equal(msg.querySelector('.bd-image-action'),null);
  view.dispose();
  assert.equal(msg.innerHTML,raw);
  const noChat=decorateMessage(msg,f.assets,{onlineEnabled:false});
  assert.equal(msg.querySelectorAll('.bd-story-image').length,5);
  noChat.dispose();
  f.dom.window.close();
});

test('long-form feed photos preserve stored image keys and keep interactions with the matching author',()=>{
  const f=fixture();
  const msg=addMessage(f.document,0,[
    '@moment:林雪|现在|早餐','','@image:朋友圈|林雪|-|热粥 @frame:square @rating:sfw','',
    '@like:夏树','@comment:夏树|-|好香','@comment:林雪|夏树|来吃吧',
    '@post:社区|我|me|刚刚|出门','@image:社区|小陈|-|花园','@stats:1|2|3|4',
  ].join('\n'));
  const raw=msg.innerHTML;
  for (const onlineEnabled of [true,false]) {
    const calls=[];
    const imageService={config:{mode:'manual'},picture(scope,entry){
      calls.push([entry.room,entry.name,entry.participants,entry.text,entry.frame,entry.rating]);
      return {load:async()=>null};
    }};
    const view=decorateMessage(msg,f.assets,{onlineEnabled,userName:'小陈',imageService});
    assert.deepEqual(view.diagnostics,[]);
    assert.deepEqual(calls,[['朋友圈','林雪',[],'热粥','square','sfw'],['社区','小陈',[],'花园',undefined,undefined]]);
    assert.equal(msg.querySelector('.bd-chat'),null);
    assert.ok(msg.querySelector('.bd-moment .bd-story-image + .bd-post-time + .bd-reactions .bd-likes'));
    assert.equal(msg.querySelectorAll('.bd-moment .bd-comment').length,2);
    assert.ok(msg.querySelector('.bd-post .bd-story-image + .bd-reactions .bd-post-stats'));
    assert.doesNotMatch(msg.textContent,/@like:|@comment:|@stats:/);
    view.dispose();
    assert.equal(msg.innerHTML,raw);
  }
  f.dom.window.close();
});

test('a different sender, different room or intervening narrative keeps a chat image separate',()=>{
  const f=fixture();
  const msg=addMessage(f.document,0,[
    '@moment:林雪|现在|早餐','@image:朋友圈|小陈|-|车站',
    '@moment:林雪|现在|午餐','@image:同学群|林雪|-|春游',
    '@moment:林雪|现在|晚餐','她打开群聊。','@image:朋友圈|林雪|-|夜景','@receipt:朋友圈|已读',
  ].join('\n'));
  const view=decorateMessage(msg,f.assets);
  assert.deepEqual(view.diagnostics,[]);
  assert.equal(msg.querySelectorAll('.bd-chat .bd-story-image').length,3);
  assert.equal(msg.querySelector('.bd-moment .bd-story-image'),null);
  assert.equal(msg.querySelector('.bd-receipt').textContent,'已读');
  view.dispose();
  f.dom.window.close();
});

test('NAI inline tags stay attached to the right image without appearing in story, social or chat captions',()=>{
  const f=fixture();
  const content=addMessage(f.document,0,['@image:-|清晨海岸 @nai:scenery, sea',
    '@moment:小雨|刚刚|出门了','@image:甲|街拍 @nai:1girl, street;woman, black hair',
    '@like:小雨','@image:群聊|乙|甲、乙|**午后** @nai:2girls;red hair;blue hair'].join('\n'));
  const calls=[];
  const service={config:{mode:'manual'},picture(scope,entry){
    calls.push(entry);return {load:async()=>null};
  }};
  const view=decorateMessage(content,f.assets,{imageService:service});
  assert.equal(view.diagnostics.length,0);
  assert.deepEqual(calls.map(item=>item.naiTags),[['scenery, sea'],['1girl, street','woman, black hair'],['2girls','red hair','blue hair']]);
  assert.deepEqual([...content.querySelectorAll('.bd-photo-text')].map(el=>el.textContent),['清晨海岸','街拍','午后']);
  assert.doesNotMatch(content.textContent,/nai:|scenery|black hair/);
  view.dispose();
  assert.match(content.textContent,/@nai:/);
  f.dom.window.close();
});
