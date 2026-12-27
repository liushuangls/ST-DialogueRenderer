import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDialogueLine, isDialogueCandidate } from "../src/protocol.js?v=2.40.12";
import { MODULES, PARENT, moduleFor } from "../src/modules.js?v=2.40.12";

test('a snapshot provides an exact balance and optional signed, dated display rows',()=>{
  const card=parseDialogueLine('@bank:甲|银行|0123|cny|1,000.10');
  assert.equal(card.cents,100010);
  assert.equal(card.currency,'CNY');
  assert.equal(card.tail,'0123');
  assert.equal(parseDialogueLine('@bank:我|-|-|CNY|0').cents,0);
  assert.equal(parseDialogueLine('@bank:{{user}}|-|-|JPY|10000').cents,1000000);
  const row=parseDialogueLine('@txn:12月20日|年终奖金|+50,000');
  assert.equal(row.time,'12月20日');
  assert.equal(row.summary,'年终奖金');
  assert.equal(row.cents,5000000);
  assert.equal(row.name,undefined);
  assert.equal(PARENT.txn,'bank');
  assert.equal(moduleFor('txn').id,'bank');
  assert.equal(parseDialogueLine('@txn:-|房租|-4500.50').cents,-450050);
  assert.equal(parseDialogueLine('@txn:甲|周五|稿费|+130').time,'周五');
});

test('invalid balances or rows stay unrendered and a retired balance query is inert',()=>{
  for (const line of ['@bank:甲|银行|123456789|CNY|0','@bank:甲|银行|1234|元|100','@bank:甲|-|-|CNY|12,3',
    '@bank:甲|-|-|CNY|NaN','@bank:甲|-|-|CNY|123.456','@bank:甲|-|-|JPY|1.25','@bank:乙|-|-|KRW|7.01',
    '@bank:{{random}}|-|-|CNY|300','@bank:-|-|-|CNY|1','@txn:昨天|稿费|15','@txn:周二|-|+1',
    '@txn:昨天|退款|+0','@txn:今天|购物|-1e5','@txn:|稿费|+300','@txn:上周|+35']) {
    assert.equal(parseDialogueLine(line).kind,'invalid',line);
  }
  assert.equal(parseDialogueLine('@balance:甲').kind,'text');
  assert.equal(isDialogueCandidate('@balance:甲'),false);
  assert.equal(isDialogueCandidate('@txn:周五|稿费|+130',{bankEnabled:false}),false);
});

test('bank instructions account for background cash flow without demanding an exhaustive ledger',()=>{
  const bank=MODULES.find(item=>item.id==='bank');
  assert.match(bank.prompt,/当前余额/);
  assert.match(bank.prompt,/时间跳跃.*久未出场.*工资.*日常开销/);
  assert.match(bank.prompt,/近期重要收支.*日常小额消费略过/);
  assert.doesNotMatch(bank.prompt,/@balance|@txn:姓名|起始余额/);
  for (const text of [bank.sample,...bank.examples.map(([,text])=>text)]) {
    const lines=text.split('\n').map(line=>parseDialogueLine(line));
    assert.equal(lines[0].type,'bank');
    assert.ok(lines.slice(1).every(line=>line.type==='txn'));
  }
});
