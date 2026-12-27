const {cronAuth,snapshot,persist,reportDue,report,headers}=require('../lib/paper');
const {recordPerformance}=require('../lib/performance');
module.exports=async function(req,res){
  headers(res);
  res.setHeader('Content-Type','application/json; charset=utf-8');
  if(req.method!=='GET'){res.statusCode=405;return res.end('{"ok":false}');}
  if(!cronAuth(req.headers.authorization)){res.statusCode=401;return res.end('{"ok":false}');}
  try{
    const s=await snapshot();
    const saved=await persist(s);
    // DB uniqueness claims each observed UTC hour. At most one send attempt.
    // If Telegram fails after the claim, do not automatically duplicate a report.
    const [notification,performance]=await Promise.allSettled([
      saved.inserted&&reportDue(saved.slot)?report(s):Promise.resolve(false),
      recordPerformance(s)
    ]);
    if(notification.status==='rejected')console.error('Daily Telegram report failed.');
    if(performance.status==='rejected')console.error('Benchmark observation failed; check data and migration.');
    return res.end(JSON.stringify({ok:true,stored:saved.inserted,
      telegram:notification.status==='fulfilled'?notification.value:false,
      telegramError:notification.status==='rejected',
      performance:performance.status==='fulfilled'?performance.value:{stored:false,reason:'benchmark observation failed'}}));
  }catch{
    console.error('Paper observation or notification failed; check configuration and provider health.');
    res.statusCode=502;return res.end('{"ok":false}');
  }
};
