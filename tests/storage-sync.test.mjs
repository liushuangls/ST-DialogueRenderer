import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';

const version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

async function device(writer, files = new Map(), options = {}) {
  const storage = new Map();
  const timers = new Map();
  let timerId = 0;
  const context = vm.createContext({
    console, Blob, URL, TextEncoder, TextDecoder, IDBKeyRange, crypto: webcrypto, AbortController, atob,
    FileReader: class {
      readAsDataURL(blob) {
        blob.arrayBuffer().then(buffer => {
          this.result = 'data:' + blob.type + ';base64,' + Buffer.from(buffer).toString('base64');
          this.onload?.(); this.onloadend?.();
        }, error => { this.error = error; this.onerror?.(); });
      }
    },
    indexedDB: options.indexedDB || new IDBFactory(),
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, val) => storage.set(key, val), removeItem: key => storage.delete(key) },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: id => timers.delete(id),
    window: {}, document: {},
  });
  const modules = new Map();
  const moduleFor = (url) => {
    const id = String(url);
    if (!modules.has(id)) modules.set(id, new vm.SourceTextModule(fs.readFileSync(new URL(id), 'utf8'), {
      context, identifier: id,
    }));
    return modules.get(id);
  };
  const api = {};
  for (const name of ['config', 'context', 'protocol', 'storage', 'sync', 'pool-groups', 'avatar-pool', 'portrait-reference', 'manager-panel', 'zip']) {
    const module = moduleFor(new URL(`../src/${name}.js?v=${version}`, import.meta.url));
    if (module.status === 'unlinked') await module.link((specifier, ref) => moduleFor(new URL(specifier, ref.identifier)));
    if (module.status === 'linked') await module.evaluate();
    Object.assign(api, module.namespace);
  }
  api.configureContext(() => context.window.SillyTavern?.getContext?.() || { characters: [] });
  const db = new api.AvatarDB();
  await db.init();
  if (options.seed) for (const [key, value] of Object.entries(options.seed)) await db.setConfig(key, value);
  const transport = new api.AvatarSync(db);
  transport.writerId = writer;
  const uploads = [];
  const downloads = [];
  let offline = false;
  transport._fetchWithTimeout = async (url, options = {}) => {
    if (offline) throw new Error('offline');
    if (options.onFetch) await options.onFetch(url);
    if (url === '/api/files/delete') {
      const {path} = JSON.parse(options.body);
      return new Response('', {status:files.delete(path) ? 200 : 404});
    }
    const path = url.split('?')[0];
    downloads.push(path);
    const blob = files.get(path);
    return blob ? new Response(blob) : new Response('', { status: 404 });
  };
  transport._uploadBlob = async (name, blob) => {
    if (offline) throw new Error('offline');
    if (options.onUpload) await options.onUpload(name);
    uploads.push(name);
    const path = '/user/files/' + name;
    files.set(path, blob);
    return path;
  };
  let applied = 0;
  const sync = new api.GlobalStyleSync(db, transport, async () => { applied++; });
  return { db, transport, sync, api, context, files, storage, uploads, downloads, timers,
    get applied() { return applied; }, setOffline(value) { offline = value; },
    stop() { sync.destroy(); transport.destroy(); db.db.close(); },
  };
}

test('uploaded pool portraits synchronize across devices independently of character and global overrides', async () => {
  const a = await device('pool-A');
  const b = await device('pool-B', a.files);
  try {
    const pool = a.api.AVATAR_POOL_SCOPE;
    await a.db.add(pool, 'pool-image-1', new Blob(['avatar bytes'], {type:'image/png'}), {fileName:'青发.png'});
    await a.transport.flushNow();
    await b.transport.refreshCurrentScope();
    const rows = await b.db.list(pool);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].fileName, '青发.png');
    assert.equal((await b.api.listAvatarPool(b.db)).find(item => item.uploadKey === rows[0].displayName).label, '青发');
    assert.match(await b.db.getBlobUrl(pool, rows[0].displayName), /^\/user\/files\/bdv8_/);
    assert.equal((await b.db.list('_global_')).length, 0);
  } finally { a.stop(); b.stop(); }
});

test('editing a pool upload preserves its stable ID, image and group, and an offline deletion survives a stale manifest', async () => {
  const a = await device('edit-upload-A');
  const b = await device('edit-upload-B', a.files);
  const pool = a.api.AVATAR_POOL_SCOPE;
  const key = 'saved-upload';
  const id = 'upload:' + key;
  const refresh = d => d.transport.refreshCurrentScope({force:true});
  try {
    await a.db.add(pool, key, new Blob(['picture'], {type:'image/png'}), {fileName:'旧图.png',poolGroup:'real'});
    await a.db.editPoolLayout(() => ({['item:' + id]:'anime'}));
    await a.transport.flushNow(); await refresh(b);
    const imageUrl = await b.db.getBlobUrl(pool, key);
    await assert.rejects(b.db.renamePoolUpload(key, '  '), /不能为空/);
    await b.db.renamePoolUpload(key, '  新名字  ');
    assert.equal((await b.db.get(pool, key)).fileSize, 7);
    assert.equal(await b.db.getBlobUrl(pool, key), imageUrl);
    await b.transport.flushNow(); await refresh(a);
    const anime = (await a.api.groupedAvatarPool(a.db)).find(group => group.id === 'anime');
    assert.equal(anime.items.find(item => item.id === id).label, '新名字');
    await a.db.delete(pool, key);
    // A restarted offline client has its IndexedDB state but no pending in-memory queue.
    a.transport.pendingByScope.clear();
    await refresh(a); await refresh(b);
    assert.equal(await a.db.getBlobUrl(pool, key), null);
    assert.equal((await b.db.list(pool)).length, 0);
    await assert.rejects(b.db.renamePoolUpload(key, '已删除'), /不存在/);
  } finally { a.stop(); b.stop(); }
});

test('one physical portrait backs equal uploads, assignments and moods; deletion cascades across devices and late-loaded scopes', async () => {
  const a = await device('sources-A');
  const b = await device('sources-B', a.files);
  const pool = a.api.AVATAR_POOL_SCOPE;
  const bytes = new Blob(['shared portrait'], {type:'image/png'});
  const refresh = d => d.transport.refreshCurrentScope({force:true});
  try {
    await a.db.add(pool, 'one', bytes, {fileName:'池中头像.png'});
    await a.db.add(pool, 'two', bytes, {fileName:'同图不同名.png'});
    await a.db.add('_global_', '主角', bytes);
    await a.db.addMoodAvatar('_global_', '主角', 'mood-calm', bytes);
    await a.db.add('_global_', '另图', new Blob(['different'], {type:'image/png'}), {fileName:'池中头像.png'});
    const sources = await a.transport._listAll('portrait_sources');
    assert.equal(sources.filter(r => r.imageBlob).length, 2);
    assert.ok((await a.transport._listAll('avatars')).every(r => !r.imageBlob));
    await a.transport.flushNow(); await refresh(b);
    const imageUrl = await b.db.getBlobUrl(pool,'one');
    assert.equal(a.uploads.filter(name => '/user/files/'+name === imageUrl).length, 1);
    const oldGlobal = JSON.parse(await a.files.get((await a.transport._manifestLocation('global')).url).text());
    await a.db.delete(pool,'one'); await a.transport.flushNow(); await refresh(b);
    assert.equal(a.files.has(imageUrl), false);
    for (const d of [a,b]) {
      assert.equal((await d.db.list(pool)).length, 0);
      assert.equal(await d.db.get('_global_', '主角'), null);
      assert.equal(await d.db.getMoodAvatar('_global_', '主角', 'mood-calm'), null);
      assert.ok(await d.db.get('_global_', '另图'));
    }
    await b.transport._applyManifest('global',oldGlobal);
    assert.equal(await b.db.get('_global_', '主角'), null);
    await a.db.add(pool,'new',bytes);
    await a.transport.flushNow(); await refresh(b);
    assert.ok(a.files.has(imageUrl));
    assert.ok(await b.db.get(pool,'new'));
    assert.equal(await b.db.get('_global_','主角'),null);
  } finally { a.stop(); b.stop(); }
});

test('pool groups, upload destinations and individual moves merge offline and survive renaming, reordering and deletion', async () => {
  const a = await device('groups-A');
  const b = await device('groups-B', a.files);
  const change = (d, action, id, arg) => d.db.editPoolLayout(s => d.api.groupEdits(s, action, id, arg));
  const reload = d => d.transport.refreshCurrentScope({force:true});
  const rows = d => d.api.groupedAvatarPool(d.db);
  try {
    await change(a, 'create', 'custom-a', '手绘');
    await change(b, 'create', 'custom-b', '旧照片');
    await a.db.add(a.api.AVATAR_POOL_SCOPE, 'new', new Blob(['data'], {type:'image/png'}), {fileName:'手绘.png',poolGroup:'custom-a'});
    await a.db.add(a.api.AVATAR_POOL_SCOPE, 'legacy', new Blob(['old'], {type:'image/png'}), {fileName:'旧图.png'});
    await a.transport.flushNow(); await reload(b); await reload(a);
    let groups = await rows(b);
    assert.ok(groups.find(g => g.id === 'custom-a').items.some(i => i.uploadKey === 'new'));
    assert.ok(groups.find(g => g.id === 'ungrouped').items.some(i => i.uploadKey === 'legacy'));
    assert.ok((await rows(a)).some(g => g.id === 'custom-b'));
    await change(b, 'rename', 'real', '人像摄影');
    await change(b, 'up', 'real');
    await b.db.editPoolLayout(() => ({'item:anime01.webp':'custom-a'}));
    await b.transport.flushNow(); await reload(a);
    groups = await rows(a);
    assert.equal(groups.find(g => g.id === 'real').name, '人像摄影');
    assert.ok(groups.findIndex(g => g.id === 'real') < groups.findIndex(g => g.id === 'jrpg'));
    assert.ok(groups.find(g => g.id === 'custom-a').items.some(item => item.id === 'anime01.webp'));
    await change(a, 'delete', 'custom-a'); await a.transport.flushNow(); await reload(b);
    groups = await rows(b);
    assert.ok(!groups.some(g => g.id === 'custom-a'));
    assert.equal(groups.find(g => g.id === 'ungrouped').items.length, 3);
  } finally { a.stop(); b.stop(); }
});

test('prompt-only templates round-trip and legacy templates ignore retired mood settings', async () => {
  const a = await device('template-A');
  const b = await device('template-B');
  try {
    const prompt = '  @say:姓名|情绪|正文\n对话保持自然简短，用户名是 {{user}}。\n';
    await a.db.setConfig('prompt_template',prompt);
    const exported = await a.db.exportTemplate();
    assert.equal(exported.protocolVersion, 2);
    assert.equal(exported.version, '2.2');
    assert.equal(exported.promptTemplate, prompt);
    await b.db.importFromFile(new Blob([JSON.stringify(exported)]), '_global_');
    assert.equal(await b.db.getConfig('prompt_template'), exported.promptTemplate);
    assert.ok(!('moodConfig' in exported));
    const injected = await b.api.buildInjectionPrompt(b.db);
    assert.equal(injected, prompt);
    assert.match(injected, /@say:/);
    assert.doesNotMatch(injected, /心花怒放/);
    const legacy={...exported, version:'2.1', promptTemplate:'原模板', moodConfig:{groups:[{id:'retired'}]}};
    await b.db.importFromFile(new Blob([JSON.stringify(legacy)]), '_global_');
    assert.equal(await b.db.getConfig('prompt_template'),'原模板');
    assert.equal(await b.db.getConfig('mood_config'),null);
    const before = await b.db.getAllConfig();
    await assert.rejects(b.db.importFromFile(new Blob([JSON.stringify({ ...exported, promptTemplate: '' })]), '_global_'), /不能为空/);
    assert.deepEqual(await b.db.getAllConfig(), before);
  } finally { a.stop(); b.stop(); }
});

test('renaming a character moves base, mood assets and color together and synchronizes both avatar types', async () => {
  const a = await device('rename-A');
  const b = await device('rename-B', a.files);
  try {
    await a.db.add('_global_', 'Alice', new Blob(['base'], { type:'image/png' }));
    await a.db.addMoodAvatar('_global_', 'Alice', 'mood-joy', new Blob(['joy'], { type:'image/png' }));
    await a.db.setConfig(a.api.buildColorConfigKey('_global_', 'Alice'), '#112233');
    await a.transport.flushNow();
    await a.db.rename('_global_', 'Alice', 'Alicia');
    assert.ok(await a.db.get('_global_', 'Alicia'));
    assert.ok(await a.db.getMoodAvatar('_global_', 'Alicia', 'mood-joy'));
    assert.equal(await a.db.getConfig(a.api.buildColorConfigKey('_global_', 'Alicia')), '#112233');
    assert.equal(await a.db.get('_global_', 'Alice'), null);
    assert.equal(await a.db.getMoodAvatar('_global_', 'Alice', 'mood-joy'), null);
    assert.equal(await a.db.getConfig(a.api.buildColorConfigKey('_global_', 'Alice')), null);
    await a.transport.flushNow();
    await b.transport.refreshCurrentScope({ publishLocal: false, force: true });
    assert.ok(await b.db.get('_global_', 'Alicia'));
    assert.ok(await b.db.getMoodAvatar('_global_', 'Alicia', 'mood-joy'));
    assert.equal(await b.db.get('_global_', 'Alice'), null);
    assert.equal(await b.db.getMoodAvatar('_global_', 'Alice', 'mood-joy'), null);
    await a.db.add('_global_', 'Existing', new Blob(['existing']));
    await assert.rejects(a.db.rename('_global_', 'Alicia', 'Existing'), /不能覆盖/);
    assert.ok(await a.db.get('_global_', 'Alicia'));
    assert.ok(await a.db.getMoodAvatar('_global_', 'Alicia', 'mood-joy'));
    assert.equal(await a.db.getConfig(a.api.buildColorConfigKey('_global_', 'Alicia')), '#112233');
    await a.db.delete('_global_', 'Existing');
    await a.db.setConfig(a.api.buildColorConfigKey('_global_', 'Existing'), null);
    await a.db.rename('_global_', 'Alicia', 'Existing');
    assert.ok(await a.db.getMoodAvatar('_global_', 'Existing', 'mood-joy'));
    assert.equal(await a.db.getConfig(a.api.buildColorConfigKey('_global_', 'Existing')), '#112233');
  } finally { a.stop(); b.stop(); }
});

test('v2 style sync seeds current settings without reading obsolete v1 fields or state', async () => {
  const oldEntry = { kind:'config', key:'style_markdownMode', value:'basic', updatedAt:99, writer:'old' };
  const oldState = { entries:{ 'config:style_markdownMode':oldEntry } };
  const oldFile = new Blob([JSON.stringify({ schema:'bubble-dialogue-global-style-v8', version:1, scope:'global', ...oldState })]);
  const files = new Map([['/user/files/bdv8_global_style_v1.json', oldFile]]);
  const d = await device('v2-bootstrap', files, { seed:{ style_avatarSize:88, style_markdownMode:'basic', global_style_sync_v1:oldState } });
  try {
    await d.sync.refresh();
    assert.equal(d.sync.getStatus().state, 'synced');
    assert.equal(await d.db.getConfig('style_avatarSize'), 88);
    assert.equal(d.downloads.includes('/user/files/bdv8_global_style_v1.json'), false);
    const current = JSON.parse(await files.get('/user/files/bdv8_global_style_v2.json').text());
    assert.equal(current.version, 2);
    assert.equal(current.entries['config:style_avatarSize'].value, 88);
    assert.equal(current.entries['config:style_markdownMode'], undefined);
    assert.equal(files.get('/user/files/bdv8_global_style_v1.json'), oldFile);
  } finally { d.stop(); }
});

test('new device receives global styles and cache; no-change refresh does not upload', async () => {
  const a=await device('A');
  await a.db.setConfig('style_avatarSize',120);
  await a.db.setConfig('style_narrationFontSize',21);
  await a.db.setConfig('style_globalTextColor','#abcdef');
  await a.sync.refresh();
  assert.equal(a.uploads.length,1);
  const b=await device('B',a.files);
  await b.sync.refresh();
  assert.equal(await b.db.getConfig('style_avatarSize'),120);
  assert.equal(await b.db.getConfig('style_narrationFontSize'),21);
  assert.equal(JSON.parse(b.storage.get('bubbleDialogueStyleSnapshotV8')).style_globalTextColor,'#abcdef');
  assert.equal(b.applied,1);
  let commits=0;
  const originalCommit=b.sync._commit.bind(b.sync);
  b.sync._commit=(...args)=>{commits++;return originalCommit(...args);};
  await b.sync.refresh();
  assert.equal(b.uploads.length,0);
  assert.equal(commits,0);
  assert.equal(b.applied,1);
  await a.db.setConfig('style_avatarSize',120);
  await a.sync.refresh();
  assert.equal(a.uploads.length,1);
  a.stop();b.stop();
});

test('old saved values seed once; an incoming configuration wins over unversioned local values', async () => {
  const a=await device('A',new Map(),{seed:{style_avatarSize:100}});
  await a.sync.refresh();
  const b=await device('B',a.files,{seed:{style_avatarSize:52,style_narrationTextIndent:3}});
  await b.sync.refresh();
  assert.equal(await b.db.getConfig('style_avatarSize'),100);
  await a.sync.refresh();
  assert.equal(await a.db.getConfig('style_narrationTextIndent'),3);
  const count=a.uploads.length+b.uploads.length;
  await b.sync.refresh();await a.sync.refresh();
  assert.equal(a.uploads.length+b.uploads.length,count);
  a.stop();b.stop();
});

test('separate field changes merge, and resets/false values propagate', async () => {
  const a=await device('A');const b=await device('B',a.files);
  await a.db.setConfig('style_narrationFontSize',20);await a.sync.refresh();await b.sync.refresh();
  await a.db.setConfig('style_globalTextColor','#112233');
  await b.db.setConfig('style_narrationFontSize',24);
  await a.sync.refresh();await b.sync.refresh();await a.sync.refresh();
  assert.equal(await a.db.getConfig('style_narrationFontSize'),24);
  assert.equal(await b.db.getConfig('style_globalTextColor'),'#112233');
  await a.db.setConfig('style_globalAvatarFallback',false);
  await a.db.setConfig('style_narrationTextIndent',0);
  await a.db.setConfig('style_fontConfigUrl','');
  await a.sync.refresh();await b.sync.refresh();
  assert.equal(await b.db.getConfig('style_globalAvatarFallback'),false);
  assert.equal(await b.db.getConfig('style_narrationTextIndent'),0);
  assert.equal(await b.db.getConfig('style_fontConfigUrl'),'');
  a.stop();b.stop();
});

test('offline edits survive script restart in IndexedDB and synchronize later', async () => {
  const indexedDB=new IDBFactory();
  const a=await device('A',new Map(),{indexedDB});
  a.setOffline(true);
  await a.db.setConfig('style_avatarSize',117);
  await assert.rejects(a.sync.refresh(),/offline/);
  assert.equal(a.sync.getStatus().state,'error');
  a.stop();
  const resumed=await device('A',a.files,{indexedDB});
  await resumed.sync.refresh();
  const b=await device('B',a.files);await b.sync.refresh();
  assert.equal(await b.db.getConfig('style_avatarSize'),117);
  resumed.stop();b.stop();
});

test('local font bytes, CSS sources and font deletion sync; unrelated prompt/color keys stay local', async () => {
  const a=await device('A');
  const font=new Blob(['test-font-bytes'],{type:'font/woff2'});
  await a.db.addLocalFont('测试字体',font,{fileName:'test.woff2'});
  await a.db.setConfig('style_narrationFontFamily','测试字体');
  await a.db.setConfig('style_cssFontUrls',JSON.stringify([{url:'https://example.com/fonts.css',families:['Remote']} ]));
  await a.db.setConfig('prompt_template','private format');
  await a.db.setConfig('color_card_example__alice','#aabbcc');
  await a.sync.refresh();
  assert.equal(a.uploads.filter(x=>x.startsWith('bdv8_font_')).length,1);
  const b=await device('B',a.files);await b.sync.refresh();
  assert.equal(await (await b.db.getLocalFont('测试字体')).fontBlob.text(),'test-font-bytes');
  assert.equal(await b.db.getConfig('style_narrationFontFamily'),'测试字体');
  assert.ok((await b.db.getConfig('style_cssFontUrls')).includes('fonts.css'));
  assert.equal(await b.db.getConfig('prompt_template'),null);
  assert.equal(await b.db.getConfig('color_card_example__alice'),null);
  await b.db.deleteLocalFont('测试字体');await b.sync.refresh();await a.sync.refresh();
  assert.equal(await a.db.getLocalFont('测试字体'),null);
  await a.sync.refresh();await b.sync.refresh();
  assert.equal(await b.db.getLocalFont('测试字体'),null);
  assert.equal(a.uploads.filter(x=>x.startsWith('bdv8_font_')).length,1);
  a.stop();b.stop();
});

test('clear-all creates reset entries and font tombstones', async () => {
  const a=await device('A');const b=await device('B',a.files);
  await a.db.setConfig('style_avatarSize',120);
  await a.db.addLocalFont('Test',new Blob(['font']),{fileName:'test.woff2'});
  await a.sync.refresh();await b.sync.refresh();
  await a.db.clearAll();await a.sync.refresh();await b.sync.refresh();
  assert.equal(await b.db.getConfig('style_avatarSize'),-1);
  assert.equal(await b.db.getLocalFont('Test'),null);
  a.stop();b.stop();
});

test('malformed remote documents fail visibly and do not overwrite local state', async () => {
  const a=await device('A');
  await a.db.setConfig('style_avatarSize',80);
  a.files.set('/user/files/bdv8_global_style_v2.json',new Blob(['{"schema":"bad","entries":{}}']));
  await assert.rejects(a.sync.refresh(),/格式不匹配/);
  assert.equal(await a.db.getConfig('style_avatarSize'),80);
  assert.equal(a.uploads.length,0);
  assert.equal(a.sync.getStatus().state,'error');
  a.stop();
});

test('font corruption aborts before any remote styles are applied', async () => {
  const a=await device('A');
  await a.db.addLocalFont('Test',new Blob(['font']),{fileName:'test.woff2'});
  await a.db.setConfig('style_avatarSize',120);await a.sync.refresh();
  const fontPath=[...a.files.keys()].find(x=>x.includes('bdv8_font_'));
  a.files.set(fontPath,new Blob(['evil']));
  const b=await device('B',a.files);
  await assert.rejects(b.sync.refresh(),/校验失败/);
  assert.equal(await b.db.getConfig('style_avatarSize'),null);
  assert.equal(await b.db.getLocalFont('Test'),null);
  a.stop();b.stop();
});

test('late upload completion cannot erase a newer local edit', async () => {
  let release, started;
  const blocked=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  let once=true;
  const a=await device('A',new Map(),{onUpload:async name=>{
    if(once&&name==='bdv8_global_style_v2.json'){once=false;started();await blocked;}
  }});
  await a.db.setConfig('style_avatarSize',80);
  const running=a.sync.refresh();await entered;
  await a.db.setConfig('style_avatarSize',120);
  release();await running;await a.sync.refresh();
  const b=await device('B',a.files);await b.sync.refresh();
  assert.equal(await b.db.getConfig('style_avatarSize'),120);
  a.stop();b.stop();
});

test('style and avatar sync status subscriptions are wired to the panel', async () => {
  const a=await device('A');
  const panel=new a.api.AvatarManagerPanel(a.db,a.transport,a.sync);
  a.transport._setStatus('synced','avatar done');
  a.sync._setStatus('synced','style done');
  assert.equal(panel._avatarSyncStatus.text,'avatar done');
  assert.equal(panel._styleSyncStatus.text,'style done');
  panel._avatarSyncUnsubscribe();panel._styleSyncUnsubscribe();a.stop();
});

test('editing one field in an open panel preserves a different field received from another device', async () => {
  const a=await device('A');
  await a.db.setConfig('style_avatarSize',52);
  const panel=new a.api.AvatarManagerPanel(a.db,a.transport,a.sync);
  panel._styleSavedBaseline={style_avatarSize:52,style_globalTextColor:'#ffffff'};
  panel._getLiveStyleSettings=()=>({style_avatarSize:120,style_globalTextColor:'#ffffff'});
  panel._loadStyleSettings=async()=>{};
  await a.db.setConfig('style_globalTextColor','#112233');
  await panel._saveCurrentStyleSettings();
  assert.equal(await a.db.getConfig('style_avatarSize'),120);
  assert.equal(await a.db.getConfig('style_globalTextColor'),'#112233');
  panel._avatarSyncUnsubscribe();panel._styleSyncUnsubscribe();a.stop();
});

test('opening an existing v8 database preserves avatar/style/font records and leaves old CG bytes untouched', async () => {
  const indexedDB = new IDBFactory();
  const records = {
    avatars: { alias: '_global___alice', imageBlob: new Blob(['avatar-bytes']) },
    config: { key: 'style_avatarSize', value: 120 },
    local_fonts: { id: 'local__Test', family: 'Test', fontBlob: new Blob(['font-bytes']) },
    mood_avatars: { id: 'existing-mood', alias: 'alice', moodId: 'mood-proud', imageBlob: new Blob(['mood-bytes']) },
    cg_groups: { id: 'cg_group__old', group: 'old', count: 1 },
    cg_images: { id: 'cg__old__1', group: 'old', imageBlob: new Blob(['old-cg-bytes']) },
  };
  const connection = await new Promise((resolve, reject) => {
    const req = indexedDB.open('BubbleDialogueAvatarsV8', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, record] of Object.entries(records)) {
        const keyPath = name === 'avatars' ? 'alias' : name === 'config' ? 'key' : 'id';
        const store = db.createObjectStore(name, { keyPath });
        if (name === 'avatars') store.createIndex('createdAt', 'createdAt');
        if (name === 'mood_avatars') for (const key of ['charId', 'alias', 'moodId']) store.createIndex(key, key);
        if (name === 'cg_images') store.createIndex('group', 'group');
        store.put(record);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const oldPoolKey = 'avatar-pool__legacy-upload';
  const addUpload = connection.transaction('avatars','readwrite');
  addUpload.objectStore('avatars').put({alias:oldPoolKey, syncScope:'avatar-pool',
    imageBlob:records.avatars.imageBlob, fileName:'名字不同.png', updatedAt:1});
  await new Promise((resolve,reject) => {addUpload.oncomplete=resolve;addUpload.onabort=reject;});
  connection.close();
  const d = await device('A', new Map(), { indexedDB });
  try {
    assert.equal(d.db.db.version, 3);
    assert.deepEqual([...d.db.db.objectStoreNames], [...Object.keys(records),'portrait_sources','story_images'].sort());
    for (const [name, expected] of Object.entries(records)) {
      const actual = await d.db._getByKey(name, expected.alias && name === 'avatars' ? expected.alias : expected.key || expected.id);
      for (const [key, value] of Object.entries(expected)) {
        if (value instanceof Blob && (name === 'avatars' || name === 'mood_avatars')) {
          assert.equal(actual.imageBlob, null);
          assert.equal(await (await d.db.hydratePortrait(actual)).imageBlob.text(), await value.text());
        } else if (value instanceof Blob) assert.equal(await actual[key].text(), await value.text());
        else assert.deepEqual(actual[key], value);
      }
    }
    const assigned = await d.db._getByKey('avatars', records.avatars.alias);
    const migratedPool = await d.db._getByKey('avatars', oldPoolKey);
    assert.equal(migratedPool.sourceId, assigned.sourceId);
    await d.db.delete(d.api.AVATAR_POOL_SCOPE, 'legacy-upload');
    assert.equal(await d.db.get('_global_', 'alice'), null);
    assert.equal(await d.db.getConfig('style_avatarSize'), 120);
  } finally { d.stop(); }
});

test('avatar and mood JSON/ZIP round trips work without CG stores', async () => {
  const a = await device('A');
  const b = await device('B');
  const c = await device('C');
  try {
    const scope = '_global_';
    await a.db.add(scope, 'Alice', new Blob(['base-avatar'], { type: 'image/png' }), {
      fileName: 'alice.png',
    });
    await a.db.addMoodAvatar(scope, 'Alice', 'mood-proud', new Blob(['proud-avatar'], { type: 'image/png' }), {
      fileName: 'proud.png',
    });
    const colorKey = a.api.buildColorConfigKey(scope, 'Alice');
    await a.db.setConfig(colorKey, '#123456');
    const payload = await a.db.exportCharacterData(scope);
    assert.equal('cgGroups' in payload, false);
    assert.equal(payload.avatars.length, 1);
    assert.equal(payload.moodAvatars.length, 1);
    const importedJson = await b.db.importFromFile(new Blob([JSON.stringify(payload)]), scope);
    assert.equal(importedJson.imported, 2);
    assert.equal(importedJson.errors.length, 0);
    assert.equal(await (await b.db.get(scope, 'Alice')).imageBlob.text(), 'base-avatar');
    assert.equal(await (await b.db.getMoodAvatar(scope, 'Alice', 'mood-proud')).imageBlob.text(), 'proud-avatar');
    assert.equal(await b.db.getConfig(colorKey), '#123456');

    let archive;
    a.db._downloadZipFile = blob => { archive = blob; };
    await a.db.exportCharacterDataToFile(scope);
    const entries = a.api.zipExtract(await archive.arrayBuffer());
    const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
    assert.equal('cgGroups' in manifest, false);
    assert.equal(entries.size, 3);
    assert.equal([...entries.keys()].some(path => path.startsWith('cg/')), false);
    const importedZip = await c.db.importFromFile(archive, scope);
    assert.equal(importedZip.imported, 2);
    assert.equal(importedZip.errors.length, 0);
    assert.equal(await (await c.db.get(scope, 'Alice')).imageBlob.text(), 'base-avatar');
    assert.equal(await (await c.db.getMoodAvatar(scope, 'Alice', 'mood-proud')).imageBlob.text(), 'proud-avatar');
    assert.equal(await c.db.getConfig(colorKey), '#123456');
  } finally { a.stop(); b.stop(); c.stop(); }
});

test('synced records export real ZIP bytes and restore on an offline device without mutating the source', async () => {
  const a = await device('source');
  const b = await device('synced', a.files);
  const c = await device('offline');
  try {
    const png = new Blob(['shared-png-bytes'], { type: 'image/png' });
    await a.db.add('_global_', 'Alice', png);
    await a.db.addMoodAvatar('_global_', 'Alice', 'mood-proud', png);
    await a.transport.flushNow();
    await b.transport.refreshCurrentScope({ publishLocal: false });
    const before = await b.db.get('_global_', 'Alice');
    assert.equal(before.imageBlob, null);
    assert.match(before.syncedUrl, /^\/user\/files\/bdv8_/);
    const requests = [];
    b.context.fetch = async (url, options) => {
      requests.push(url); assert.equal(options.credentials, 'same-origin');
      assert.ok(options.signal); assert.ok(a.files.has(url));
      return new Response(a.files.get(url));
    };
    c.context.fetch = () => { throw new Error('Offline import must not fetch'); };
    let archive;
    b.db._downloadZipFile = blob => { archive = blob; };
    await b.db.exportCharacterDataToFile('_global_');
    assert.deepEqual(requests, [before.syncedUrl], 'same asset downloaded once for avatar and mood');
    const entries = b.api.zipExtract(await archive.arrayBuffer());
    const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
    assert.equal(entries.size, 2, 'the archive contains one source image and its manifest');
    assert.equal(manifest.avatars[0].zipPath, manifest.moodAvatars[0].zipPath);
    for (const item of [...manifest.avatars, ...manifest.moodAvatars]) {
      assert.equal('imageUrl' in item, false);
      assert.ok(item.zipPath.endsWith('.png'));
      assert.equal(item.mimeType, 'image/png'); assert.equal(item.fileSize, png.size);
      assert.equal(new TextDecoder().decode(entries.get(item.zipPath)), 'shared-png-bytes');
    }
    assert.deepEqual(await b.db.get('_global_', 'Alice'), before);
    assert.equal(b.transport.pendingByScope.size, 0);
    assert.equal([...b.timers.values()].some(timer => timer.ms === 30000), false);
    const imported = await c.db.importFromFile(archive, '_global_');
    assert.equal(imported.imported, 2); assert.equal(imported.errors.length, 0);
    assert.equal(await (await c.db.get('_global_', 'Alice')).imageBlob.text(), 'shared-png-bytes');
    assert.equal(await (await c.db.getMoodAvatar('_global_', 'Alice', 'mood-proud')).imageBlob.text(), 'shared-png-bytes');
  } finally { a.stop(); b.stop(); c.stop(); }
});

test('JSON embeds local and synced images for offline restoration without URL fields', async () => {
  const a = await device('json'); const b = await device('json-offline');
  try {
    await a.db.add('_global_', 'Synced', null, { syncedUrl: '/user/files/bdv8_12345678.png', mimeType: 'image/webp' });
    await a.db.addMoodAvatar('_global_', 'Synced', 'mood-tired', null, { syncedUrl: '/user/files/bdv8_12345678.png', mimeType: 'image/png' });
    await a.db.add('_global_', 'Local', new Blob(['cached'], { type: 'image/png' }));
    const requests = [];
    a.context.fetch = async url => { requests.push(url); return new Response(new Blob(['synced'], { type: 'image/png' })); };
    const complete = await a.db.exportCharacterData('_global_');
    assert.deepEqual(requests, ['/user/files/bdv8_12345678.png']);
    for (const item of [...complete.avatars, ...complete.moodAvatars]) {
      assert.ok(item.imageBase64);
      assert.equal('imageUrl' in item, false);
    }
    assert.equal(complete.avatars.find(item => item.name === 'synced').mimeType, 'image/png');
    b.context.fetch = () => { throw new Error('Offline import must not fetch'); };
    const result = await b.db.importFromFile(new Blob([JSON.stringify(complete)]), '_global_');
    assert.equal(result.imported, 3); assert.equal(result.errors.length, 0);
    assert.equal(await (await b.db.get('_global_', 'Synced')).imageBlob.text(), 'synced');
    assert.equal(await (await b.db.getMoodAvatar('_global_', 'Synced', 'mood-tired')).imageBlob.text(), 'synced');
    assert.equal(await (await b.db.get('_global_', 'Local')).imageBlob.text(), 'cached');
  } finally { a.stop(); b.stop(); }
});

test('cached images take priority; generic binary responses use saved MIME and export only the selected scope', async () => {
  const d = await device('precedence');
  try {
    await d.db.add('_global_', 'Cached', new Blob(['cached'], { type: 'image/png' }), { syncedUrl: '/user/files/bdv8_00000000.png' });
    await d.db.add('_global_', 'Binary', null, { syncedUrl: '/user/files/bdv8_12345678.png', mimeType: 'image/png' });
    await d.db.add('another-scope', 'Other', new Blob(['other'], { type: 'image/png' }));
    const requests = [];
    d.context.fetch = async url => { requests.push(url); return new Response(new Blob(['binary'], { type: 'application/octet-stream' })); };
    let archive; d.db._downloadZipFile = blob => { archive = blob; };
    await d.db.exportCharacterDataToFile('_global_');
    assert.deepEqual(requests, ['/user/files/bdv8_12345678.png']);
    const entries = d.api.zipExtract(await archive.arrayBuffer());
    const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
    assert.deepEqual(manifest.avatars.map(item => item.name), ['binary', 'cached']);
    assert.ok(manifest.avatars.every(item => item.mimeType === 'image/png' && item.zipPath.endsWith('.png')));
  } finally { d.stop(); }
});

test('unavailable, empty and non-image export assets abort instead of downloading an incomplete backup', async () => {
  for (const [response, expected] of [
    [() => new Response('', { status: 404 }), /HTTP 404/],
    [() => { throw new Error('offline'); }, /offline/],
    [() => new Response(new Blob([], { type: 'image/png' })), /为空/],
    [() => new Response('<html>error</html>', { headers: { 'Content-Type': 'text/html' } }), /不是图片/],
  ]) {
    const d = await device('failure');
    try {
      await d.db.add('_global_', 'Alice', null, { syncedUrl: '/user/files/bdv8_12345678.png' });
      d.context.fetch = async () => response();
      let downloads = 0; d.db._downloadZipFile = () => { downloads++; };
      for (const exporter of [() => d.db.exportCharacterDataToFile('_global_'), () => d.db.exportCharacterData('_global_')]) {
        await assert.rejects(exporter, error => /头像“alice”/.test(error.message) && expected.test(error.message));
      }
      assert.equal(downloads, 0);
      assert.equal((await d.db.get('_global_', 'Alice')).imageBlob, null);
      assert.equal([...d.timers.values()].some(timer => timer.ms === 30000), false);
    } finally { d.stop(); }
  }
});

test('export timeout includes reading the response body and releases its timer', async () => {
  const d = await device('timeout');
  try {
    await d.db.addMoodAvatar('_global_', 'Alice', 'mood-tired', null, { syncedUrl: '/user/files/bdv8_12345678.png' });
    let bodyStarted;
    const ready = new Promise(resolve => { bodyStarted = resolve; });
    d.context.fetch = async (_url, { signal }) => ({ ok: true, blob: () => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted'))); bodyStarted();
    }) });
    const pending = d.db.exportCharacterDataToFile('_global_');
    const rejected = assert.rejects(pending, /关联图片“alice \/ mood-tired”：读取图片超时/);
    await ready;
    [...d.timers.values()].find(timer => timer.ms === 30000).fn();
    await rejected;
    assert.equal([...d.timers.values()].some(timer => timer.ms === 30000), false);
  } finally { d.stop(); }
});

function characterArchive(d, manifest, images = []) {
  return d.api.zipCreate([{ name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify({
    type: 'bubble-character', version: '8.0-zip', ...manifest,
  })) }, ...images]);
}

test('missing or empty declared ZIP images fail before writes, even when a fallback URL exists', async () => {
  for (const empty of [false, true]) {
    const d = await device('bad-zip');
    try {
      await d.db.add('_global_', 'Existing', new Blob(['original'], { type: 'image/png' }));
      const archive = characterArchive(d, { avatars: [{ name: 'Existing', zipPath: 'valid.png', mimeType: 'image/png' }],
        moodAvatars: [{ name: 'Existing', moodId: 'mood-tired', zipPath: 'missing.png', imageUrl: 'https://images.invalid/fallback.png' }],
        colors: { existing: '#123456' } }, [{ name: 'valid.png', data: new TextEncoder().encode('replacement') },
        ...(empty ? [{ name: 'missing.png', data: new Uint8Array() }] : [])]);
      await assert.rejects(d.db.importFromFile(archive, '_global_'), /备份图片缺失或为空/);
      assert.equal(await (await d.db.get('_global_', 'Existing')).imageBlob.text(), 'original');
      assert.equal(await d.db.getMoodAvatar('_global_', 'Existing', 'mood-tired'), null);
      assert.equal(await d.db.getConfig(d.api.buildColorConfigKey('_global_', 'Existing')), null);
    } finally { d.stop(); }
  }
});

test('ZIP shared image references import both records; CRC corruption is rejected', async () => {
  const d = await device('shared-zip');
  try {
    const manifest = { avatars: [{ name: 'Alice', zipPath: 'shared.png', mimeType: 'image/png' }],
      moodAvatars: [{ name: 'Alice', moodId: 'mood-proud', zipPath: 'shared.png', mimeType: 'image/png' }] };
    const archive = characterArchive(d, manifest, [{ name: 'shared.png', data: new TextEncoder().encode('UNIQUE_PNG_TEST_BYTES') }]);
    const result = await d.db.importFromFile(archive, '_global_');
    assert.equal(result.imported, 2); assert.equal(result.errors.length, 0);
    assert.equal(await (await d.db.getMoodAvatar('_global_', 'Alice', 'mood-proud')).imageBlob.text(), 'UNIQUE_PNG_TEST_BYTES');
    const bytes = Buffer.from(await archive.arrayBuffer());
    bytes[bytes.indexOf('UNIQUE_PNG_TEST_BYTES')] ^= 1;
    await assert.rejects(d.db.importFromFile(new Blob([bytes]), '_global_'), /CRC32 校验失败/);
  } finally { d.stop(); }
});

test('JSON and ZIP imports reject URL-only records before writes and refresh caches for embedded images', async () => {
  for (const format of ['json', 'zip']) {
    const d = await device('replace-' + format);
    try {
      const old = new Blob(['old'], { type: 'image/png' });
      await d.db.add('_global_', 'Alice', old, { syncedUrl: '/user/files/bdv8_00000000.png' });
      await d.db.addMoodAvatar('_global_', 'Alice', 'mood-tired', old);
      const oldUrl = await d.db.getBlobUrl('_global_', 'Alice');
      const oldMoodUrl = await d.db.getMoodAvatarBlobUrl('_global_', 'Alice', 'mood-tired');
      const url = 'https://images.invalid/new.png';
      const links = { avatars: [{ name: 'Alice', imageUrl: url, mimeType: 'image/png' }],
        moodAvatars: [{ name: 'Alice', moodId: 'mood-tired', imageUrl: url, mimeType: 'image/png' }] };
      const file = format === 'zip' ? characterArchive(d, links)
        : new Blob([JSON.stringify({ type: 'bubble-character', version: '8.0', ...links })]);
      d.context.fetch = () => { throw new Error('Imports must not fetch external images'); };
      await assert.rejects(d.db.importFromFile(file, '_global_'), /备份图片缺失或为空/);
      assert.equal(await (await d.db.get('_global_', 'Alice')).imageBlob.text(), 'old');
      assert.equal(await d.db.getBlobUrl('_global_', 'Alice'), oldUrl);
      assert.equal(await d.db.getMoodAvatarBlobUrl('_global_', 'Alice', 'mood-tired'), oldMoodUrl);
      const embedded = format === 'zip' ? characterArchive(d, {
        avatars: [{ name: 'Alice', zipPath: 'new.png', mimeType: 'image/png' }],
        moodAvatars: [{ name: 'Alice', moodId: 'mood-tired', zipPath: 'new.png', mimeType: 'image/png' }],
      }, [{ name: 'new.png', data: new TextEncoder().encode('restored') }]) : new Blob([JSON.stringify({
        type: 'bubble-character', version: '8.0', avatars: [{ name: 'Alice', imageBase64: Buffer.from('restored').toString('base64'), mimeType: 'image/png' }],
        moodAvatars: [{ name: 'Alice', moodId: 'mood-tired', imageBase64: Buffer.from('restored').toString('base64'), mimeType: 'image/png' }],
      })]);
      const result = await d.db.importFromFile(embedded, '_global_');
      assert.equal(result.errors.length, 0);
      assert.equal((await d.db.get('_global_', 'Alice')).syncedUrl, null);
      assert.notEqual(await d.db.getBlobUrl('_global_', 'Alice'), oldUrl);
      assert.notEqual(await d.db.getMoodAvatarBlobUrl('_global_', 'Alice', 'mood-tired'), oldMoodUrl);
      assert.equal(await (await d.db.get('_global_', 'Alice')).imageBlob.text(), 'restored');
      assert.equal(await (await d.db.getMoodAvatar('_global_', 'Alice', 'mood-tired')).imageBlob.text(), 'restored');
    } finally { d.stop(); }
  }
});

test('incomplete JSON image payloads fail before replacing any existing avatar or color', async () => {
  const d = await device('invalid-json');
  try {
    await d.db.add('_global_', 'Alice', new Blob(['original'], { type: 'image/png' }));
    for (const imageBase64 of [undefined, '', '***']) {
      const data = { type: 'bubble-character', version: '8.0',
        avatars: [{ name: 'Alice', imageBase64: Buffer.from('replacement').toString('base64'), mimeType: 'image/png' }],
        moodAvatars: [{ name: 'Alice', moodId: 'mood-tired', imageBase64, imageUrl: 'https://images.invalid/mood.png' }],
        colors: { alice: '#123456' },
      };
      await assert.rejects(d.db.importFromFile(new Blob([JSON.stringify(data)]), '_global_'), /备份图片(缺失或为空|无效)/);
      assert.equal(await (await d.db.get('_global_', 'Alice')).imageBlob.text(), 'original');
      assert.equal(await d.db.getMoodAvatar('_global_', 'Alice', 'mood-tired'), null);
      assert.equal(await d.db.getConfig(d.api.buildColorConfigKey('_global_', 'Alice')), null);
    }
  } finally { d.stop(); }
});

test('external avatar sources are never displayed, exported or synchronized', async () => {
  const d = await device('removed-sources');
  try {
    const entry = { id: 'avatar:alice', kind: 'avatar', name: 'alice', scope: 'global',
      updatedAt: 1, sourceUrl: 'https://images.invalid/alice.png' };
    const record = { alias: d.api.buildAvatarKey('_global_', 'Alice'), ...entry };
    assert.equal(d.db._recordUrl(record.alias, record), null);
    d.context.fetch = () => { throw new Error('Must not fetch external sources'); };
    await assert.rejects(d.db._resolveExportImage(record, 'Alice', new Map()), /没有图片数据或同步图片/);
    await assert.rejects(d.transport._prepareEntry('global', { ...entry, record }), /没有可同步的图片数据/);
    assert.throws(() => d.transport._entryToRecord(entry, '_global_'), /缺少有效的同步图片/);
    const blob = new Blob(['local'], { type: 'image/png' });
    await d.db.add('_global_', 'Alice', blob);
    await d.transport.flushNow();
    const location = await d.transport._manifestLocation('global');
    const manifest = JSON.parse(await d.files.get('/user/files/' + location.name).text());
    const synced = Object.values(manifest.entries)[0];
    assert.match(synced.assetUrl, /^\/user\/files\/bdv8_/);
    assert.equal('sourceUrl' in synced, false);
  } finally { d.stop(); }
});

test('standalone CG imports fail before writing data', async () => {
  const d = await device('A');
  try {
    await assert.rejects(d.db.importFromFile(new Blob([JSON.stringify({ type: 'bubble-cg', version: '8.0', groups: [] })]), '_global_'), /无法识别的文件格式/);
    assert.deepEqual(Object.keys(await d.db.getAllConfig()), []);
    assert.deepEqual([...d.db.db.objectStoreNames], ['avatars', 'config', 'local_fonts', 'mood_avatars', 'portrait_sources', 'story_images']);
  } finally { d.stop(); }
});

test('profile covers share a source with identical images and synchronize separately from avatar assignments',async()=>{
  const a=await device('banner-A');
  const b=await device('banner-B',a.files);
  try {
    const scope=a.api.BANNER_SCOPE;
    const key='["card:one","摄影社","@","林雪"]';
    const image=new Blob(['banner'],{type:'image/png'});
    await a.db.add(scope,key,image);
    await a.db.add('_global_','林雪',image);
    assert.equal((await a.db.get(scope,key)).sourceId,(await a.db.get('_global_','林雪')).sourceId);
    await a.transport.flushNow(); await b.transport.refreshCurrentScope();
    assert.match(await b.db.getBlobUrl(scope,key),/^\/user\/files\/bdv8_/);
    assert.equal((await b.db.list('_global_')).length,1);
    assert.equal((await b.db.list(a.api.AVATAR_POOL_SCOPE)).length,0);
    await a.db.delete(scope,key);await a.transport.flushNow();await b.transport.refreshCurrentScope();
    assert.equal(await b.db.get(scope,key),null);
    assert.ok(await b.db.getBlobUrl('_global_','林雪'));
  } finally { a.stop(); b.stop(); }
});

test('uploaded stickers synchronize in their own scope and leave portraits untouched',async()=>{
  const a=await device('sticker-A');
  const b=await device('sticker-B',a.files);
  try {
    const scope=a.api.STICKER_SCOPE;
    await a.db.add(scope,'鼓掌',new Blob(['sticker'],{type:'image/gif'}));
    await a.transport.flushNow(); await b.transport.refreshCurrentScope();
    assert.match(await b.db.getBlobUrl(scope,'鼓掌'),/^\/user\/files\/bdv8_/);
    assert.equal((await b.db.list('_global_')).length,0);
    assert.equal((await b.db.list(a.api.AVATAR_POOL_SCOPE)).length,0);
    await a.db.delete(scope,'鼓掌');await a.transport.flushNow();await b.transport.refreshCurrentScope();
    assert.equal(await b.db.get(scope,'鼓掌'),null);
  } finally { a.stop(); b.stop(); }
});

test('a character sheet and dedicated reference sync and rename independently, falling back to the avatar',async()=>{
  const a=await device('reference-A');
  const b=await device('reference-B',a.files);
  try {
    const scope=a.api.GLOBAL_CHAR_ID;
    const reference=a.api.IMAGE_REFERENCE;
    await a.db.add(scope,'林雪',new Blob(['avatar'],{type:'image/webp'}));
    await a.db.addMoodAvatar(scope,'林雪',reference,new Blob(['ref'],{type:'image/png'}));
    await a.db.addMoodAvatar(scope,'林雪',a.api.CHARACTER_SHEET,new Blob(['sheet'],{type:'image/webp'}));
    await a.transport.flushNow(); await b.transport.refreshCurrentScope();
    const saved=await b.api.assignedReference(b.db,scope,'林雪');
    const sheet=await b.api.assignedReference(b.db,scope,'林雪',true);
    assert.ok(sheet.sheet);
    assert.notEqual(saved.url,sheet.url);
    assert.ok(saved.custom);
    assert.match(saved.url,/\.png$/);
    await a.db.rename(scope,'林雪','小雪');
    await a.transport.flushNow(); await b.transport.refreshCurrentScope();
    assert.equal(await b.db.getMoodAvatar(scope,'林雪',reference),null);
    assert.equal((await b.api.assignedReference(b.db,scope,'小雪')).url,saved.url);
    assert.equal((await b.api.assignedReference(b.db,scope,'小雪',true)).url,sheet.url);
    await a.db.deleteMoodAvatar(scope,'小雪',a.api.CHARACTER_SHEET);
    await a.transport.flushNow(); await b.transport.refreshCurrentScope();
    assert.equal((await b.api.assignedReference(b.db,scope,'小雪',true)).url,saved.url);
    await a.db.deleteMoodAvatar(scope,'小雪',reference);
    await a.transport.flushNow(); await b.transport.refreshCurrentScope();
    const restored=await b.api.assignedReference(b.db,scope,'小雪');
    assert.equal(restored.custom,false);
    assert.match(restored.url,/\.webp$/);
  } finally {a.stop();b.stop();}
});

test('a chat switch during avatar refresh fetches the new card and shares full-table reads',async()=>{
  const d=await device('switch');
  try {
    const chat={characterId:0,characters:[{avatar:'a.png'},{avatar:'b.png'}]};
    d.context.window.SillyTavern={getContext:()=>chat};
    const seen=[];
    let next,reads=0;
    const list=d.transport._listAll.bind(d.transport);
    d.transport._listAll=async s=>{reads++;return list(s);};
    d.transport._fetchManifest=async scope=>{
      seen.push(scope);
      if (seen.length===1) {chat.characterId=1;next=d.transport.refreshCurrentScope();}
      return {scope,entries:{}};
    };
    await d.transport.refreshCurrentScope();
    await next;
    assert.equal(seen.at(-1),'character-avatar:b.png');
    assert.equal(d.transport.getStatus().state,'synced');
    reads=0;
    await d.transport.refreshCurrentScope();
    assert.equal(reads,2);
  } finally {d.stop();}
});
