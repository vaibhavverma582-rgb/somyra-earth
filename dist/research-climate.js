/* Monthly POWER records are calendar-month means. Totals and climatologies
   are aggregated over identical months; incomplete seasons stay missing. */
const ResearchClimate=(()=>{
  const days=(y,m)=>new Date(Date.UTC(y,m,0)).getUTCDate();
  const finite=Number.isFinite;
  const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
  function period(y,m,unit){
    if(unit==="annual")return [String(y),12];
    if(unit==="seasonal")return [[y+(m===12?1:0),["DJF","MAM","JJA","SON"][Math.floor((m%12)/3)]].join(" "),3];
    return [y+"-"+String(m).padStart(2,"0"),1];
  }
  // Inverse normal approximation (Abramowitz & Stegun 26.2.23).
  function quantile(p){
    const t=Math.sqrt(-2*Math.log(Math.min(p,1-p)));
    const v=t-(2.515517+.802853*t+.010328*t*t)/(1+1.432788*t+.189269*t*t+.001308*t*t*t);
    return p<.5?-v:v;
  }
  function result(id,data,opts){
    const {start,end,unit}=opts;
    const first=Number(start.slice(0,4)),last=Number(end.slice(0,4));
    const params=data.properties.parameter,fill=data.header.fill_value;
    function read(k,y,m){const v=params[k][String(y)+String(m).padStart(2,"0")];return finite(v)&&v!==fill?v:null;}
    const baseline={};
    for(const k of ["T2M","PRECTOTCORR"])baseline[k]=Array.from({length:12},(_,i)=>
      Array.from({length:30},(_,j)=>read(k,1991+j,i+1)).filter(finite));
    const bins=new Map();
    for(let y=first;y<=last;y++)for(let m=1;m<=12;m++){
      const month=y+"-"+String(m).padStart(2,"0");
      if(month<start||month>end)continue;
      const [label,size]=period(y,m,id===24?"monthly":unit);
      if(!bins.has(label))bins.set(label,{size,months:[]});
      bins.get(label).months.push({y,m,n:days(y,m),t:read("T2M",y,m),p:read("PRECTOTCORR",y,m)});
    }
    const x=[],temp=[],rain=[],ta=[],ra=[],normal=[],spi=[];
    for(const [label,b] of bins){
      const ms=b.months,complete=ms.length===b.size,nd=ms.reduce((s,v)=>s+v.n,0);
      function aggregate(k,baselineKey,clim){
        if(!complete)return null;
        let sum=0;
        for(const v of ms){
          const ref=baseline[baselineKey][v.m-1];
          const val=clim?(ref.length===30?mean(ref):null):v[k];
          if(!finite(val))return null;sum+=val*v.n;
        }
        return k==="t"?sum/nd:sum;
      }
      const t=aggregate("t","T2M",false),tn=aggregate("t","T2M",true),p=aggregate("p","PRECTOTCORR",false),pn=aggregate("p","PRECTOTCORR",true);
      x.push(label);temp.push(t);rain.push(p);normal.push(tn);ta.push(finite(t)&&finite(tn)?t-tn:null);ra.push(finite(p)&&finite(pn)?p-pn:null);
      const v=ms[0],ref=baseline.PRECTOTCORR[v.m-1];
      // Compare actual monthly totals (including leap February) against baseline totals.
      const refTotals=Array.from({length:30},(_,j)=>{const a=read("PRECTOTCORR",1991+j,v.m);return finite(a)?a*days(1991+j,v.m):null;});
      if(finite(p)&&ref.length===30&&new Set(refTotals).size>1){
        const rank=refTotals.filter(a=>a<p).length+.5*refTotals.filter(a=>a===p).length;
        spi.push(quantile((rank+.5)/31));
      }else spi.push(null);
    }
    const series=(name,y,type="scatter")=>({name,x,y,type,...(type==="scatter"?{mode:"lines+markers"}:{})});
    let traces,axis,layout={};
    if(id===13){traces=[series("Temperature departure",ta,"bar")];axis="Temperature departure (°C)";}
    if(id===14){traces=[series("Rainfall departure",ra,"bar")];axis="Rainfall departure (mm)";}
    if(id===15){traces=[series("Temperature",temp),series("1991–2020 mean",normal)];axis="Temperature (°C)";}
    if(id===21){traces=[{...series("Precipitation",rain,"bar"),yaxis:"y2"},series("Temperature",temp)];axis="Temperature (°C)";layout.yaxis2={title:{text:"Precipitation (mm)"},overlaying:"y",side:"right",showgrid:false};}
    if(id===22){
      traces=[series("Temperature",temp)];axis="Temperature (°C)";
      const pairs=temp.map((v,i)=>[i,v]).filter(p=>finite(p[1]));
      if(pairs.length>=2){const mx=mean(pairs.map(p=>p[0])),my=mean(pairs.map(p=>p[1]));
        const slope=pairs.reduce((s,[i,v])=>s+(i-mx)*(v-my),0)/pairs.reduce((s,[i])=>s+(i-mx)**2,0);
        traces.push(series("OLS trend",x.map((_,i)=>my+(i-mx)*slope)));}
    }
    if(id===23){const limit=Math.max(.01,...ta.filter(finite).map(Math.abs));traces=[{type:"heatmap",x,y:["Temperature anomaly"],z:[ta],zmin:-limit,zmax:limit,colorscale:[[0,"#254798"],[.5,"#f5f3ec"],[1,"#a22a20"]],colorbar:{title:{text:"°C"}}}];axis="";}
    if(id===24){traces=[series("SPI-1",spi,"bar")];axis="Standardized index";}
    if(!traces.some(t=>(t.z?.flat()||t.y).some(finite)))throw Error("No complete periods with sufficient data in this range.");
    layout.xaxis={title:{text:"Calendar period"},type:"category"};layout.yaxis={title:{text:axis}};
    const note="NASA POWER historical gridded meteorology · "+start+" to "+end+" · "+(id===24?"monthly":unit)+" · 1991–2020 reference. "+
      (id===24?"Empirical SPI-1, midrank normal scores from 30 same-month precipitation totals.":"Temperature weighted by days; precipitation summed from monthly mean daily rates.");
    return {traces,layout,note};
  }
  return {result};
})();
