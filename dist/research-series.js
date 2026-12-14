const ResearchSeries=(()=>{
  const finite=Number.isFinite,mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  const variables={
    temperature_2m:["Temperature","°C"],precipitation:["Precipitation","mm"],
    relative_humidity_2m:["Relative humidity","%"],pressure_msl:["Mean sea-level pressure","hPa"],
    wind_speed_10m:["Wind speed","km/h"],cloud_cover:["Cloud cover","%"]
  };
  const colors={GFS:"#2563EB",ECMWF:"#0F766E",ICON:"#EA580C"};
  function ranks(values){
    const order=values.map((v,i)=>[v,i]).sort((a,b)=>a[0]-b[0]),out=[];
    for(let i=0;i<order.length;){let j=i+1;while(j<order.length&&order[j][0]===order[i][0])j++;
      for(let k=i;k<j;k++)out[order[k][1]]=(i+j+1)/2;i=j;}
    return out;
  }
  function stats(values){
    const a=values.filter(finite).sort((a,b)=>a-b),n=a.length;
    if(!n)return {};
    const m=mean(a),variance=n>1?a.reduce((s,v)=>s+(v-m)**2,0)/(n-1):null;
    return {N:n,"Missing (%)":100*(1-n/values.length),Mean:m,Median:(a[(n-1)>>1]+a[n>>1])/2,
      Minimum:a[0],Maximum:a.at(-1),"Sample SD":variance===null?null:Math.sqrt(variance),"Sample variance":variance};
  }
  async function compare(city,time,o,json){
    const field=o.variable,[label,unit]=variables[field];
    const run=o.run?Date.parse(o.run+"Z")/1000:null;
    if(o.run&&(!finite(run)||run>Date.now()/1000||run%21600))throw Error("Choose a past UTC run at 00, 06, 12 or 18 UTC.");
    const anchor=run??Math.ceil(Date.parse(time+"+05:30")/3600000)*3600;
    const hours=Array.from({length:o.hours},(_,i)=>anchor+i*3600),dates=hours.map(t=>new Date(t*1000).toISOString().slice(0,10));
    const results=await Promise.allSettled(o.models.map(async name=>{
      const data=await json(run?"https://single-runs-api.open-meteo.com/v1/forecast":"https://api.open-meteo.com/v1/forecast",{latitude:city.lat,longitude:city.lon,
        models:AtlasData.modelIds[name],hourly:field,timezone:"GMT",timeformat:"unixtime",...(run?{run:o.run}:{start_date:dates[0],end_date:new Date((hours.at(-1)+3600)*1000).toISOString().slice(0,10)})});
      if(data.hourly_units?.[field]!==unit)throw Error("Unexpected units for "+name);
      const map=new Map(data.hourly.time.map((t,i)=>[t,data.hourly[field][i]]));
      const y=[];
      for(let i=0;i<hours.length;i+=o.step){
        const group=hours.slice(i,i+o.step).map(t=>map.get(field==="precipitation"?t+3600:t));
        y.push(group.length===o.step&&group.every(finite)?(field==="precipitation"?group.reduce((s,v)=>s+v,0):mean(group)):null);
      }
      if(!y.some(finite))throw Error("No matching samples for "+name);
      return {name,y,grid:[data.latitude,data.longitude]};
    }));
    const runs=results.filter(r=>r.status==="fulfilled").map(r=>r.value);
    if(!runs.length)throw Error("No aligned model forecasts for this variable and period.");
    const x=hours.filter((_,i)=>i%o.step===0).map(t=>new Date(t*1000).toISOString()),traces=[];
    const lo=[],hi=[],avg=[],sd=[],delta=[];
    for(let i=0;i<x.length;i++){
      const a=runs.map(r=>r.y[i]);
      const complete=a.length>=2&&a.length===o.models.length&&a.every(finite),m=complete?mean(a):null;
      lo.push(complete?Math.min(...a):null);hi.push(complete?Math.max(...a):null);avg.push(m);
      sd.push(complete?Math.sqrt(mean(a.map(v=>(v-m)**2))):null);delta.push(complete?hi[i]-lo[i]:null);
    }
    if(avg.some(finite)){
      traces.push({name:"Minimum",type:"scatter",mode:"lines",x,y:lo,line:{width:0},showlegend:false,hoverinfo:"skip"},
        {name:"Min–max spread",type:"scatter",mode:"lines",x,y:hi,line:{width:0},fill:"tonexty",fillcolor:"rgba(112,137,156,.20)",hoverinfo:"skip"});
    }
    for(const r of runs)traces.push({type:"scatter",mode:"lines+markers",marker:{size:4},name:r.name,x,y:r.y,line:{color:colors[r.name],width:2.5}});
    if(avg.some(finite))traces.push({type:"scatter",mode:"lines",name:"Model mean",x,y:avg,line:{dash:"dot",color:"#89999f"},customdata:sd.map((v,i)=>[v,delta[i]]),
      hovertemplate:"Mean %{y:.2f} "+unit+"<br>Model SD %{customdata[0]:.2f}<br>Max difference %{customdata[1]:.2f}<extra></extra>"});
    const missing=o.models.filter(n=>!runs.some(r=>r.name===n));
    return {traces,layout:{hovermode:"x unified",xaxis:{title:{text:"Valid interval start (UTC)"}},yaxis:{title:{text:label+" ("+unit+")"}}},
      note:"Open-Meteo operational forecast · "+o.step+" h "+(field==="precipitation"?"sum":"mean")+" from hourly samples · "+x[0]+" to "+new Date((hours.at(-1)+3600)*1000).toISOString()+
        (run?" · Initialized "+o.run+" UTC · leads 0–"+o.hours+" h.":". Run initialization and lead time unavailable in the stitched series.")+(missing.length?" Missing: "+missing.join(", ")+".":""),
      summary:delta.some(finite)?{"Peak model difference":Math.max(...delta.filter(finite)),"Mean inter-model SD":mean(sd.filter(finite))}:{},
      dataset:x.map((time,i)=>Object.fromEntries([["time_utc",time],...(run?[["model_init_utc",o.run+"Z"],["lead_hours",(Date.parse(time)/1000-run)/3600]]:[]),...runs.map(r=>[r.name,r.y[i]]),["mean",avg[i]],["model_sd",sd[i]],["max_difference",delta[i]]])),
      grids:runs.map(r=>({model:r.name,latitude:r.grid[0],longitude:r.grid[1]})),units:unit};
  }
  return {variables,colors,ranks,stats,compare};
})();
