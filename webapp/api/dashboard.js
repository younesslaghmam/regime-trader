const {dashboardAuth,snapshot,headers}=require('../lib/paper');
const {transport}=require('../lib/engine_transport');
const {performanceHistory}=require('../lib/performance');
const {latest:researchLatest}=require('../lib/research_store');
const {dashboardStatus,dashboardHistory,allowedRanges}=require('../lib/dashboard_store');
const {renderDashboard}=require('../lib/dashboard_page');

async function handler(req,res) {
  headers(res);
  if(req.method!=='GET'){res.statusCode=405;return res.end('Method not allowed');}
  if(!dashboardAuth(req.headers.authorization)){
    res.statusCode=401;
    res.setHeader('WWW-Authenticate','Basic realm="Paper desk", charset="UTF-8"');
    return res.end('Authentication required');
  }
  res.setHeader('Content-Type','text/html; charset=utf-8');
  try {
    const s=await snapshot(), io=transport();
    const autoEnabled=['shadow','execute'].includes(process.env.AUTO_PAPER_MODE);
    const bound=autoEnabled?process.env.AUTO_PAPER_ACCOUNT_KEY===s.account_key:null;
    const url=new URL(req.url||'/api/dashboard','http://localhost');
    const range=Object.hasOwn(allowedRanges,url.searchParams.get('range'))?url.searchParams.get('range'):'week';
    const view=Object.hasOwn({standard:1,zoom:1,return:1},url.searchParams.get('view'))?
      url.searchParams.get('view'):'standard';
    const [hourly,legacy,stop,performance,research,autonomous,metadata]=await Promise.allSettled([
      dashboardHistory(s.account_key,range),io.state(s.account_key),io.control(),performanceHistory(s.account_key),
      researchLatest(),bound?io.autonomousView(s.account_key):null,dashboardStatus(s.account_key)
    ]);
    return res.end(renderDashboard({snapshot:s,rows:hourly.value,historyError:hourly.status==='rejected',
      engineRows:legacy.value,engineError:legacy.status==='rejected',control:stop.value,
      performanceRows:performance.value,performanceError:performance.status==='rejected',
      researchRow:research.value,researchError:research.status==='rejected',
      autoView:autonomous.value,autoEnabled,autoError:autonomous.status==='rejected',bound,meta:metadata.value,range,view,
      executionConfigured:process.env.AUTO_PAPER_MODE==='execute' && process.env.ENGINE_MODE==='shadow' &&
        process.env.AUTO_PAPER_ACK==='I_ACCEPT_AUTONOMOUS_PAPER_V1'}));
  }catch{
    res.statusCode=502;
    return res.end(renderDashboard({historyError:true,engineError:true,performanceError:true,
      researchError:true,autoEnabled:true,autoError:true}));
  }
}
module.exports=handler;
// Preserve the renderer used by existing offline tests.
module.exports.page=(snapshot,rows,historyError,engineRows,engineError,control,performanceRows,
  performanceError,researchRow,researchError,autoView,autoEnabled,autoError)=>
  renderDashboard({snapshot,rows,historyError,engineRows,engineError,control,performanceRows,
    performanceError,researchRow,researchError,autoView,autoEnabled,autoError});
