const {cronAuth,headers}=require('../lib/paper');
const {transport}=require('../lib/engine_transport');
const {runEngine}=require('../lib/engine');
const {telegramSender}=require('../lib/engine_alerts');
const {legacySender}=require('../lib/telegram_monitor');
module.exports=async function(req,res){
 headers(res);res.setHeader('Content-Type','application/json; charset=utf-8');
 if(req.method!=='GET'){res.statusCode=405;return res.end('{"ok":false}');}
 if(!cronAuth(req.headers.authorization)){res.statusCode=401;return res.end('{"ok":false}');}
 try{
  const result=await runEngine({io:transport(),send:legacySender(telegramSender)});
  if(!result.ok)res.statusCode=502;
  return res.end(JSON.stringify(result));
 }catch{
  console.error('Engine tick failed before state recovery; inspect config and database.');
  res.statusCode=502;return res.end('{"ok":false}');
 }
};
