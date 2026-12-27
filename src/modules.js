export const IMAGE_PACING = {
  low:{
    label:'少',hint:'只画关键转折和特别值得定格的瞬间。',
    prompt:'克制配图。仅在剧情出现关键转折、重要人物首次亮相或关系发生明显变化时写 @image。日常动作、普通交谈和一般转场用文字带过。',
  },
  medium:{
    label:'中',hint:'优先画精彩互动、人物神态和有氛围的场景。',
    prompt:'遇到有表现力的瞬间就主动地配图，写 @image。优先画关键互动、场景变化和能展现人物魅力的日常神态。同一场景挑最有看点的瞬间，后续出现新的情绪转折或关键动作再配图。',
  },
  high:{
    label:'多',hint:'跟随剧情变化，动作和反应各有看点时分开画。',
    prompt:'沿剧情推进积极写 @image。人物登场、造型变化、关键动作、细腻的表情和氛围变化都值得画。同一场景里，动作和对方的反应各有看点时分别配图，例如递出礼物时微微发抖的手、对方拆开后忍不住的笑。',
  },
};

function attachmentRule({momentsEnabled=true,socialEnabled=true,newsEnabled=true}={}) {
  const feeds = [momentsEnabled && '朋友圈动态',socialEnabled && '帖子',newsEnabled && '新闻'].filter(Boolean);
  return feeds.length ? feeds.join('、')+'的配图紧跟原文，放在互动前。用两栏 @image:出镜角色|画面描述，无人出镜填 -，不加平台名、会话名或作者。' : '';
}

const imageMoments=(level='medium',settings)=>`根据配图节奏，从以下画面中挑选。
- 人物登场、造型变化、关键动作、情绪转折、重要互动。
- 能展现人物外貌、身材、气质、穿搭、神态和独特魅力的瞬间，包括日常中不经意流露的吸引力与反差感。
- 富有氛围感、视觉冲击力或情感张力的场景，以及具有剧情意义的环境和物品。

${IMAGE_PACING[level].prompt}短对白和平淡过渡可以不画。相似瞬间择优，不为换角度重复画，也不为配图改变剧情。优先遵循用户的配图要求。

每张图片独占一行，紧跟对应段落。${attachmentRule(settings)}`;

const naiGroups=`先写场景组，再按出镜顺序每人一组。英文分号只用于分组。标签用英文逗号分隔，词间用空格。画师串、画风、画质词和参数由模板提供。

首次出镜且没有档案的角色，根据角色卡与正文已知设定，在本次回复末尾另起一行写 @appearance:姓名|固定外貌英文标签。只填持久特征，如原作角色与作品名、发色、眼睛、体型和辨识特征。不猜未知细节，不写服装、表情或动作。没有可靠信息就省略。已有档案无需重复，除非设定明确永久改变。临时染发、变装等只写在本张图的人物组，覆盖对应特征。

- 按这一刻的重点选择一个景别和一个视角。情绪用 close-up，交谈用双人半身或越肩视角 over the shoulder，回眸可从斜后方拍，人物登场或展示穿搭可取七分身 cowboy shot。强调空间才用远景，展示步法、整套服装或全身动作时才用 full body。近景省略鞋袜等画外细节。连续配图随剧情换角度，避免反复侧拍或全身照。视线落在对手、物件或动作上，仅自拍或明确看镜头时用 looking at viewer。横构图用 @frame:landscape，竖构图用 @frame:portrait，方构图用 @frame:square。
- 场景组先用英文标签写人数、景别和视角，以句号结束。接着用 1 到 3 句自然英文写环境、光影和正在发生的动作。用左右位置或外观区分人物，写清谁看向哪里、谁拿着什么、手碰到哪里。只写画面里看得到的细节，保持同一瞬间。无人时出镜填 -，只写 no humans 开头的场景组。
- 只列实际出镜的人，从左到右用顿号分隔。人物组以 girl、boy 或 other 开头，用英文 Danbooru 标签写各自的位置、姿态、视线、表情、画内衣着和临时造型。固定外貌由档案补入。把关键动作和接触部位写回对应人物组，与英文叙述一致。递物时只给持有者写 holding，接物者还没碰到时写 reaching out。主动拥抱者写 source#hug，被拥抱者写 target#hug，互相拥抱都写 mutual#hug。
- 多人分开且站位明确时，每个人物组末尾加 pos:X/Y，填人物可见部分中心距左、距上的百分数（1到99的整数），例如左侧 pos:28/48、右侧 pos:72/52。与叙述、人物顺序保持一致。单人、拥抱、交叠或不确定时整张图省略定位。`;

function naiPrompt(level,settings) {
  return `[剧情图片 · NovelAI]
${imageMoments(level,settings)}
@image:出镜角色|中文图注 @frame:portrait @nai:场景提示词;人物标签
每张图用中文简述一个可见瞬间，图注后空格接画幅，再空格接 @nai:，整条写在同一行。${naiGroups}

示例（按剧情替换）
@image:林雪、陈砚|书店窗边，林雪笑着把书递给陈砚，他的指尖还差一点就碰到书脊。 @frame:landscape @nai:1girl, 1boy, upper body, two-shot, eye level. Soft light streams through the bookstore window. The woman on the left smiles at the man and offers him a book. He looks down at the book and reaches for it, his fingertips just short of the spine.;girl, standing, on the left, looking right, smiling, holding book, arm extended, white sweater, pos:30/48;boy, standing, on the right, looking down, reaching out, blue shirt, pos:70/52
@image:-|雨后，蓝伞靠在书店门边。 @frame:landscape @nai:no humans, wide shot, eye level. A blue umbrella leans against the bookstore door. Warm light reflects off the wet pavement.
@appearance:林雪|long hair, black hair, brown eyes
@appearance:陈砚|short hair, brown hair`;
}

export const NAI_IMAGE_PROMPT = {
  id:'imageNai', name:'NAI 剧情图片',
  chatPrompt:'仅私聊和群聊发图用四栏 @image:会话|发送者|出镜角色|中文图注 @frame:square @nai:场景提示词;人物标签。沿用剧情图片的场景和人物分组，发送者不一定出镜。',
  prompt:naiPrompt(),
};

const naiRatings=routes=>Object.keys(routes).filter(r=>routes[r].format==='novelai');

function routedPrompt(level,settings) {
  return `[剧情图片 · 逐张分类]
${imageMoments(level,settings)}
@image:出镜角色|中文画面描述 @frame:landscape @rating:sfw
只列画面中的人物，按从左到右用顿号分隔，无人填 -。中文描述独立写清画面主体、衣着、动作、视线、环境和光线。画幅选 portrait、square 或 landscape。
每张图只按本图可见内容如实分类，不为配图改变分类。同一回复可以混用。日常、风景等普通画面用 @rating:sfw，成人私密、裸露、性暗示或血腥等不宜公开展示的画面用 @rating:nsfw。分类放在画幅之后，每图只写一个。不确定时省略分类，留给用户手动选择。`;
}

export const ROUTED_IMAGE_PROMPT={
  id:'imageRouted',name:'分类配图',
  chatPrompt:'仅私聊和群聊发图用四栏 @image:会话|发送者|出镜角色|中文画面描述 @frame:square @rating:sfw，分类、画幅与追加提示词按剧情图片规则逐张选择。发送者不一定出镜。',
  prompt:routedPrompt(),
};

export function usesNai(config) {
  return config.routes ? Object.values(config.routes).some(route=>route.format==='novelai') : config.api?.format==='novelai';
}

export function routedInstructions(routes) {
  const nai=naiRatings(routes);
  if (!nai.length) return '';
  return '\n仅'+nai.map(r=>' @rating:'+r).join(' 和')+' 的图片在分类后同一行追加 @nai:场景提示词;人物标签。其他分类只用中文画面描述。\n'+naiGroups;
}

function generalPrompt(level,settings) {
  return `[剧情图片]
${imageMoments(level,settings)}
图注后用空格接画幅标记，按构图三选一：全身、穿搭用 @frame:portrait，特写、自拍用 @frame:square，多人互动、风景用 @frame:landscape。
@image:出镜角色|画面描述 @frame:landscape
出镜角色只填画面中实际出现且需要保持形象一致的人名，多人用顿号分隔，无人或仅展示物景填 -。

画面描述应独立、具体、具有视觉表现力。
- 定格一个明确瞬间，描述可见的外貌、服装、姿态、动作、表情、眼神及环境细节。
- 根据场景自然选择景别、视角、构图、光影和色调，突出画面主体与人物魅力。
- 多人同框时明确各自的位置、动作、视线及互动关系。
- 保持剧情中的人物造型、服装、时间和环境连续一致。
- 只描述画面可见内容，不写心理旁白、剧情解释、网址或生图参数。`;
}

export function imagePromptText(id,level,settings) {
  if (id===ROUTED_IMAGE_PROMPT.id) return routedPrompt(level,settings);
  if (id===NAI_IMAGE_PROMPT.id) return naiPrompt(level,settings);
  if (id==='image') return generalPrompt(level,settings);
  throw new Error('未知的配图提示词模板');
}

export function imagePrompt(config,level,settings) {
  let template=moduleFor('image');
  if (config.mode!=='off' && config.routes) template=ROUTED_IMAGE_PROMPT;
  else if (config.mode!=='off' && config.api?.format==='novelai') template=NAI_IMAGE_PROMPT;
  return {...template,prompt:imagePromptText(template.id,level,settings)};
}

export const MODULES = [
  { id:'say', key:'enabled', name:'普通对白', icon:'chat', hint:'说出口的台词与人物头像',
    sample:'@say:林雪|开心|你终于来了，快坐。', prompt:'[普通对白]\n说出口的台词独占一行，署实际称呼，情绪必填。叙述另起段落，不替用户发言。\n@say:姓名|情绪|台词' },
  { id:'think', key:'thoughtEnabled', name:'心理活动', icon:'thought', hint:'心声气泡与点击揭晓',
    sample:'@think:林雪|担忧|他好像有心事。', prompt:'[心理活动]\n角色未说出口的想法独占一行，署实际称呼，情绪必填。不编造用户想法。\n@think:姓名|情绪|心声' },
  { id:'chat', key:'onlineEnabled', name:'在线聊天', icon:'phone', hint:'私聊、群聊、联系人、图片与位置',
    previewLabel:'聊天',
    examples:[
      ['消息卡片',`@chat:林雪|我|到哪儿了？
@receipt:林雪|已读
@location:林雪|林雪|南岸书店|350 米|滨江路 18 号
@forward:林雪|林雪|摄影社的聊天记录|陈砚：我带了两卷胶片。\\n夏树：给我留一卷！\\n陈砚：好，老地方见。
@typing:林雪|林雪|正在输入`],
      ['好友',`@friend:林雪|收到申请|摄影社群聊|我是今早和你一起拍日出的林雪。
@contact:林雪|小雪|snow_07|东京|好友|人间值得，来日方长。
@chat:林雪|我|还在吗？
@receipt:林雪|被拒收`],
    ],
    sample:`@time:摄影社|昨天 22:30
@chat:摄影社|林雪|明天还去拍日出吗？😋
@reply:摄影社|我|林雪：明天还去拍日出吗？|去！六点见。
@voice:摄影社|陈砚|6|我开车去，你们在楼下等我就行。
@chat:摄影社|我|🤭
@pay:摄影社|我|32.00|早餐钱
@gift:摄影社|林雪|出发顺利！
@recall:摄影社|林雪
@notice:摄影社|林雪拍了拍陈砚
@poll:摄影社|林雪|明早在哪儿集合？|图书馆正门=6；东门车站=3；老钟楼=1
@announce:摄影社|陈砚|明早六点在图书馆正门集合，记得带学生证。
@call:摄影社|陈砚|通话时长 02:13`,
    prompt:`[在线聊天]
仅用于剧情中的即时通讯私聊和群聊，不重复写成台词。每条一行，同会话连写。会话填对方姓名或群名，姓名填发送者，用户可写“我”，不替用户发言。
按需选用，不编造时间或互动。原生 Emoji 可偶尔随文或单发，不写方括号表情名。语音中的 6 换成实际秒数（正整数）。
@chat:会话|姓名|消息
@reply:会话|姓名|引用原文|回复
@voice:会话|姓名|6|语音转写
@time:会话|时间
@recall:会话|撤回者
@notice:会话|群通知或拍一拍
@announce:群名|发布者|群公告正文
@poll:群名|发起人|问题|选项甲=3；选项乙=2
投票至少两项，用分号隔开，数字换成实际票数，未知填 -，勿代用户投票。
@pay:会话|姓名|金额|转账备注
@gift:会话|姓名|红包祝福
@call:会话|姓名|简短通话记录
位置、转发按需写。转发按“姓名：原话”用 \\n 分隔，距离或地址未知填 -。
@location:会话|姓名|地点|距离|地址
@forward:会话|姓名|标题|甲：原话\\n乙：原话
@receipt:会话|已读
回执仅紧跟对应消息，可换未读、已送达、发送失败、被拒收、需验证。
@typing:会话|姓名|正在输入
可换正在录音、输入中断。仅打开资料或好友状态变化时写以下行，未知填 -。
@contact:姓名|备注|账号|地区|关系|签名
@friend:姓名|收到申请|来源|验证消息
状态可换发出申请、已通过、已拒绝、已拉黑、被拉黑、已删除、被删除。` },
  { id:'image', key:'imagesEnabled', name:'剧情图片', icon:'image', hint:'聊天发图、动态配图与剧情插图',
    chatPrompt:'仅私聊和群聊发图用四栏 @image:会话|发送者|出镜角色|画面描述 @frame:square，按构图选择画幅，发送者不一定出镜。',
    previewLabel:'插图',
    sample:'@image:-|雨后的书店门口，蓝伞靠着木门，玻璃上挂着水珠。',
    examples:[['聊天','@image:摄影社|林雪|陈砚|陈砚站在书店窗前，举着刚买的画册。']],
    prompt:generalPrompt() },
  { id:'rtc', key:'callsEnabled', name:'语音与视频通话', icon:'video', hint:'来电、通话字幕与多人视频',
    previewLabel:'语音',
    sample:'@rtc:语音|通话中|林雪|03:26|-|你到家了没有？',
    examples:[
      ['视频','@rtc:视频|通话中|夏树|02:14|她在窗边坐下，把手机靠在书架上。|看见我了吗？'],
      ['多人','@rtc:视频|通话中|林雪、陈砚、夏树|05:38|-|林雪：明天六点，别睡过头啦。'],
      ['来电','@rtc:语音|来电|陈砚|21:06|-|-'],
    ],
    prompt:`[语音与视频通话]
仅在剧情展示实时通话界面时用，不重复写通知或记录。每次一行，语音可换视频，多人用顿号列出对方，不含我。状态可换来电、拨出、未接来电、已拒接、已取消、通话结束。未知填 -，勿替用户接听或说话。
@rtc:语音|通话中|对方姓名|时间或时长|画面描述|通话字幕` },
  { id:'notify', key:'notificationsEnabled', name:'手机通知', icon:'bell', hint:'锁屏通知、来电显示与未接来电',
    sample:`@notify:微信|21:36|林雪|我到楼下了，带了你爱喝的热可可。
@phone:来电|林雪|21:37|-
@phone:未接来电|陈砚|21:39|2 次`,
    prompt:`[手机通知]
仅在剧情出现手机推送或电话时使用，每条一行，不与聊天记录重复。未知时间或备注填 -。
@notify:应用|时间|标题|内容
@phone:来电|联系人|时间|备注
来电可换成未接来电、拨出、通话中、已拒接、已取消、通话结束。备注可填时长。` },
  { id:'sms', key:'mailEnabled', name:'短信与邮件', icon:'inbox', hint:'收发人、时间、邮件主题与正文',
    sample:`@sms:林雪|我|09:12|展览入选名单出来了，你快看邮箱！
@email:海岸美术馆|我|09:15|春季摄影展入选通知|恭喜你的作品《候船室》入选春季摄影展。\\n请在周五前回复邮件，确认照片的冲印尺寸。`,
    prompt:`[短信与邮件]
仅读到手机短信或电子邮件正文时用，不与通知、私聊重复。每条一行，正文用 \\n 换行，未知字段填 -。勿代用户发送。
@sms:发件人|收件人|时间|正文
@email:发件人|收件人|时间|主题|正文` },
  { id:'moment', key:'momentsEnabled', name:'朋友圈', icon:'friends', hint:'动态、点赞、评论与回复',
    sample:`@moment:林雪|12 分钟前|赶上了第一班船，也赶上了日出。☀️
@like:陈砚、夏树、我
@comment:夏树|-|这趟值得！
@comment:林雪|夏树|下次一起去呀。`,
    prompt:`[朋友圈]
有动态才逐行写，正文和评论内换行用 \\n。互动按需紧跟原动态。勿代用户发帖或互动。直接评论的回复对象填 -。
@moment:作者|时间|正文
@like:人名、人名
@comment:评论人|回复对象|内容` },
  { id:'scene', key:'sceneEnabled', name:'场景信息', icon:'scene', hint:'日期、时间、地点和天气',
    sample:'@scene:4 月 27 日 · 周日|16:30|东京 · 涩谷|小雨',
    prompt:`[场景信息]
仅开场或时间、地点变化时写一行，不重复。未知填 -，全未知则省略。
@scene:日期|时间|地点|天气` },
  { id:'post', key:'socialEnabled', name:'社交媒体', icon:'globe', hint:'个人主页、粉丝、帖子、引用与回复',
    sample:`@profile:光影社区|夏树|natsu|328|12.6万|206|87.3万|拍海，也拍回家路上的灯。周末在暗房里。
@account:认证|-|互相关注|东京|2023 年 5 月
@profileitem:置顶|4 月 22 日|这周六我在老码头办第一场摄影展，来找我拿一张明信片吧。
@profileitem:回复|昨天|回复林雪：底片洗出来了，明天带给你。
@profileitem:媒体|周日|摄影集《潮汐》 · 12 张照片
@profileitem:喜欢|上周|林雪：第一班船从雾里出来了。
@post:光影社区|夏树|natsu|刚刚|海上第一缕光。明天还想再去一次。 #周末摄影
@quote:林雪|linxue|凌晨五点的闹钟真的没白设。
@stats:8|12|246|3,120
@postreply:陈砚|chenyan|下次带上三脚架！`,
    prompt:`[社交媒体]
剧情中的社交平台，每条一行，内容中换行用 \\n。未知填 -，勿代用户发布或互动。仅查看主页时写资料，账号信息和条目按需紧跟主页。认证栏只填「认证」或 -，职业写入简介。公开可换成私密，关系如互相关注、关注了你、已拉黑。置顶可换成帖子、回复、媒体或喜欢。
@profile:平台|昵称|账号|关注数|粉丝数|作品数|获赞数|简介
@account:认证|公开|关注关系|所在地|加入时间
@profileitem:置顶|时间|内容
普通帖子单独写，引用、统计和回复按需紧跟原帖。
@post:平台|作者|账号|时间|正文
@quote:原作者|账号|引用内容
@stats:回复数|转发数|点赞数|浏览量
@postreply:姓名|账号|回复` },
  { id:'news', key:'newsEnabled', name:'新闻资讯', icon:'news', hint:'报道、来源、发布时间与热门评论',
    sample:`@news:海滨晚报|4 月 28 日 16:30|停航十年，南岸老码头周六迎来首班渡轮|本周六上午八点，首班渡轮将从南岸码头驶往灯塔岛。\\n候船室里还将展出市民拍摄的老码头照片。
@newscomment:沿岸散步|326|小时候每天坐这班船去上学。
@newscomment:夏树|48|周六去看看，顺便拍张新旧对比。`,
    prompt:`[新闻资讯]
仅展示剧情中的新闻报道。每条一行，正文用 \\n 换行。若有热评，逐条紧跟报道。来源、时间、点赞数未知填 -。
@news:来源|时间|标题|正文
@newscomment:昵称|点赞数|评论` },
  { id:'bank', key:'bankEnabled', name:'银行账户', icon:'bank', hint:'当前余额与近期重要收支',
    previewLabel:'带流水',
    sample:`@bank:林雪|星野银行|0628|CNY|15530
@txn:12月20日|摄影稿费|+3000
@txn:12月18日|购置相机|-5800
@txn:12月15日|房租|-4500
@txn:12月10日|工资到账|+12500`,
    examples:[['仅余额','@bank:林雪|星野银行|0628|CNY|28650']],
    prompt:`[银行账户]
仅在剧情需要查看账户时展示，每人一个账户，每条独占一行。
@bank:姓名|银行|0628|CNY|20000
@txn:12月20日|年终奖金|+5000
每次用 @bank 给出已含收支的当前余额。以剧情明确的金额为准，否则结合上次余额、人物身份、家庭经济状况和经过的时间推算。时间跳跃或久未出场时也考虑未写出的工资、投资收益、房租和日常开销。
示例数值按剧情替换，用户可写“我”，银行或四位尾号未知填 -，币种用三字母代码。可紧跟若干 @txn，按从新到旧列出时间、摘要、带正负号的金额。仅列近期重要收支，日常小额消费略过。` },
  { id:'trend', key:'trendsEnabled', name:'热搜榜', icon:'trend', hint:'平台、排名、热度与趋势标记',
    sample:`@trend:同城|1|爆|286 万|今晚有机会看到极光
@trend:同城|2|热|124 万|海边观景台延长开放
@trend:同城|3|新|86 万|末班轮渡加开两班
@trend:同城|4|↑|59 万|手机怎么拍夜空`,
    prompt:`[热搜榜]
仅展示剧情中的热搜，每个话题一行，同平台连写。1 换成实际排名，热可换成爆、新、↑、↓。平台、排名、标记或热度未知填 -。
@trend:平台|1|热|热度|话题` },
  { id:'letter', key:'lettersEnabled', name:'信件与纸条', icon:'mail', hint:'信纸、落款与手写便条',
    sample:`@letter:林雪|夏树|4 月 27 日|上次说的那卷胶片洗出来了。\\n我最喜欢那张拍糊的，你笑得特别开心。
@note:夏树|照片夹在书里，记得翻到第十七页。`,
    prompt:`[信件与纸条]
仅在读到信或纸条时选一种，独占一行，正文用 \\n 换行。称呼、署名和日期不详填 -，勿重复落款。
@letter:收件人|署名|日期|正文
@note:署名|正文` },
  { id:'memo', key:'memosEnabled', name:'备忘录与日记', icon:'book', hint:'备忘清单与日记内页',
    sample:`@memo:明早出门前|4 月 27 日 21:36|☑ 给相机充电\\n☐ 带上备用胶卷\\n☐ 去楼下买两份早餐
@diary:第一张合照|4 月 28 日 · 晴|快门一响，他刚好回头。\\n终于有了一张我们俩的合照。`,
    prompt:`[备忘录与日记]
仅展示剧情中的原文，每篇一行。标题、时间不详填 -。正文用 \\n 换行，待办可用 ☐ 或 ☑。勿编造用户日记。
@memo:标题|时间|正文
@diary:标题|日期|正文` },
];

// The last field consumes the rest of the line, including pipes in rich text.
export const FORMATS = {
  say: ['name','mood','text'], think:['name','mood','text'],
  chat:['room','name','text'], time:['room','text'], notice:['room','text'], recall:['room','name'],
  announce:['room','name','text'], poll:['room','name','question','choices'],
  reply:['room','name','quote','text'], voice:['room','name','seconds','text'],
  image:['participants','text'], location:['room','name','place','distance','text'], forward:['room','name','title','text'],
  receipt:['room','state'], typing:['room','name','state'],
  contact:['name','remark','handle','location','relation','text'], friend:['name','state','source','text'],
  rtc:['medium','state','participants','time','visual','text'],
  pay:['room','name','amount','text'], gift:['room','name','text'], call:['room','name','text'], sticker:['room','name','text'],
  notify:['app','time','title','text'], phone:['state','name','time','text'],
  sms:['sender','recipient','time','text'], email:['sender','recipient','time','title','text'],
  news:['source','time','title','text'], newscomment:['name','likes','text'],
  moment:['name','time','text'], like:['text'], comment:['name','target','text'],
  scene:['date','time','location','weather'],
  bank:['name','bank','tail','currency','amount'], txn:['time','summary','amount'],
  trend:['platform','rank','badge','heat','text'],
  letter:['target','name','date','text'], note:['name','text'],
  memo:['title','time','text'], diary:['title','date','text'],
  profile:['platform','name','handle','following','followers','works','likes','text'],
  account:['verified','privacy','relation','location','joined'], profileitem:['category','time','text'],
  post:['platform','name','handle','time','text'], quote:['name','handle','text'], stats:['replies','reposts','likes','views'], postreply:['name','handle','text'],
};
export const PARENT = { like:'moment', comment:'moment', quote:'post', stats:'post', postreply:'post', newscomment:'news',
  account:'profile', profileitem:'profile', txn:'bank' };
const VARIANTS = { phone:'notify', email:'sms', note:'letter', diary:'memo', profile:'post', contact:'chat', friend:'chat' };

export function moduleFor(type) {
  if (type === 'photo' || type === 'appearance') type = 'image';
  if (!Object.hasOwn(FORMATS,type)) return null;
  const owner = PARENT[type] || type;
  const id = FORMATS[type][0] === 'room' ? 'chat' : VARIANTS[owner] || owner;
  return MODULES.find(module => module.id === id);
}

export function moduleEnabled(settings, module) {
  if (settings.masterEnabled === false) return false;
  if (module.id === 'think') return settings.thoughtEnabled ?? settings.enabled ?? true;
  return settings[module.key] ?? true;
}

export const PROMPT_IDS = {
  say:'dialogue-renderer/protocol', think:'dialogue-renderer/thought', chat:'dialogue-renderer/online-chat',
  notify:'dialogue-renderer/phone-notifications', moment:'dialogue-renderer/moments', scene:'dialogue-renderer/scene', post:'dialogue-renderer/social',
  trend:'dialogue-renderer/trends', letter:'dialogue-renderer/letters', memo:'dialogue-renderer/memos',
  sms:'dialogue-renderer/mail', news:'dialogue-renderer/news',
  image:'dialogue-renderer/images', rtc:'dialogue-renderer/calls', bank:'dialogue-renderer/bank',
};

export function combinedPrompt(settings) {
  return settings.enabled && settings.thoughtEnabled && !settings.modulePrompts?.say && !settings.modulePrompts?.think;
}
