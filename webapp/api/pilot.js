// GET is dashboard-authenticated and read-only. POST requires a separate
// server-side cron secret and explicit action, plus all engine/DB gates.
const {dashboardAuth,cronAuth,snapshot,headers}=require('../lib/paper');
const {transport}=require('../lib/engine_transport');
const {runEngine}=require('../lib/engine');
const {telegramSender}=require('../lib/engine_alerts');
const {legacySender}=require('../lib/telegram_monitor');
const {SYMBOL,MAX_BUY_USD,ACK,CONFIRM}=require('../lib/paper_pilot');
function preflight(s,rows,control,env=process.env){
 const paper=rows.find(x=>x.mode==='paper'),orders=paper?.state?.orders||[];
 const empty=s.positions.length===0&&s.orders.length===0&&Math.abs(s.equity-500)<.01&&Math.abs(s.cash-500)<.01;
 return {paperOnly:true,mode:env.ENGINE_MODE||'shadow',symbol:SYMBOL,maxBuyUsd:MAX_BUY_USD,
  equity:s.equity,cash:s.cash,positions:s.positions.length,openOrders:s.orders.length,marketOpen:s.market_open,
  dedicatedEmptyAccount:empty,stopActive:control.stopped,armed:paper?.armed===true,
  pilotAcknowledged:env.ENGINE_PILOT_ACK===ACK,
  accountBound:env.ENGINE_ACCOUNT_KEY===s.account_key,
  paperAcknowledged:env.ENGINE_PAPER_ACK==='I_ACCEPT_PAPER_ONLY',
  halted:paper?.state?.halted===true,recordedIntents:orders.length,
  status:paper?.state?.status||'not started',note:'Read-only preflight; this does not authorize or submit an order.'};
}
function parseApproval(body){
 if(typeof body==='string'){try{body=JSON.parse(body)}catch{return null;}}
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==2||
    !Object.hasOwn(CONFIRM,body.action)||body.confirmation!==CONFIRM[body.action])return null;
 return body.action;
}
async function handler(req,res){
 headers(res);res.setHeader('Content-Type','application/json; charset=utf-8');
 const respond=(status,body)=>{res.statusCode=status;return res.end(JSON.stringify(body));};
 if(req.method==='GET'){
  if(!dashboardAuth(req.headers.authorization)){res.setHeader('WWW-Authenticate','Basic realm="Paper desk", charset="UTF-8"');return respond(401,{ok:false});}
  try{
   const s=await snapshot(),io=transport();
   const [rows,control]=await Promise.all([io.state(s.account_key),io.control()]);
   return respond(200,{ok:true,...preflight(s,rows,control)});
  }catch{return respond(502,{ok:false,reason:'Paper preflight unavailable'});}
 }
 if(req.method!=='POST')return respond(405,{ok:false});
 if(!cronAuth(req.headers.authorization))return respond(401,{ok:false});
 const action=parseApproval(req.body);
 if(!action)return respond(400,{ok:false,reason:'Explicit action confirmation required'});
 if(process.env.ENGINE_MODE!=='paper'||process.env.ENGINE_PILOT_ACK!==ACK)
  return respond(403,{ok:false,reason:'Manual paper pilot disabled'});
 try{
  const result=await runEngine({io:transport(),send:legacySender(telegramSender),pilotAction:action});
  return respond(result.ok?200:502,result);
 }catch{return respond(502,{ok:false,reason:'Pilot prerequisites unavailable'});}
}
module.exports=handler;
module.exports.preflight=preflight;
module.exports.parseApproval=parseApproval;
