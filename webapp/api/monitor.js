const {cronAuth,snapshot,persist,reportDue,report,headers}=require('../lib/paper');
const {recordPerformance}=require('../lib/performance');
const {enabled}=require('../lib/telegram_delivery');
const {monitorSafely}=require('../lib/telegram_monitor');

module.exports=async function(req,res){
  headers(res);
  res.setHeader('Content-Type','application/json; charset=utf-8');
  if(req.method!=='GET'){res.statusCode=405;return res.end('{"ok":false}');}
  if(!cronAuth(req.headers.authorization)){res.statusCode=401;return res.end('{"ok":false}');}
  const deadline=Date.now()+54_000;
  let s=null;
  try{
    s=await snapshot();
    const saved=await persist(s);
    // Keep the dashboard observation independent of Telegram delivery.
    const [legacy,performance]=await Promise.allSettled([
      !enabled()&&process.env.TELEGRAM_MONITORING_V11!=='mute'&&saved.inserted&&reportDue(saved.slot)?
        report(s):Promise.resolve(false),
      recordPerformance(s)
    ]);
    const notification=enabled()?await monitorSafely({hourly:true,snapshot:s,deadline:Math.min(deadline,Date.now()+12_000)}):null;
    if(legacy.status==='rejected')console.error('Daily Telegram report failed.');
    if(performance.status==='rejected')console.error('Benchmark observation failed; check data and migration.');
    return res.end(JSON.stringify({ok:true,stored:saved.inserted,
      telegram:notification?notification.outcome==='delivered':legacy.status==='fulfilled'&&legacy.value,
      notifications:notification||undefined,
      telegramError:notification?.error===true||['definitively_failed','uncertain'].includes(notification?.outcome)||
        legacy.status==='rejected',
      performance:performance.status==='fulfilled'?performance.value:{stored:false,reason:'benchmark observation failed'}}));
  }catch{
    // Authorization expiry remains observable without the broker or snapshot store.
    if(enabled())await monitorSafely({hourly:true,snapshot:s,deadline:Math.min(deadline,Date.now()+10_000)});
    console.error('Paper observation or notification failed; check configuration and provider health.');
    res.statusCode=502;return res.end('{"ok":false}');
  }
};
