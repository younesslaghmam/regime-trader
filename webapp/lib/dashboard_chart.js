const {esc,num,tick,usd,signedPct}=require('./dashboard_format');
const parisDate=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',day:'2-digit',month:'short'});
const parisHour=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',day:'2-digit',month:'short',hour:'2-digit',hourCycle:'h23'});
const exchangeDate=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',day:'2-digit',month:'short'});
const ranges={day:24*3600000,week:7*86400000,month:30*86400000,all:null};

function hourlySeries(rows) {
  const valid=new Map();
  for(const row of rows) {
    const timestamp=tick(row.observed_at),equity=num(row.equity);
    if(timestamp!==null && equity>0) valid.set(timestamp,equity);
  }
  return [...valid].sort((a,b)=>a[0]-b[0]).map(([timestamp,equity])=>({timestamp,equity}));
}
function selectRange(points,range,now) {
  const limit=ranges[range];
  return limit===null?points:points.filter(point=>point.timestamp>=now-limit && point.timestamp<=now+5000);
}
function scale(points,keys,mode='standard',baseline=null) {
  const values=points.flatMap(p=>keys.map(key=>p[key])).filter(Number.isFinite);
  if(values.length<2) return null;
  const minimum=Math.min(...values),maximum=Math.max(...values);
  if(mode==='standard' && baseline>0) {
    const pad=Math.max(baseline*.05,(maximum-minimum)*.1);
    return {low:Math.min(baseline,minimum)-pad,high:Math.max(baseline,maximum)+pad,baseline};
  }
  const anchor=mode==='return'?0:baseline;
  const width=Math.max(maximum-minimum,mode==='return'?.01:Math.max(.02,Math.abs(minimum)*.0001));
  return {low:Math.min(minimum,anchor??minimum)-width*.15,
    high:Math.max(maximum,anchor??maximum)+width*.15,baseline:anchor};
}
function chart({points,series,yFormat,description,gap,mode='standard',baseline=null,shortDates=false,exchange=false}) {
  if(points.length<2) return '<div class="empty">At least two valid observations are needed to draw this chart.</div>';
  const limits=scale(points,series.map(s=>s.key),mode,baseline);
  const first=points[0].timestamp,last=points.at(-1).timestamp;
  if(!limits || first===last) return '<div class="empty">At least two distinct observations are needed.</div>';
  function svg(width,height,mobile) {
    const left=mobile?62:82,right=width-13,top=15,bottom=height-39;
    const x=t=>left+(t-first)/(last-first)*(right-left);
    const y=v=>bottom-(v-limits.low)/(limits.high-limits.low)*(bottom-top);
    const dates=exchange?exchangeDate:shortDates?parisHour:parisDate;
    const count=mobile?4:5;
    const axis=Array.from({length:count},(_,i)=>{
      const value=limits.low+(limits.high-limits.low)*i/(count-1),yy=y(value);
      return '<path class="chart-grid" d="M'+left+' '+yy+'H'+right+'"/>'+
        '<text x="'+(left-6)+'" y="'+(yy+4)+'" text-anchor="end">'+esc(yFormat(value))+'</text>';
    }).join('');
    const reference=Number.isFinite(limits.baseline)&&limits.baseline>=limits.low&&limits.baseline<=limits.high?
      '<path class="chart-reference" d="M'+left+' '+y(limits.baseline)+'H'+right+'"/>':'';
    const labels=[0,.5,1].map((part,i)=>{
      const stamp=first+(last-first)*part;
      return '<text x="'+x(stamp)+'" y="'+(height-11)+'" text-anchor="'+['start','middle','end'][i]+'">'+
        esc(dates.format(stamp))+'</text>';
    }).join('');
    const paths=series.map(({key,style})=>{
      const path=points.map((point,i)=>
        (!i||point.timestamp-points[i-1].timestamp>gap?'M':'L')+x(point.timestamp).toFixed(2)+' '+y(point[key]).toFixed(2)).join(' ');
      const latest=points.at(-1);
      return '<path class="chart-line '+style+'" d="'+path+'"/>'+
        '<circle class="chart-point '+style+'" cx="'+x(latest.timestamp)+'" cy="'+y(latest[key])+'" r="3"/>';
    }).join('');
    return '<svg class="chart '+(mobile?'chart-small':'chart-wide')+'" viewBox="0 0 '+width+' '+height+
      '" role="img" aria-label="'+esc(description)+'"><title>'+esc(description)+'</title>'+axis+reference+paths+labels+'</svg>';
  }
  return svg(780,246,false)+svg(320,180,true);
}
function equityChart(points,{mode='standard',baseline=null,range='week'}={}) {
  const returns=mode==='return'&&points.length?points.map(p=>({...p,return:p.equity/points[0].equity-1})):points;
  return chart({points:returns,series:[{key:mode==='return'?'return':'equity',style:'paper-line'}],
    yFormat:mode==='return'?signedPct:usd,gap:3*3600000,mode,baseline:mode==='return'?0:baseline,
    shortDates:range==='day',description:mode==='zoom'?'Zoomed hourly paper equity in US dollars. Paris time. Gaps over three hours are broken.':
      mode==='return'?'Hourly paper equity return since the first visible observation. Paris time. Gaps over three hours are broken.':
      (baseline>0?'Hourly paper equity in US dollars on a baseline-aware scale.':
        'Hourly paper equity in US dollars on the observed scale because starting capital is unavailable.')+
        ' Paris time. Gaps over three hours are broken.'});
}
function benchmarkChart(result) {
  const points=result.points.map(p=>({timestamp:Date.parse(p.date+'T12:00:00Z'),account:p.account/100-1,spy:p.spy/100-1}));
  return chart({points,series:[{key:'account',style:'paper-line'},{key:'spy',style:'spy-line'}],
    yFormat:signedPct,gap:4*86400000,mode:'return',baseline:0,exchange:true,
    description:'Matched post-close cumulative returns for paper equity and SPY unadjusted IEX price. Exchange session dates. Gaps over four days are broken.'});
}
module.exports={hourlySeries,selectRange,scale,equityChart,benchmarkChart,ranges};
