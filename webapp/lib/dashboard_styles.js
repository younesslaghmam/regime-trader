module.exports = `
:root{color-scheme:dark;--bg:#0b1118;--panel:#111a24;--raised:#162230;--line:#263747;--text:#edf3f9;--muted:#a9bbcc;--green:#65dfb0;--mint:#9aefce;--red:#ffa1aa;--amber:#ffd08c;--purple:#c9b8ff;--pad:clamp(12px,2.4vw,48px);--gap:clamp(12px,1.3vw,24px)}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:clamp(14px,.45vw + 10px,16px)/1.5 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
a{color:var(--mint);text-decoration:none}
a:hover{text-decoration:underline;text-underline-offset:.25em}
:focus-visible{outline:2px solid #9deccd;outline-offset:3px;border-radius:4px}
.skip{position:fixed;top:.75rem;left:var(--pad);z-index:5;transform:translateY(-200%);background:var(--raised);padding:.65rem 1rem}
.skip:focus{transform:none}
.topbar,.nav-inner{padding-inline:var(--pad)}
.topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:64px;background:#0d151e;border-bottom:1px solid var(--line);padding-block:10px}
.brand{display:flex;align-items:center;gap:12px;font-weight:720;font-size:1.04rem;letter-spacing:-.02em}
.mark{display:flex;align-items:flex-end;justify-content:center;gap:3px;width:33px;height:33px;border-radius:9px;background:#193b35;border:1px solid #38594e;padding:8px;flex:none}
.mark i{width:3px;display:block;background:var(--green);height:44%;border-radius:1px}
.mark i:nth-child(2){height:70%}.mark i:last-child{height:100%}
.header-tools,.status-list,.legend,.foot,.top{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
.header-tools{justify-content:flex-end}
.refresh{display:inline-flex;align-items:center;padding:6px 11px;border:1px solid #3c5262;border-radius:7px;min-height:36px;color:var(--text);background:var(--raised);white-space:nowrap}
.navigation{position:sticky;z-index:3;top:0;background:#0e1721;border-bottom:1px solid var(--line)}
.nav-inner{display:flex;align-items:stretch;flex-wrap:wrap;column-gap:clamp(10px,1.6vw,30px)}
.navigation a{padding:.75rem .18rem .66rem;border-bottom:2px solid transparent;color:var(--muted);white-space:nowrap;font-size:.88rem;font-weight:650}
.navigation a:hover,.navigation a:focus-visible{border-bottom-color:var(--green);color:var(--text)}
main{padding:clamp(16px,2vw,34px) var(--pad) 36px}
main:focus{outline:none}
section[id],details[id]{scroll-margin-top:94px}
h1,h2,h3,p,dl,ol,ul,figure{margin:0}
h1{font-size:clamp(1.55rem,2.1vw,2.6rem);line-height:1.17;letter-spacing:-.035em;font-weight:740}
h2{font-size:clamp(1.12rem,1.15vw,1.45rem);line-height:1.28;letter-spacing:-.02em;font-weight:700}
h3{font-size:1rem;font-weight:700}
p{line-height:1.52}
.muted,small,.field span:first-child,.eyebrow,.foot{color:var(--muted)}
.up,.ok{color:var(--green)}.down,.danger{color:var(--red)}.warn{color:var(--amber)}
.eyebrow{font-size:.77rem;letter-spacing:.065em;text-transform:uppercase;font-weight:700}
.intro{display:flex;justify-content:space-between;align-items:end;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.intro .muted{margin-top:5px}
.callout+section{margin-top:12px}
.status-list{margin-top:12px}
.pill{display:inline-flex;align-items:center;gap:7px;width:fit-content;padding:3px 8px;border:1px solid #3b5062;background:#182532;border-radius:6px;color:#d7e5ef;font-size:.77rem;font-weight:650;line-height:1.4;overflow-wrap:anywhere}
.pill.ok{background:#123129;color:#a6f2d5;border-color:#326254}.pill.warn{background:#352614;color:var(--amber);border-color:#6f5334}
.pill.danger{background:#3a202a;color:var(--red);border-color:#794452}
.status-dots .pill::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
.metrics,.workspace-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--gap);align-items:start}
.metrics{align-items:start}
.workspace-grid{margin-top:var(--gap)}
.wide{grid-column:span 2}
.workspace-grid #portfolio{grid-column:span 2}
.workspace-grid #activity{grid-column:1/-1}
.card{min-width:0;background:var(--panel);border:1px solid var(--line);border-radius:13px;padding:clamp(12px,1.15vw,22px)}
.card-head{display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:6px 14px;margin-bottom:12px}
.card-head p{margin-top:4px}
.equity-card{background:linear-gradient(115deg,#11251f 0%,#111d25 67%);border-color:#2b493e}
.equity{display:block;color:#f2fbf6;font-weight:760;font-size:clamp(2rem,4vw,4.35rem);line-height:1.12;letter-spacing:-.06em;margin:4px 0 14px;overflow-wrap:anywhere}
.field-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 12px}
.field-grid.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.field{min-width:0;display:grid;gap:3px;border-top:1px solid var(--line);padding-top:8px}
.field span:first-child{font-size:.8rem}
.field strong{font-size:clamp(.9rem,1vw,1.12rem);line-height:1.35;overflow-wrap:anywhere}
.field small{font-size:.76rem;overflow-wrap:anywhere}
.observation{display:flex;gap:6px 10px;align-items:center;flex-wrap:wrap;font-size:.8rem}
.engine-card .list{gap:2px}.engine-card .list div{padding:5px 0}.engine-card dd .pill{margin-left:4px}
.list{display:grid;gap:8px}.list div{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid var(--line)}
dt{color:var(--muted)}dd{margin:0;text-align:right;font-weight:600;overflow-wrap:anywhere;min-width:0}
.empty,.callout{border:1px solid var(--line);border-radius:8px;color:var(--muted);padding:11px 12px;background:#101923}
.callout.warn{color:var(--amber);border-color:#654a2e}
.stack>*+*{margin-top:12px}
.allocation-bar{display:flex;overflow:hidden;height:15px;background:#28394b;border-radius:5px;gap:2px;margin:12px 0}
.segment{min-width:0;flex:0 1 auto}
.key{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:8px;vertical-align:1px}
.asset-0{background:#63dcb4}.asset-1{background:#7faef7}.asset-2{background:#aa9bf5}.asset-3{background:#e8a776}.asset-4{background:#63afd0}.asset-5{background:#e8a1b7}.cash-color{background:#536b82}
.allocation-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));padding:0;gap:6px 14px;list-style:none}
.allocation-list li{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0;font-size:.84rem}
.allocation-list span{overflow-wrap:anywhere}.allocation-list strong{white-space:nowrap;font-size:.84rem}
.table{max-width:100%;overflow-x:auto;border:1px solid var(--line);border-radius:8px;scrollbar-color:#556b81 #111a24}
table{width:100%;border-collapse:collapse;font-size:.82rem}
th,td{text-align:right;padding:8px 10px;border-bottom:1px solid var(--line);white-space:nowrap}
th{color:var(--muted);font-weight:650;background:#15212e}
th:first-child,td:first-child{text-align:left}
tbody th{color:var(--text);background:transparent}
tbody tr:last-child>*{border-bottom:0}
tbody tr:hover{background:#172333}
td.wrap{white-space:normal;overflow-wrap:anywhere;min-width:6.25rem}
.cell-meta{display:block;font-weight:500;line-height:1.35;margin-top:3px}
.orders-table td,.orders-table th{white-space:normal}.orders-table td:last-child{width:37%}
.orders-table td:nth-child(2),.orders-table th:nth-child(2){text-align:left}
.chart{width:100%;display:block;max-height:280px;overflow:visible}
.chart text{fill:var(--muted);font:12px system-ui,sans-serif}
.chart-grid{fill:none;stroke:#334557;stroke-width:1}
.chart-reference{fill:none;stroke:#9db6c9;stroke-width:1.4;stroke-dasharray:4 4;vector-effect:non-scaling-stroke}
.chart-line{fill:none;stroke-width:2.4;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}
.paper-line{stroke:var(--green)}.spy-line{stroke:var(--purple)}
.chart-line.spy-line{stroke-dasharray:6 4}.chart-point.paper-line{fill:var(--green)}.chart-point.spy-line{fill:var(--purple)}
.chart-area{fill:#51c6a216}.chart-small{display:none}
.legend{font-size:.8rem}.legend .key{background:var(--green)}.legend .spy-key{background:var(--purple);width:12px;height:4px;vertical-align:3px}
figcaption,.note{font-size:.8rem;color:var(--muted);overflow-wrap:anywhere}
details{border:1px solid var(--line);border-radius:8px;background:#101923;min-width:0}
summary{cursor:pointer;padding:9px 12px;font-weight:650;color:#d7e6f3;min-height:38px;overflow-wrap:anywhere}
summary:hover{background:#182635;border-radius:8px}
details[open] summary{border-bottom:1px solid var(--line)}
.detail-body{padding:12px}.detail-body>section>*+*{margin-top:10px}
.detail-body .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:8px}
.tile{border:1px solid var(--line);padding:8px;border-radius:6px;min-width:0}.tile strong{display:block;overflow-wrap:anywhere}
.list-plain{padding-left:20px;overflow-wrap:anywhere}.list-plain li+li{margin-top:4px}
.detail-regions{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--gap);margin-top:var(--gap);min-width:0}
.detail-region{width:100%;background:var(--panel);border-radius:12px}
.detail-region>summary{padding:13px 18px;font-size:1rem;min-height:48px;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px}
.detail-region>summary::-webkit-details-marker{display:none}
.detail-region>summary::after{content:"＋";font-size:1.15rem;color:var(--mint);line-height:1}
.detail-region[open]>summary::after{content:"−"}
.detail-region>.detail-body{padding:clamp(12px,1.3vw,24px)}
.detail-columns{display:grid;grid-template-columns:minmax(0,2fr) minmax(280px,1fr);gap:clamp(16px,2vw,32px)}
.detail-columns>*{min-width:0}
.chart-controls{display:flex;gap:5px;flex-wrap:wrap}
.chart-choice{display:inline-flex;align-items:center;min-height:38px;padding:5px 10px;border:1px solid var(--line);border-radius:7px;color:var(--muted);font-size:.8rem;font-weight:650}
.chart-choice:hover,.chart-choice.selected{color:var(--text);background:#213747;border-color:#4b6a78;text-decoration:none}
.chart-choice.selected{box-shadow:inset 0 -2px var(--green)}
.benchmark-teaser{border-top:1px solid var(--line);padding-top:12px;display:grid;gap:8px}
.benchmark-teaser h3 small{font-weight:500;font-size:.75rem}
.weight-track{display:block;width:100%;min-width:64px;height:5px;margin-top:3px;background:#28394b;border-radius:4px;overflow:hidden}
.weight-track i{display:block;height:100%;background:var(--green);border-radius:4px}
.target-track i{background:var(--purple)}
.weight-value{font-variant-numeric:tabular-nums}
.mobile-table-hint{display:none}
.research-compare{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
.research-compare>div{border:1px solid var(--line);border-radius:8px;padding:10px;min-width:0}
.research-compare strong{display:block;overflow-wrap:anywhere}
.compare-track{display:block;height:7px;background:#263747;border-radius:4px;overflow:hidden;margin-top:6px}
.compare-track i{display:block;height:100%;background:var(--green);border-radius:4px}
.compare-track i.negative{background:var(--red)}
footer{padding-top:20px;color:var(--muted);font-size:.8rem}
@media(max-width:1279px){.metrics,.workspace-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.metrics .engine-card{grid-column:span 2}.metrics .engine-card .list{grid-template-columns:repeat(3,minmax(0,1fr))}.workspace-grid .wide{grid-column:span 2}}
@media(max-width:900px){.detail-columns{grid-template-columns:minmax(0,1fr)}.research-compare{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:700px){.metrics,.workspace-grid{grid-template-columns:minmax(0,1fr)}.workspace-grid .wide,.metrics .engine-card,.workspace-grid #portfolio,.workspace-grid #activity{grid-column:auto}.metrics .engine-card .list{grid-template-columns:repeat(2,minmax(0,1fr))}.chart-wide{display:none}.chart-small{display:block}.chart text{font-size:11px}.navigation a{padding:.55rem .13rem .5rem}.nav-inner{column-gap:10px}section[id],details[id]{scroll-margin-top:108px}.chart-choice{min-height:42px}.research-compare{grid-template-columns:minmax(0,1fr)}.mobile-table-hint{display:block;color:var(--muted);font-size:.77rem}}
@media(max-width:390px){.topbar{align-items:flex-start}.header-tools{gap:4px}.brand{gap:7px}.brand,.refresh{font-size:.85rem}.mark{width:27px;height:27px;padding:6px}.nav-inner{column-gap:8px}.navigation a{font-size:.75rem}.field-grid.three{grid-template-columns:repeat(2,minmax(0,1fr))}.allocation-list{gap:6px 8px}.list div{gap:6px}.metrics .engine-card .list{grid-template-columns:1fr}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important}}
`;
