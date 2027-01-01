const {esc,num,tick,usd,signedPct} = require('./dashboard_format');
const date = new Intl.DateTimeFormat('en-US',{timeZone:'Europe/Paris',month:'short',day:'numeric'});
const utcDate = new Intl.DateTimeFormat('en-US',{timeZone:'UTC',month:'short',day:'numeric'});

function hourlySeries(rows) {
  const valid=new Map();
  for (const row of rows) {
    const timestamp=tick(row.observed_at), equity=num(row.equity);
    if(timestamp!==null && equity>0) valid.set(timestamp,equity);
  }
  return [...valid].sort((a,b)=>a[0]-b[0]).map(([timestamp,equity])=>({timestamp,equity}));
}

function chart({points,series,yFormat,description,gap,sessionDates=false}) {
  if(points.length<2) return '<div class="empty">At least two valid observations are needed to draw this chart.</div>';
  const all=points.flatMap(point=>series.map(line=>point[line.key]));
  const min=Math.min(...all), max=Math.max(...all);
  const step=Math.max((max-min)/4,sessionDates ? .0005 : .05);
  const low=min-step*.45, high=max+step*.45;
  const first=points[0].timestamp, last=points.at(-1).timestamp;
  const axisDate=sessionDates?utcDate:date;
  function svg(width,height,mobile) {
    const left=mobile?55:76,right=width-13,top=14,bottom=height-36;
    const x=t=>left+(t-first)/(last-first)*(right-left);
    const y=v=>bottom-(v-low)/(high-low)*(bottom-top);
    const ticks=Array.from({length:mobile?4:5},(_,i)=>i);
    // Format tick labels at the plotted coordinates to avoid chart/label drift.
    const grid=ticks.map((_,i)=>{
      const v=low+(high-low)*i/(ticks.length-1), yy=y(v);
      return '<path class="chart-grid" d="M'+left+' '+yy+'H'+right+'"/>'+
        '<text x="'+(left-7)+'" y="'+(yy+4)+'" text-anchor="end">'+esc(yFormat(v))+'</text>';
    }).join('');
    const dates=[0,.5,1].map((part,i)=>{
      const t=first+(last-first)*part;
      return '<text x="'+x(t)+'" y="'+(height-10)+'" text-anchor="'+['start','middle','end'][i]+'">'+
        esc(axisDate.format(t))+'</text>';
    }).join('');
    const paths=series.map(({key,style})=>{
      const path=points.map((point,i)=>{
        const start=!i || point.timestamp-points[i-1].timestamp>gap;
        return (start?'M':'L')+x(point.timestamp).toFixed(2)+' '+y(point[key]).toFixed(2);
      }).join(' ');
      const lastPoint=points.at(-1);
      const area=series.length===1 && points.every((p,i)=>!i || p.timestamp-points[i-1].timestamp<=gap)?
        '<path class="chart-area" d="'+path+' L'+right+' '+bottom+' L'+left+' '+bottom+' Z"/>':'';
      const gaps=points.filter((p,i)=>(i===0 || p.timestamp-points[i-1].timestamp>gap) &&
        (i===points.length-1 || points[i+1].timestamp-p.timestamp>gap));
      const dots=[...new Set([...gaps,lastPoint])].map(p=>
        '<circle class="chart-point '+style+'" cx="'+x(p.timestamp)+'" cy="'+y(p[key])+'" r="3"/>').join('');
      return area+'<path class="chart-line '+style+'" d="'+path+'"/>'+dots;
    }).join('');
    return '<svg class="chart '+(mobile?'chart-small':'chart-wide')+'" viewBox="0 0 '+width+' '+height+
      '" role="img" aria-label="'+esc(description)+'">'+grid+paths+dates+'</svg>';
  }
  return svg(780,246,false)+svg(320,180,true);
}

function equityChart(points) {
  return chart({points,series:[{key:'equity',style:'paper-line'}],yFormat:usd,gap:3*3_600_000,
    description:'Hourly paper equity in US dollars. The chart uses Paris dates and breaks at gaps over three hours.'});
}
function benchmarkChart(result) {
  const points=result.points.map(p=>({timestamp:Date.parse(p.date),account:p.account/100-1,spy:p.spy/100-1}));
  return chart({points,series:[{key:'account',style:'paper-line'},{key:'spy',style:'spy-line'}],
    yFormat:signedPct,gap:4*86_400_000,sessionDates:true,
    description:'Cumulative percentage change for the paper account and SPY, using matched exchange session observations.'});
}

module.exports={hourlySeries,equityChart,benchmarkChart};
