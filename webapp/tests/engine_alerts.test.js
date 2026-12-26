const test=require('node:test');
const assert=require('node:assert/strict');
const {candidates,notifyState,telegramSender}=require('../lib/engine_alerts');
function sample(){return {status:'shadow_ready',plan:{signalDate:'2026-12-24',regime:'bull',weights:{KO:.05}},orders:[],observedOrders:[]};}
test('target alert is deduplicated across persisted invocations',async()=>{
 const state=sample();let sent=0,persisted;
 const save=async()=>{persisted=structuredClone(state);};
 const send=async text=>{sent++;assert.match(text,/Target only, not a fill/);assert.equal(Object.values(persisted.notificationLog)[0].status,'attempted');};
 await notifyState({state,mode:'shadow',save,send});
 assert.equal(state.lastNotification.status,'delivered');
 await notifyState({state:structuredClone(persisted),mode:'shadow',save,send});
 assert.equal(sent,1);
});
test('failed persistent claim prevents notification',async()=>{
 let sent=0;await assert.rejects(notifyState({state:sample(),mode:'shadow',save:async()=>{throw Error('lease lost');},send:async()=>{sent++;}}));
 assert.equal(sent,0);
});
test('ambiguous delivery is persisted and not retried',async()=>{
 const state=sample();let sent=0;
 const send=async()=>{sent++;throw Error('timeout');};
 await notifyState({state,mode:'shadow',save:async()=>{},send});
 assert.equal(state.lastNotification.status,'delivery_uncertain');
 await notifyState({state,mode:'shadow',save:async()=>{},send});
 assert.equal(sent,1);
});
test('halt and data errors are not mislabeled as new trading targets',()=>{
 const s={...sample(),halted:true,reason:'Observed drawdown',haltedAt:'t'};
 const a=candidates(s,'shadow');assert.equal(a.length,1);assert.match(a[0].text,/NOT automatically canceled/);
 const b=candidates({...sample(),status:'data_error',errorSince:'t'},'shadow');
 assert.equal(b.length,1);assert.match(b[0].text,/data error/);
});
test('only confirmed full fills generate fill events',()=>{
 const s={orders:[{id:'one',phase:'accepted',filledQty:0},{id:'two',phase:'filled',brokerId:'b',symbol:'KO',side:'buy',filledQty:1}],observedOrders:[{id:'three',status:'partially_filled',filledQty:1},{id:'four',status:'filled',symbol:'AAPL',side:'sell',filledQty:1}]};
 const a=candidates(s,'paper');assert.equal(a.length,2);
 assert.match(a[0].text,/full fill confirmed/);assert.match(a[1].text,/May originate from manual/);
});
test('optional Telegram and sanitized transport failure',async()=>{
 assert.equal(telegramSender({}),undefined);
 const send=telegramSender({TELEGRAM_BOT_TOKEN:'123:fake',TELEGRAM_CHAT_ID:'123'},async()=>{throw Error('secret 123:fake');});
 await assert.rejects(send('test'),e=>e.message==='Telegram delivery uncertain');
});
