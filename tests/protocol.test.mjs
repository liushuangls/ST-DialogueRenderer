import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDialogueLine, buildDefaultPrompt, buildInjectionPrompt, ONLINE_CHAT_PROMPT } from "../src/protocol.js?v=2.43.1";
import { conversationNames, updateAliases } from "../src/role-rules.js?v=2.43.1";
import { MODULES, moduleFor } from "../src/modules.js?v=2.43.1";
import { findProfile, profileKey } from "../src/social-profile.js?v=2.43.1";

test('all module previews use valid records from their own module, voice and scene inputs are checked', () => {
  for (const module of MODULES) {
    for (const line of [module.sample,...(module.examples || []).map(([,text])=>text)].join('\n').split('\n')) {
      const record = parseDialogueLine(line);
      assert.equal(record.kind,'dialogue',line);
      assert.equal(moduleFor(record.type),module);
      if (record.text) assert.equal(line.slice(record.start,record.end),record.text);
    }
  }
  assert.equal(parseDialogueLine('@scene:-|-|-|-').kind,'invalid');
  assert.equal(parseDialogueLine('@scene:下午|操场|多云').location,'操场');
  assert.equal(parseDialogueLine('@voice:群|小雪|0|你好').kind,'invalid');
  assert.equal(parseDialogueLine('@reply:群|阿言|小夏：早上好|A | B').text,'A | B');
});

test('trends and group polls distinguish missing numbers from zero and reject malformed records',()=>{
  assert.equal(parseDialogueLine('@trend:-|-|-|-|**夏天** | 归来').text,'**夏天** | 归来');
  for (const row of ['@trend:本地|0|热|-|日出','@trend:本地|1|假|-|日出','@trend:本地|1|热|-|-']) {
    assert.equal(parseDialogueLine(row).kind,'invalid');
  }
  const poll = choices => '@poll:摄影社|小林|去哪里？|' + choices;
  const mixed = parseDialogueLine(poll('甲 = 0；乙＝-;丙=8'));
  assert.deepEqual(mixed.choices,[{label:'甲',count:0},{label:'乙',count:null},{label:'丙',count:8}]);
  assert.equal(mixed.total,null);
  for (const options of ['甲=1','甲=1；=1','甲=1;乙=-2','甲=1;乙=1.2','甲=1;乙=','甲=2=3;乙=1','甲=9007199254740991;乙=1']) {
    assert.equal(parseDialogueLine(poll(options)).kind,'invalid',options);
    assert.equal(parseDialogueLine(poll(options),{incomplete:true}).kind,'incomplete',options);
  }
  const mes = ['@letter:夏树|我|-|你好','@note:-|等我','@memo:相机|-|胶卷','@trend:社区|3|新|-|海边',poll('甲=1；乙=0'),'@announce:摄影社|小叶|出发'].join('\n');
  assert.deepEqual(conversationNames({chat:[{mes}],name1:'小雨'}),['小雨','夏树','小林','小叶']);
});

test('profiles without a bio only use visible posts from the same platform and account',()=>{
  const line='@post:社区|小雪|@snow|刚刚|新帖🎉\\n第二行';
  const chat=[
    {mes:'@post:社区|小雪|SNOW|昨天|旧帖'},
    {mes:'@post:论坛|小雪|snow|今天|另一平台'},
    {mes:'@post:社区|小雪|other|今天|另一人'},
    {mes:'<think>\n@post:社区|小雪|snow|今天|思考\n</think>'},
    {mes:'@post:社区|小雪|snow|今天|提示',is_user:true},
    {mes:line},
  ];
  assert.equal(findProfile({chat},parseDialogueLine(line)),[
    '@profile:社区|小雪|@snow|-|-|-|-|-','@profileitem:帖子|刚刚|新帖🎉\\n第二行','@profileitem:帖子|昨天|旧帖',
  ].join('\n'));
  const anonymous='@post:社区|小雪|-|今天|无账号';
  chat.push({mes:anonymous});
  assert.equal(findProfile({chat},parseDialogueLine(anonymous)),'@profile:社区|小雪|-|-|-|-|-|-\n@profileitem:帖子|今天|无账号');
});

test('profile lookup is limited to the current story, platform and account and uses the newest matching swipe',()=>{
  const author={platform:'社区',name:'小雪',handle:'@SNOW'};
  const entry='@profile:社区|小雪|snow|0|29|3|-|简介';
  const chat=[
    {mes:entry+'旧版本'},
    {mes:entry+'\n@account:认证|私密|已关注|东京|去年\n@profileitem:置顶|昨日|置顶内容\n其它叙述\n@profileitem:喜欢|-|孤立'},
    {mes:'@post:社区|小雪|@snow|昨天|第一条\n@post:社区|小雪|snow|刚刚|第二条'},
    {mes:entry.replace('社区','论坛')+'另一平台'},
    {mes:entry.replace('snow','snow2')+'另一人'},
    {mes:'<think>\n'+entry+'思考\n</think>\n```\n'+entry+'示例\n```'},
    {mes:entry+'我的提示',is_user:true},
    {mes:entry+'系统',is_system:true},
  ];
  const lines=findProfile({chat},author);
  assert.equal(lines,entry+'\n@account:认证|私密|已关注|东京|去年\n@profileitem:置顶|昨日|置顶内容\n@profileitem:帖子|刚刚|第二条\n@profileitem:帖子|昨天|第一条');
  assert.equal(findProfile({chat},{...author,handle:'-'}),null);
  assert.equal(findProfile({chat:[]},author),null);
  const withIdentity=entry+'\n@account:摄影师|公开|已关注|-|-\n@profileitem:置顶|-|海报';
  assert.equal(findProfile({chat:[{mes:withIdentity}]},author),withIdentity);
  assert.equal(findProfile({chat:[{mes:entry}]},{...author,handle:'-'}),entry);
  const namesakes=[{mes:entry.replace('snow','-')},{mes:'@post:社区|小雪|othersnow|-|同名'}];
  assert.equal(findProfile({chat:namesakes},author),null);
  assert.notEqual(profileKey('a',author),profileKey('b',author));
  assert.equal(profileKey('a',author),profileKey('a',{...author,handle:'snow'}));
  assert.notEqual(profileKey('a',author),profileKey('a',{...author,platform:'摄影社'}));
  assert.match(parseDialogueLine('@profileitem:评论|昨天|消息').reason,/栏目/);
  assert.match(parseDialogueLine('@account:认证|保密|-|-|-').reason,/可见性/);
  assert.equal(parseDialogueLine('@profile:站点|小林|',{incomplete:true}).kind,'incomplete');
});

test('social media uses a platform field and a dedicated post reply format',()=>{
  const social=moduleFor('post');
  assert.equal(social.name,'社交媒体');
  assert.doesNotMatch([social.hint,social.prompt,social.sample].join('\n'),/\bX\b|Twitter|推特|@xreply/i);
  assert.equal(moduleFor('postreply'),social);
  assert.equal(moduleFor('reply').id,'chat');
  assert.equal(moduleFor('comment').id,'moment');
  assert.equal(parseDialogueLine('@xreply:小雪|snow|你好').kind,'text');
  assert.equal(parseDialogueLine('@post:小雪|snow|刚刚|旧格式').kind,'invalid');
  const mes='@post:读书社区|小雪|snow|刚刚|读完了\n@postreply:小林|-|借我看看';
  assert.deepEqual(conversationNames({chat:[{mes}]}),['小雪','小林']);
});

test('news and mail use distinct labels and never add sources, numbers or email addresses as avatars',()=>{
  assert.match(parseDialogueLine('@email:小林|我|昨天||正文').reason,/主题/);
  assert.match(parseDialogueLine('@sms:|我|今天|你好').reason,/发件人/);
  assert.match(parseDialogueLine('@news:编辑部|-|-|正文').reason,/标题/);
  assert.match(parseDialogueLine('@newscomment:林雪|2|-').reason,/评论/);
  assert.equal(parseDialogueLine('@email:我|林雪|',{incomplete:true}).kind,'incomplete');
  assert.equal(moduleFor('sms'),moduleFor('email'));
  assert.equal(moduleFor('news'),moduleFor('newscomment'));
  assert.doesNotMatch(ONLINE_CHAT_PROMPT,/短信|@email|@sms/);
  const mes='@sms:12345|我|-|收到\n@email:abc@example.org|我|-|主题|内容\n@news:本地报纸|-|标题|天气\n@newscomment:小叶|3|好消息';
  assert.deepEqual(conversationNames({chat:[{mes}]}),['小叶']);
});

test('phone states and notification fields validate without treating apps as contacts',()=>{
  const phone = state => parseDialogueLine('@phone:'+state+'|林雪|18:30|-');
  for (const state of ['来电','未接来电','拨出','通话中','已拒接','已取消','通话结束']) {
    assert.equal(phone(state).state,state);
  }
  assert.equal(phone('未接').state,'未接来电');
  assert.equal(phone('已挂断').state,'通话结束');
  assert.match(phone('不明').reason,/通话状态/);
  assert.match(parseDialogueLine('@phone:来电||此刻|-').reason,/联系人/);
  assert.match(parseDialogueLine('@notify:微信|-||你好').reason,/标题/);
  assert.match(parseDialogueLine('@notify:天气|-|提醒').reason,/应用\|时间\|标题\|正文/);
  assert.equal(parseDialogueLine('@phone:来电|小雪|',{incomplete:true}).kind,'incomplete');
  const mes='@notify:微信|21:00|摄影社|出发\n@phone:来电|林雪|21:02|-';
  assert.deepEqual(conversationNames({chat:[{mes}]}),['林雪']);
});

test('card titles on plain narration are not speakers, explicit names and group senders still count', () => {
  const context = {name1:'小夏',name2:'长夜故事',chat:[
    {name:'长夜故事',mes:'天色已经暗了下来。'},
    {name:'长夜故事',mes:'@scene:傍晚|车站|晴'},
    {is_user:true,mes:'你好'},
    {name:'长夜故事',mes:'@say:小林|微笑|欢迎回来'},
  ]};
  assert.deepEqual(conversationNames(context),['小林','小夏']);
  assert.deepEqual(conversationNames({...context,groupId:0,chat:[{name:'阿言',mes:'晚上好'}]}),['阿言']);
  assert.deepEqual(conversationNames({...context,name2:'小林'}),['小林','小夏']);
});

test('discovery ignores unrelated markup and aliases reject overlapping assignments', () => {
  const names = conversationNames({name1:'小夏',chat:[
    {mes:'@say:系统|高兴|不计',is_system:true},
    {mes:'<think_nya>\n@say:占位符|开心|不计\n</think_nya>\n```\n@chat:群|代码|不计\n```\n@chat:群|林雪|你好\n@comment:我|阿言|好的'},
    {mes:'@say:林雪|平静|再见'},
  ]});
  assert.deepEqual(names,['林雪','小夏','阿言']);
  const rule=updateAliases({},'林雪','小雪、阿雪，阿雪');
  assert.deepEqual(rule.aliases[0].aliases,['小雪','阿雪']);
  assert.throws(()=>updateAliases(rule,'阿言','小雪'),/已属于/);
  assert.throws(()=>updateAliases(rule,'林雪','小夏',['小夏']),/已属于/);
  assert.deepEqual(updateAliases(rule,'林雪','').aliases,[]);
});

test('compact dialogue and legacy emotion fields preserve text and Markdown offsets', () => {
  for (const type of ['say','think']) {
    const body = '**他** 说 A ｜ B。';
    for (const middle of ['', '欲言又止|', 'quietly|']) {
      const row = '  @'+type+': 小雨 | '+middle+'  '+body+'  ';
      const parsed = parseDialogueLine(row);
      assert.equal(parsed.name,'小雨');
      assert.equal(parsed.text,body);
      assert.equal(parsed.type,type);
      assert.equal(row.slice(parsed.start,parsed.end),body);
      assert.ok(!('mood' in parsed));
    }
  }
  assert.equal(parseDialogueLine('@think:小雨|平静').text,'平静');
  const line = '  @say: Alice | 平静 |  _请按 [Enter]_ 或选择 A | B。  ';
  const parsed = parseDialogueLine(line);
  assert.equal(parsed.kind, 'dialogue'); assert.equal(parsed.type, 'say');
  assert.equal(parsed.name, 'Alice'); assert.ok(!('mood' in parsed));
  assert.equal(parsed.text, '_请按 [Enter]_ 或选择 A | B。');
  assert.equal(line.slice(parsed.start, parsed.end), parsed.text);
  assert.equal(parseDialogueLine('@think:Alice|欲言又止|没有星号也明确是心理活动').type, 'think');
  assert.equal(parseDialogueLine('@say:Alice|平静|*这仍是台词*').type, 'say');
  assert.equal(parseDialogueLine('普通正文').kind, 'text');
  assert.equal(parseDialogueLine('@bubble:Alice|平静|[旧协议]').kind, 'text');
});

test('malformed protocol fields fail with specific reasons and unfinished tails remain pending', () => {
  for (const [line, reason] of [
    ['@say：Alice|平静|内容', /英文冒号/], ['@say:Alice', /正文/], ['@think:Alice|  ', /正文不能为空/],
    ['@say:|平静|内容', /姓名不能为空/], ['@say:Alice||内容', /情绪不能为空/],
    ['@think:Alice|平静| ', /正文不能为空/], ['@say:旁白|平静|环境', /普通段落/],
    ['@say:A|平静|第一行\n第二行', /独占一行/],
  ]) {
    const result = parseDialogueLine(line);
    assert.equal(result.kind, 'invalid'); assert.match(result.reason, reason);
  }
  assert.equal(parseDialogueLine('@think:Alice|', { incomplete: true }).kind, 'incomplete');
});

test('online chat distinguishes conversation and sender, leaving message text intact', () => {
  const line = '  @chat: 周末摄影群 | 林雪 |  选 **A** | B？  ';
  const parsed = parseDialogueLine(line);
  assert.equal(parsed.type, 'chat');
  assert.equal(parsed.room, '周末摄影群');
  assert.equal(parsed.name, '林雪');
  assert.equal(line.slice(parsed.start, parsed.end), '选 **A** | B？');
  assert.equal(parsed.text, '选 **A** | B？');
  assert.equal(parseDialogueLine('正文 @chat:工作室|小林|好').kind, 'text');
  for (const line of ['@chat: |阿雪|消息', '@chat:群||消息', '@chat:群|小雪| ', '@chat:群|小雪', '@chat：群|小雪|好']) {
    assert.equal(parseDialogueLine(line).kind, 'invalid');
    assert.equal(parseDialogueLine(line, {incomplete:true}).kind, 'incomplete');
  }
  assert.doesNotMatch(buildDefaultPrompt(), /@chat/);
  for (const line of ONLINE_CHAT_PROMPT.split('\n').filter(line => line.startsWith('@'))) {
    const record=parseDialogueLine(line);
    assert.equal(moduleFor(record.type).id,'chat');
    if (['friend','contact'].includes(record.type)) assert.ok(record.name);
    else assert.ok(record.room);
  }
});

test('chat attachments, contacts and call screens have explicit validated fields',()=>{
  const forward=parseDialogueLine('@forward:群|林雪|消息|陈砚：八点：西门\\n夏树: **好的** | A');
  assert.deepEqual(forward.messages,[{name:'陈砚',text:'八点：西门'},{name:'夏树',text:'**好的** | A'}]);
  for (const line of ['@forward:群|甲|记录|没有姓名','@receipt:群|正在录音','@typing:群|我|已读','@photo:群|甲|-',
    '@location:群|甲|-|1km|-','@friend:甲|同意|-|-','@contact:-|-|-|-|-|-','@rtc:文字|拨出|甲|-|-|-',
    '@rtc:视频|通话中|我|-|-|-','@rtc:语音|通话中|乙、、甲|-|-|-','@rtc:语音|未知|甲|-|-|-']) {
    assert.equal(parseDialogueLine(line).kind,'invalid',line);
    assert.equal(parseDialogueLine(line,{incomplete:true}).kind,'incomplete',line);
  }
  const mes='@rtc:视频|通话中|小雪、阿言,小雪|03:08|图书馆|出来吧。';
  assert.deepEqual(parseDialogueLine(mes).participants,['小雪','阿言']);
  assert.deepEqual(conversationNames({chat:[{mes}]}),['小雪','阿言']);
  assert.equal(moduleFor('rtc').id,'rtc');
  assert.equal(moduleFor('call').id,'chat');
  assert.equal(moduleFor('phone').id,'notify');
});

test('default joint and individual prompts only request name and content', () => {
  const prompt = buildDefaultPrompt();
  assert.ok(prompt.length < 600);
  assert.match(prompt, /不改变叙事视角/);
  assert.doesNotMatch(prompt, /\{\{(?:user|char)\}\}/i);
  for (const text of [prompt,...MODULES.filter(m=>['say','think'].includes(m.id)).map(m=>m.prompt)]) {
    assert.doesNotMatch(text,/情绪|语气|差分|全角|竖线/);
    for (const line of text.split('\n').filter(l=>l.startsWith('@'))) assert.equal(line.split('|').length,2);
  }
  assert.doesNotMatch(prompt, /now_plot|<content>|@bubble|最高优先级|Markdown 只负责|代码围栏|完整 HTML/);
  assert.equal(prompt.includes('心花怒放'), false);
  for (const line of prompt.split('\n').filter(line => line.startsWith('@'))) assert.equal(parseDialogueLine(line).kind, 'dialogue');
});

test('retired settings cannot break injection and only the unedited old default is upgraded', async () => {
  const prior = `[对话显示格式]
不改变叙事视角、人设和剧情，不替用户发言或编造心声。叙述、动作、环境写普通段落。
@say:姓名|情绪|角色直接说出口的话
@think:姓名|情绪|角色未说出口的想法
每条独占一行，用半角 : 和 |，不套方括号或星号。姓名沿用文中称呼，前后一致，用户用设定名，勿照抄占位符。
情绪必填，简短贴切，如开心、愤怒、难过、焦虑、平静、害羞、厌恶、喜欢、惊讶、疑惑、害怕、认真、疲惫、得意，也可使用更合适的描述。
示例：
她轻轻点头。
@say:林雪|温和|先坐吧。
@think:林雪|担忧|他脸色不太好。`;
  const load=prompt_template=>buildInjectionPrompt({getAllConfig:async()=>({prompt_template})});
  const compact = `[对话显示格式]
不改变叙事视角、人设和剧情，不替用户发言或编造心声。叙述、动作、环境写普通段落。
@say:姓名|角色直接说出口的话
@think:姓名|角色未说出口的想法
每条独占一行，用半角 : 和 |，正文中的竖线写成全角「｜」，不套方括号或星号。姓名沿用文中称呼，前后一致，用户用设定名，勿照抄占位符。
示例：
她轻轻点头。
@say:林雪|先坐吧。
@think:林雪|他脸色不太好。`;
  for (const saved of [prior,compact]) {
    assert.equal(await load(saved),buildDefaultPrompt());
    assert.equal(await load(saved+'!'),saved+'!');
  }
  assert.equal(await buildInjectionPrompt({ getAllConfig: async () => ({ mood_config: '{invalid' }) }),buildDefaultPrompt());
  await assert.rejects(buildInjectionPrompt({ getAllConfig: async () => ({ prompt_template: 17 }) }), /必须是文本/);
});

test('saved full prompt is injected verbatim and defaults are used only before customization', async () => {
  assert.equal(await buildInjectionPrompt({ getAllConfig: async () => ({}) }), buildDefaultPrompt());
  const prompt = '  @say:姓名|情绪|正文\n用户角色用 {{user}}，请保持自然简短。\n';
  assert.equal(await buildInjectionPrompt({ getAllConfig: async () => ({
    prompt_template: prompt,
  }) }), prompt);
  for (const value of ['', '   ', null]) {
    await assert.rejects(buildInjectionPrompt({ getAllConfig: async () => ({ prompt_template: value }) }), /不能为空|必须是文本/);
  }
});

test('one image marker separates sender, cast and scenery, old photos remain readable',()=>{
  const portrait = parseDialogueLine('@image:摄影社|我|小林、阿雪，小林|在咖啡店合照 | 胶片');
  assert.equal(portrait.room,'摄影社');
  assert.equal(portrait.name,'我');
  assert.deepEqual(portrait.participants,['小林','阿雪']);
  assert.equal(portrait.text,'在咖啡店合照 | 胶片');
  assert.deepEqual(parseDialogueLine('@image:-|风景').participants,[]);
  assert.deepEqual(parseDialogueLine('@image:阿雪|独照').participants,['阿雪']);
  const old = parseDialogueLine('@photo:摄影社|我|猫 | 凳子');
  assert.equal(old.type,'image');
  assert.equal(old.text,'猫 | 凳子');
  assert.deepEqual(old.participants,[]);
  assert.deepEqual(conversationNames({chat:[{mes:'@image:摄影社|我|小林、阿雪|在咖啡店合照'}],name1:'我本人'}),['小林','阿雪','我本人']);
  for (const line of ['@image:|-','@image:甲、-|合照','@image:甲、|合照','@image:-|-','@image:群|-|-|风景','@image:群|甲|风景']) {
    assert.equal(parseDialogueLine(line).kind,'invalid',line);
    assert.equal(parseDialogueLine(line,{incomplete:true}).kind,'incomplete');
  }
});
