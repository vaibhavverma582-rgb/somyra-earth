/* Scientific diagnostics use the selected point and explicitly labelled data sources. */
const AtlasScience=(()=>{
  const groups=[
    ["Atmospheric structure",["Skew-T Log-P Diagram","Wind Rose Diagram","Wind Hodograph","Vertical Wind Shear Profile","Temperature & Dew Point Profile","CAPE & CIN Graph"]],
    ["Forecast statistics",["Time-Series Line Graph","Histogram","Box and Whisker Plot","Scatter Plot","Correlation Heatmap","Linear Regression & Trend Graph"]],
    ["Climate",["Temperature Anomaly Graph","Rainfall Anomaly Graph","Seasonal Variation Graph"]],
    ["Model evaluation",["GFS vs ECMWF vs ICON Comparison Graph","Forecast vs Observed Graph","RMSE, MAE & Bias Comparison Bar Chart","Taylor Diagram"]],
    ["Space and time",["Hovmöller Diagram"]]
  ];
  const levels=[1000,925,850,700,600,500,400,300,250,200],models=["GFS","ECMWF","ICON"];
  const finite=Number.isFinite,avg=a=>a.reduce((sum,x)=>sum+x,0)/a.length;
  const line=(name,x,y,extra={})=>({type:"scatter",mode:"lines",name,x,y,...extra});
  const cart=(traces,x,y,note,layout={})=>({traces,note,layout:{xaxis:{title:{text:x}},yaxis:{title:{text:y}},...layout}});
  const validPairs=(a,b)=>a.map((v,i)=>[v,b[i]]).filter(p=>p.every(finite));
  function moments(p){
    const x=avg(p.map(v=>v[0])),y=avg(p.map(v=>v[1]));
    let xx=0,yy=0,xy=0;
    for(const [a,b] of p){xx+=(a-x)**2;yy+=(b-y)**2;xy+=(a-x)*(b-y);}
    return {x,y,slope:xx?xy/xx:null,r:xx&&yy?Math.max(-1,Math.min(1,xy/Math.sqrt(xx*yy))):null,sx:Math.sqrt(xx/(p.length-1)),sy:Math.sqrt(yy/(p.length-1))};
  }
  const cache=new Map();
  let activeSignal;
  const checks=new WeakMap();
  function checkedAt(signal,at){if(signal&&at)checks.set(signal,Math.max(at,checks.get(signal)||0));}

  // Each chart can release its subscription independently of other charts.
  const waiting=[];
  let running=0;
  function drain(){
    while(running<4&&waiting.length){
      const next=waiting.shift();running++;
      next().finally(()=>{running--;drain();});
    }
  }
  function subscribe(entry,signal,current){
    entry.users++;
    return new Promise((resolve,reject)=>{
      let released=false;
      const release=()=>{
        if(released)return;
        released=true;signal?.removeEventListener("abort",abort);
        if(--entry.users===0&&!entry.done)entry.controller.abort();
      };
      const abort=()=>{release();reject(signal.reason);};
      entry.promise.then(value=>{
        if(!released&&!current)checkedAt(signal,entry.at);
        release();resolve(value);
      },error=>{release();reject(error);});
      if(signal?.aborted)abort();else signal?.addEventListener("abort",abort,{once:true});
    });
  }
  function json(url,params,validate){
    const key=url+"?"+new URLSearchParams(params),signal=activeSignal;
    let entry=cache.get(key);
    const ttl=params.current?300000:900000;
    if(!entry||entry.controller.signal.aborted||(entry.done&&Date.now()-entry.at>=ttl)){
      entry={controller:new AbortController(),users:0,done:false};
      entry.promise=new Promise((resolve,reject)=>{
        waiting.push(async()=>{
          try{
            entry.controller.signal.throwIfAborted();
            const response=await fetch(key,{signal:AbortSignal.any([entry.controller.signal,AbortSignal.timeout(35000)])});
            if(!response.ok)throw Error("Data source returned HTTP "+response.status+".");
            const data=response.status===204?[]:await response.json();
            validate?.(data);
            entry.done=true;entry.at=Date.now();resolve(data);
          }catch(e){if(cache.get(key)===entry)cache.delete(key);reject(e);}
        });
      });
      cache.set(key,entry);drain();
      if(cache.size>48)cache.delete(cache.keys().next().value);
    }
    return subscribe(entry,signal,params.current);
  }
  function forecast(city,hourly,params={}){
    return json("https://api.open-meteo.com/v1/forecast",{latitude:city.lat,longitude:city.lon,timezone:"Asia/Kolkata",models:"gfs_global",hourly,...params});
  }
  function requireData(ok,msg){if(!ok)throw Error(msg);}
  function readIgra(text,city){
    const soundings=[];let sounding;
    function number(row,start,end,scale=1){
      const field=row.slice(start,end).trim(),v=Number(field);
      return field&&finite(v)&&v!==-9999&&v!==-8888?v/scale:null;
    }
    for(const row of text.split(/\r?\n/)){
      if(row.startsWith("#")){
        sounding=null;
        const lat=number(row,55,62,10000),lon=number(row,63,71,10000),hour=number(row,24,26);
        if(!finite(lat)||!finite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||hour===null||hour<0||hour>23)continue;
        const rad=Math.PI/180,dist=2*6371*Math.asin(Math.min(1,Math.sqrt(Math.sin((lat-city.lat)*rad/2)**2+
          Math.cos(lat*rad)*Math.cos(city.lat*rad)*Math.sin((lon-city.lon)*rad/2)**2)));
        if(dist>50)continue;
        const stamp=row.slice(13,17)+"-"+row.slice(18,20)+"-"+row.slice(21,23)+"T"+row.slice(24,26)+":00Z";
        if(!finite(Date.parse(stamp)))continue;
        sounding={station:row.slice(1,12),stamp,lat,lon,dist,rows:[]};soundings.push(sounding);
      }else if(sounding&&row.length>=51){
        const p=number(row,9,15,100),t=number(row,22,27,10),depression=number(row,34,39,10);
        if(!finite(p)||p<=0||p>1100)continue;
        const speed=number(row,46,51,10),dir=number(row,40,45),valid=finite(speed)&&speed>=0&&finite(dir)&&dir>=0&&dir<=360,angle=dir*Math.PI/180;
        sounding.rows.push({p,t,d:finite(t)&&finite(depression)&&depression>=0?t-depression:null,z:number(row,16,21),u:valid?-speed*Math.sin(angle):null,v:valid?-speed*Math.cos(angle):null});
      }
    }
    const valid=soundings.filter(s=>s.rows.length>=2).sort((a,b)=>b.stamp.localeCompare(a.stamp));
    requireData(valid.length,"No usable IGRA soundings within 50 km. Select the station coordinates or import another file.");
    return valid;
  }
  async function profile(id,city,time,observation){
    let rows,note;
    if(observation){rows=observation.rows.slice().sort((a,b)=>b.p-a.p);note="NOAA IGRA observed radiosonde · "+observation.station+" · "+observation.stamp+" · "+observation.lat+"°, "+observation.lon+"° · "+observation.dist.toFixed(1)+" km from selected point.";
    }else{
    const fields=["temperature","dew_point","wind_speed","wind_direction","geopotential_height"];
    const variables=levels.flatMap(p=>fields.map(f=>f+"_"+p+"hPa"));
    const date=time.slice(0,10),h=(await forecast(city,["surface_pressure",...variables].join(","),{start_date:date,end_date:date,wind_speed_unit:"ms"})).hourly;
    const i=h.time.indexOf(time.slice(0,16));requireData(i>=0&&finite(h.surface_pressure[i]),"Selected forecast hour has no sounding.");
    rows=levels.filter(p=>p<=h.surface_pressure[i]).map(p=>{
      const [t,d,s,dir,z]=fields.map(f=>h[f+"_"+p+"hPa"]?.[i]);
      const angle=dir*Math.PI/180,valid=finite(s)&&finite(dir);
      return {p,t,d,z,u:valid?-s*Math.sin(angle):null,v:valid?-s*Math.cos(angle):null};
    });
    note="NOAA GFS via Open-Meteo · "+time.replace("T"," ")+" IST · above-ground pressure levels.";
    }
    const sounding=chart=>({...chart,units:{pressure:"hPa",temperature:"°C",dew_point:"°C",geopotential_height:"m",u:"m/s",v:"m/s"},
      dataset:rows.map(r=>({valid_time:observation?.stamp||time+"+05:30",pressure:r.p,temperature:r.t,dew_point:r.d,geopotential_height:r.z,u:r.u,v:r.v}))});
    if(id===3||id===4){
      const winds=rows.filter(o=>[o.u,o.v,o.z].every(finite)).sort((a,b)=>a.z-b.z);
      requireData(winds.length>=2,"Insufficient valid wind levels.");
      if(id===3)return sounding(cart([line("Wind vector",winds.map(o=>o.u),winds.map(o=>o.v),{mode:"lines+markers",text:winds.map(o=>o.p+" hPa")})],"Eastward u (m/s)","Northward v (m/s)",note,{yaxis:{title:{text:"Northward v (m/s)"},scaleanchor:"x"}}));
      const shear=[],height=[];
      for(let j=1;j<winds.length;j++){const a=winds[j-1],b=winds[j],dz=b.z-a.z;if(dz<=0)continue;
        shear.push(1000*Math.hypot(b.u-a.u,b.v-a.v)/dz);height.push((a.z+b.z)/2000);}
      requireData(shear.length,"No layers have distinct heights.");
      return sounding(cart([line("Layer shear",shear,height,{mode:"lines+markers"})],"Vector shear (m/s per km)","Mid-layer geopotential height (km)",note));
    }
    requireData(rows.some(o=>finite(o.t)),"Temperature profile unavailable.");
    const skew=(t,p)=>finite(t)?t+(id===1?35*Math.log(1000/p):0):null;
    const traces=["t","d"].map((f,j)=>line(j?"Dew point":"Temperature",rows.map(o=>skew(o[f],o.p)),rows.map(o=>o.p),{mode:"lines+markers",customdata:rows.map(o=>o[f]),hovertemplate:"%{customdata:.1f} °C · %{y} hPa<extra>%{fullData.name}</extra>"}));
    return sounding(cart(traces,id===1?"Temperature at 1000 hPa (°C)":"Temperature (°C)","Pressure (hPa)",note,{
      yaxis:{type:"log",range:[Math.log10(1050),Math.log10(190)],tickvals:levels,title:{text:"Pressure (hPa)"}},
      shapes:id===1?Array.from({length:15},(_,i)=>{const t=-90+i*10;return {type:"line",xref:"x",yref:"y",x0:t,x1:skew(t,200),y0:1000,y1:200,layer:"below",line:{width:1,color:"#b6c9c4"}};}):[]
    }));
  }
  function hourlyGraph(id,h){
    requireData(h?.time?.length,"Hourly forecast unavailable for this location.");
    const t=h.temperature_2m||[],rh=h.relative_humidity_2m||[],speed=h.wind_speed_10m||[],dir=h.wind_direction_10m||[];
    const note="Open-Meteo hourly forecast · "+h.time[0]+" to "+h.time.at(-1)+" IST.";
    if(id===2){
      const bins=Array.from({length:4},()=>Array(16).fill(0));let count=0,calm=0;
      speed.forEach((v,i)=>{if(!finite(v)||v<0)return;if(v<1){calm++;count++;return;}if(!finite(dir[i])||dir[i]<0||dir[i]>360)return;
        count++;bins[v<10?0:v<20?1:v<40?2:3][Math.floor(((dir[i]+11.25)%360)/22.5)]++;});
      requireData(count,"No valid wind samples.");
      return {traces:bins.map((b,i)=>({type:"barpolar",name:["1–<10","10–<20","20–<40","≥40 km/h"][i],theta:b.map((_,j)=>j*22.5),width:22,r:b.map(n=>100*n/count)})),
        layout:{barmode:"stack",polar:{angularaxis:{rotation:90,direction:"clockwise"},radialaxis:{ticksuffix:"%"}}},note:note+" Meteorological direction from north. Calm (<1 km/h): "+(100*calm/count).toFixed(1)+"%."};
    }
    requireData(t.some(finite),"Temperature series unavailable.");
    if(id===7)return cart([line("Temperature",h.time,t),line("Dew point",h.time,h.dew_point_2m||[])],"Forecast time (IST)","Temperature (°C)",note);
    if(id===8)return cart([{type:"histogram",x:t.filter(finite),name:"Temperature"}],"Temperature (°C)","Hourly samples",note);
    if(id===9)return cart([{type:"box",x:h.time.map(d=>d.slice(0,10)),y:t,name:"Temperature",boxpoints:"outliers"}],"Forecast date (IST)","Hourly temperature (°C)",note);
    const p=validPairs(t,rh);
    if(id===10){requireData(p.length,"No paired humidity and temperature data.");return cart([line("Hourly pairs",p.map(v=>v[0]),p.map(v=>v[1]),{mode:"markers",text:h.time.filter((_,i)=>finite(t[i])&&finite(rh[i]))})],"Temperature (°C)","Relative humidity (%)",note);}
    if(id===11){const names=["Temperature","Humidity","Wind speed","Cloud cover"],cols=[t,rh,speed,h.cloud_cover||[]];
      return {traces:[{type:"heatmap",x:names,y:names,z:cols.map(a=>cols.map(b=>{const p=validPairs(a,b);return p.length>=3?moments(p).r:null;})),zmin:-1,zmax:1,colorscale:"RdBu",colorbar:{title:{text:"r"}}}],layout:{},note:note+" Pearson r from pairwise-complete hours."};}
    const elapsed=h.time.map(d=>(Date.parse(d+"+05:30")-Date.parse(h.time[0]+"+05:30"))/3600000);
    const pairs=validPairs(elapsed,t);requireData(pairs.length>=2,"At least two temperatures are required.");
    const m=moments(pairs);
    return cart([line("Forecast",elapsed,t,{mode:"markers"}),line("OLS fit",elapsed,elapsed.map(x=>m.y+m.slope*(x-m.x)))],"Hours since forecast start","Temperature (°C)",note+" Forecast-window trend: "+m.slope.toFixed(3)+" °C/hour.");
  }
  // NOAA final daily OISST files, packed in latitude bands by tests/build_oisst.py.
  async function archivedSST(city,signal){
    const row=Math.min(719,Math.max(0,Math.floor((city.lat+90)*4)));
    const col=Math.floor(((city.lon+360)%360)*4);
    const path="oisst/202512/"+Math.floor(row/40)+".bin";
    const response=await fetch((location.protocol==="file:"?"http://127.0.0.1:8767/":"")+path,{signal});
    requireData(response.ok,"SST archive unavailable.");
    const bytes=await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const stride=40*1440;
    requireData(bytes.byteLength===31*stride*2,"Incomplete SST archive.");
    const grid=new DataView(bytes),cell=(row%40)*1440+col;
    return Array.from({length:31},(_,i)=>{
      const raw=grid.getInt16(2*(i*stride+cell),true);
      const date=new Date(Date.UTC(2025,11,i+1,12)).toISOString();
      return date+","+(raw===-999?"":raw/100);
    });
  }
  async function climate(id,city,o){
    requireData(/^\d{4}-\d{2}$/.test(o.start)&&/^\d{4}-\d{2}$/.test(o.end)&&o.start<=o.end,"Choose a valid historical month range.");
    const first=Number(o.start.slice(0,4)),last=Number(o.end.slice(0,4));
    requireData(first>=1981&&o.end<new Date().toISOString().slice(0,7),"Select completed months from 1981 onward.");
    if(id===25){
      requireData(AtlasMap.ocean(city.lat,city.lon),"Select an ocean point on the map for NOAA sea surface temperature anomalies.");
      const x=[],y=[],files=[];let failedParts=0,successfulParts=0;
      for(let year=first;year<=last;year++){
        const start=year===first?o.start+"-01":year+"-01-01";
        const end=year===last?new Date(Date.UTC(last,Number(o.end.slice(5)),0)).toISOString().slice(0,10):year+"-12-31";
        const params=new URLSearchParams({var:"anom",latitude:city.lat,longitude:(city.lon+360)%360,time_start:start+"T00:00:00Z",time_end:end+"T00:00:00Z",accept:"csv"});
        const day=86400000,until=Date.parse(end+"T00:00Z"),parts=[];
        for(let ms=Date.parse(start+"T00:00Z");ms<=until;ms+=31*day){
          const from=new Date(ms).toISOString(),to=new Date(Math.min(ms+30*day,until)).toISOString();
          parts.push([from,to]);
        }
        async function subset([from,to]){
          const query=new URLSearchParams(params);query.set("time_start",from);query.set("time_end",to);
          const url=(location.protocol==="file:"?"http://127.0.0.1:8767":"")+"/grids/oisst/"+year+"?"+query;
          const origin=location.protocol==="https:"?location.origin:"https://somyra-earth.vercel.app";
          const backup=origin+"/api/oisst?"+new URLSearchParams({lat:city.lat,lon:city.lon,start:from.slice(0,10),end:to.slice(0,10)});
          const stop=new AbortController();
          const signal=AbortSignal.any([o.signal,stop.signal,AbortSignal.timeout(20000)]);
          if(from.startsWith("2025-12-01")&&to.startsWith("2025-12-31")&&window.DecompressionStream){
            try{
              const rows=await archivedSST(city,AbortSignal.any([signal,AbortSignal.timeout(8000)]));
              checkedAt(o.signal,Date.now());
              return rows;
            }catch{signal.throwIfAborted();}
          }
          async function readRows(endpoint){
            const response=await fetch(endpoint,{signal,cache:o.network?"reload":"default"});
            requireData(response.ok,"NOAA SST subset unavailable.");
            const csv=(await response.text()).trim();
            const units=csv.startsWith("time,zlev,latitude,longitude,anom");
            requireData(units||csv.startsWith("time,station,"),"Invalid OISST data.");
            const rows=csv.split(/\r?\n/).slice(units?2:1);
            requireData(rows.some(row=>{
              const v=row.split(",").at(-1).trim();
              return v&&Math.abs(Number(v))<100;
            }),"No observations for this ocean point.");
            return rows;
          }
          try{
            const rows=await Promise.any([readRows(url),readRows(backup)]);
            checkedAt(o.signal,Date.now());
            return rows;
          }finally{stop.abort();}
        }
        for(let i=0;i<parts.length;i+=2){
          const batch=parts.slice(i,i+2);
          const answers=await Promise.allSettled(batch.map(subset));o.signal.throwIfAborted();
          for(const [j,answer] of answers.entries()){
            if(answer.status==="rejected"){
              failedParts++;
              for(let t=Date.parse(batch[j][0]);t<=Date.parse(batch[j][1]);t+=day){x.push(new Date(t).toISOString());y.push(null);}
              continue;
            }
            successfulParts++;
            for(const row of answer.value){
              const cells=row.split(","),v=cells.at(-1)?.trim();x.push(cells[0]);y.push(v&&finite(Number(v))&&Math.abs(Number(v))<100?Number(v):null);
            }
          }
          if(!successfulParts&&failedParts>=2)throw Error("NOAA SST subset unavailable for "+start+".");
        }
        params.set("accept","netcdf");files.push({year,url:"https://psl.noaa.gov/thredds/ncss/grid/Datasets/noaa.oisst.v2.highres/sst.day.anom."+year+".nc?"+params});
      }
      requireData(successfulParts,"NOAA SST subset unavailable for "+o.start+".");
      requireData(y.some(finite),"No ocean observations in this NOAA grid cell and period.");
      return {...cart([line("SST anomaly",x,y)],"Valid date (UTC)","SST anomaly (°C)","NOAA OISST v2.1 daily blended analysis · 0.25° · 1971–2000 product baseline · "+o.start+" to "+o.end+(failedParts?" · Incomplete NOAA response: "+failedParts+" unavailable subsets shown as gaps.":"")),files};
    }
    const data=await json("https://power.larc.nasa.gov/api/temporal/monthly/point",{parameters:"T2M,PRECTOTCORR",community:"AG",latitude:city.lat,longitude:city.lon,start:Math.min(first,1991),end:Math.max(last,2020),format:"JSON"});
    return ResearchClimate.result(id,data,o);
  }
  function readPairs(csv){
    const lines=csv.trim().replace(/^\uFEFF/,"").split(/\r?\n/),header=lines.shift().split(",").map(s=>s.trim().toLowerCase());
    const fields=["time","observed","gfs","ecmwf","icon"],cols=fields.map(k=>header.indexOf(k));
    requireData(cols.every(i=>i>=0),"CSV needs columns time,observed,gfs,ecmwf,icon.");
    const rows=[],seen=new Set();
    for(const line of lines){
      if(!line.trim())continue;
      const cells=line.split(",").map(s=>s.trim()),stamp=cells[cols[0]];
      requireData(/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/i.test(stamp),"Use ISO timestamps with Z or a UTC offset.");
      const ms=Date.parse(stamp);requireData(finite(ms)&&!seen.has(ms),"Invalid or duplicate verification time.");seen.add(ms);
      const vals=cols.slice(1).map(i=>cells[i]?Number(cells[i]):NaN);
      if(vals.every(finite))rows.push({ms,vals});
    }
    requireData(rows.length>=2,"At least two complete matched records are required.");return rows.sort((a,b)=>a.ms-b.ms);
  }
  async function stationPairs(city,signal){
    const radius=150,rad=Math.PI/180,dy=radius/110,dx=Math.min(180,dy/Math.max(.001,Math.cos(city.lat*rad)));
    const west=city.lon-dx,east=city.lon+dx;
    const slices=dx===180?[[-180,180]]:west< -180?[[west+360,180],[-180,east]]:east>180?[[west,180],[-180,east-360]]:[[west,east]];
    const endpoint=(location.protocol==="file:"?"http://127.0.0.1:8767":"")+"/observations/metar";
    const reports=(await Promise.all(slices.map(([w,e])=>json(endpoint,{format:"json",hours:6,
      bbox:[Math.max(-90,city.lat-dy),w,Math.min(90,city.lat+dy),e].map(n=>n.toFixed(3)).join(",")})))).flat();
    signal.throwIfAborted();
    const near=new Map();
    for(const r of reports){
      if(!finite(r.temp)||!finite(r.lat)||!finite(r.lon)||!r.icaoId)continue;
      const h=Math.sin((r.lat-city.lat)*rad/2)**2+Math.cos(city.lat*rad)*Math.cos(r.lat*rad)*Math.sin((r.lon-city.lon)*rad/2)**2;
      const km=12742*Math.asin(Math.sqrt(Math.min(1,h)));
      if(km<=radius)near.set(r.icaoId,{...r,km});
    }
    const candidates=[...near.values()].sort((a,b)=>a.km-b.km);
    requireData(candidates.length,"No reporting weather station within 150 km. Select a point near a station or import matched temperatures.");
    for(const station of candidates.slice(0,3)){
      const field="temperature_2m_previous_day1",ids=models.map(m=>AtlasData.modelIds[m]);
      const [obs,fc]=await Promise.all([json(endpoint,{format:"json",hours:48,ids:station.icaoId}),
        json("https://previous-runs-api.open-meteo.com/v1/forecast",{latitude:station.lat,longitude:station.lon,timezone:"GMT",timeformat:"unixtime",models:ids.join(","),hourly:field,past_days:3,forecast_days:1})]);
      signal.throwIfAborted();
      const keys=ids.map(id=>field+"_"+id),h=fc.hourly;
      if(!h?.time||!keys.every(k=>fc.hourly_units?.[k]==="°C"&&Array.isArray(h[k])))continue;
      const indices=new Map(h.time.map((v,i)=>[v,i])),samples=new Map();
      for(const r of obs){
        if(r.icaoId!==station.icaoId||!finite(r.temp)||!finite(r.obsTime))continue;
        const hour=Math.floor(r.obsTime/3600)*3600,i=indices.get(hour),f=(r.obsTime-hour)/3600;
        if(i===undefined)continue;
        const vals=keys.map(k=>{const a=h[k][i],b=h[k][i+1];return !f?a:finite(a)&&finite(b)&&h.time[i+1]===hour+3600?a+(b-a)*f:null;});
        if(!vals.every(finite))continue;
        if(!samples.has(hour)||samples.get(hour).ms>r.obsTime*1000)samples.set(hour,{ms:r.obsTime*1000,vals:[r.temp,...vals]});
      }
      const rows=[...samples.values()].sort((a,b)=>a.ms-b.ms);
      if(rows.length>=2){
        rows.station={id:station.icaoId,name:station.name,lat:station.lat,lon:station.lon,distance_km:station.km};
        rows.source="NOAA Aviation Weather Center METAR · "+station.icaoId+" ("+(station.name||"station")+", "+station.km.toFixed(0)+" km from selection) · Open-Meteo previous-day forecasts at the station · one report per UTC hour, forecast interpolated to observation time";
        return rows;
      }
    }
    throw Error("Insufficient common station and model samples in the last 48 hours. Choose another point or import matched temperatures.");
  }
  function verification(id,rows){
    requireData(rows?.length,"Import matched station observations and forecasts for this location.");
    const times=rows.map(r=>new Date(r.ms).toISOString()),cols=[0,1,2,3].map(i=>rows.map(r=>r.vals[i]));
    const note=(rows.source||"Imported station verification")+" · "+rows.length+" common valid times · "+times[0]+" to "+times.at(-1)+".";
    if(id===17)return cart(["Observed",...models].map((name,i)=>line(name,times,cols[i])),"Valid time (UTC)","Temperature (°C)",note);
    if(id===18){
      const errors=cols.slice(1).map(c=>c.map((v,i)=>v-cols[0][i]));
      return cart(["RMSE","MAE","Bias"].map((name,i)=>({type:"bar",name,x:models,y:errors.map(a=>i===0?Math.sqrt(avg(a.map(e=>e*e))):i===1?avg(a.map(Math.abs)):avg(a))})),"Forecast model","Error (°C)",note+" Bias = forecast minus observed.",{barmode:"group"});
    }
    const series=[{type:"scatterpolar",mode:"markers",name:"Observed",theta:[0],r:[1]}];
    models.forEach((name,i)=>{
      const m=moments(validPairs(cols[0],cols[i+1]));
      if(finite(m.r)&&m.sx>0)series.push({type:"scatterpolar",mode:"markers",name,theta:[Math.acos(m.r)*180/Math.PI],r:[m.sy/m.sx],marker:{size:10}});
    });
    requireData(series.length>1,"Taylor diagram requires variable observations and forecasts.");
    return {traces:series,layout:{polar:{sector:[0,180],angularaxis:{tickvals:[0,30,60,90,120,150,180],ticktext:["1","0.87","0.5","0","−0.5","−0.87","−1"]},radialaxis:{rangemode:"tozero"}}},note:note+" Radius = model / observed standard deviation. Angular labels = correlation. Distance to observed = normalized centered RMSE."};
  }
  function selectedHourly(id,h,time,o){
    const ids=h.time.map((v,i)=>v>=time?i:-1).filter(i=>i>=0).slice(0,o.hours);
    const sample={};for(const [key,a] of Object.entries(h)){
      if(Array.isArray(a))sample[key]=ids.filter((_,i)=>i%o.step===0).map(i=>a[i]);
    }
    const g=hourlyGraph(id,sample);
    const t=sample.temperature_2m||[],pair=validPairs(t,sample.relative_humidity_2m||[]);
    if(id!==11){
      g.summary=ResearchSeries.stats(id===2?sample.wind_speed_10m||[]:t);
      g.summaryUnit=id===2?"km/h":"°C";
      if(id===10&&pair.length>=2){g.summary.Pearson=moments(pair).r;
        g.summary.Spearman=moments(validPairs(ResearchSeries.ranks(pair.map(p=>p[0])),ResearchSeries.ranks(pair.map(p=>p[1])))).r;}
      if(id===12)g.summary["Trend (°C/hour)"]=moments(validPairs(sample.time.map((v,i)=>i*o.step),t)).slope;
    }
    const used={2:["wind_speed_10m","wind_direction_10m"],7:["temperature_2m","dew_point_2m"],10:["temperature_2m","relative_humidity_2m"],11:["temperature_2m","relative_humidity_2m","wind_speed_10m","cloud_cover"]}[id]||["temperature_2m"];
    const units={temperature_2m:"°C",dew_point_2m:"°C",relative_humidity_2m:"%",wind_speed_10m:"km/h",wind_direction_10m:"degrees from north",cloud_cover:"%"};
    g.units=Object.fromEntries(used.map(k=>[k,units[k]]));
    g.dataset=sample.time.map((v,i)=>Object.fromEntries([["time",v+"+05:30"],...used.map(k=>[k,sample[k]?.[i]??null])]));
    g.displayPeriod=[sample.time[0]+"+05:30",sample.time.at(-1)+"+05:30"];
    g.displayMethod=g.note.split(" IST.").slice(1).join(" IST.").trim();
    g.note+=" Sample interval "+o.step+" h.";return g;
  }
  async function graph(id,city,time,record,rows,o){
    if([1,3,4,5].includes(id))return profile(id,city,time,o.observation);
    if(id===2||(id>=7&&id<=12)){
      const wind=["wind_speed_10m","wind_direction_10m"],temp="temperature_2m",humidity="relative_humidity_2m";
      const fields={2:wind,7:[temp,"dew_point_2m"],10:[temp,humidity],11:[temp,humidity,wind[0],"cloud_cover"]}[id]||[temp];
      function usable(h){
        if(!h?.time?.length)return false;
        if(id===2)return h.time.some((_,i)=>{
          const speed=h.wind_speed_10m?.[i],dir=h.wind_direction_10m?.[i];
          return finite(speed)&&speed>=0&&(speed<1||(finite(dir)&&dir>=0&&dir<=360));
        });
        if(id===10)return h.time.some((_,i)=>finite(h[temp]?.[i])&&finite(h[humidity]?.[i]));
        return fields.every(f=>h[f]?.some(finite));
      }
      if(usable(record.hourly)&&!o.network){checkedAt(o.signal,Number(record.hourlyUpdated));return selectedHourly(id,record.hourly,time,o);}
      const result=await json("https://api.open-meteo.com/v1/forecast",{
        latitude:city.lat,longitude:city.lon,hourly:fields.join(","),timezone:"Asia/Kolkata",
        forecast_days:7,wind_speed_unit:"kmh"
      },data=>requireData(usable(data.hourly),"Open-Meteo has no usable samples for this graph."));
      return selectedHourly(id,result.hourly,time,o);
    }
    if(id===6){
      const all=(await forecast(city,"cape,convective_inhibition",{forecast_days:7})).hourly;
      const indices=all.time.map((v,i)=>v>=time?i:-1).filter(i=>i>=0).slice(0,o.hours).filter((_,i)=>i%o.step===0);
      const h=Object.fromEntries(Object.entries(all).map(([k,a])=>[k,indices.map(i=>a[i])]));
      const cape=h.time.map((_,i)=>finite(h.cape?.[i])?h.cape[i]:null);
      const cin=h.time.map((_,i)=>finite(h.convective_inhibition?.[i])?-Math.abs(h.convective_inhibition[i]):null);
      const values=[...cape,...cin].filter(finite);
      requireData(values.length,"CAPE and CIN unavailable from GFS.");
      const traces=[],layout={hovermode:"x unified",yaxis:{title:{text:"Energy (J/kg)"},zeroline:false}};
      const style={mode:"lines+markers",hovertemplate:"%{y} J/kg<extra>%{fullData.name}</extra>"};
      if(cape.some(finite))traces.push(line("CAPE",h.time,cape,{...style,marker:{size:7,symbol:"circle"}}));
      if(cin.some(finite))traces.push(line("CIN",h.time,cin,{...style,line:{dash:"dash"},marker:{size:4,symbol:"diamond"}}));
      const low=Math.min(0,...values),high=Math.max(0,...values),pad=(high-low)*.12;
      if(pad)layout.yaxis.range=[low-pad,high+pad];
      else Object.assign(layout.yaxis,{range:[-1,1],tickmode:"array",tickvals:[0]});
      const notes=[];
      if(!pad)notes.push(values.length===2*h.time.length?"CAPE and CIN are both 0 J/kg":"All reported values are 0 J/kg");
      if(traces.length===1)notes.push((cape.some(finite)?"CIN":"CAPE")+" unavailable");
      else if(values.length<2*h.time.length)notes.push("Some readings unavailable");
      if(notes.length)layout.annotations=[{xref:"paper",yref:"paper",x:.5,y:.85,showarrow:false,text:notes.join("<br>"),font:{size:11}}];
      return cart(traces,"Valid time (IST)","Energy (J/kg)","NOAA GFS via Open-Meteo · "+h.time[0]+" – "+h.time.at(-1)+" IST · "+o.step+" h samples · CIN shown as negative inhibition energy.",layout);
    }
    if(id<=15||id>=21)return climate(id,city,o);
    if(id===16)return ResearchSeries.compare(city,time,o,json);
    if(id<=19){rows=rows||await stationPairs(city,o.signal);const result=verification(id,rows);result.station=rows.station;result.dataset=rows.map(r=>({time_utc:new Date(r.ms).toISOString(),observed:r.vals[0],gfs:r.vals[1],ecmwf:r.vals[2],icon:r.vals[3]}));result.units="°C";return result;}
    const lats=o.extent==="global"?Array.from({length:17},(_,i)=>-80+i*10):Array.from({length:9},(_,i)=>Math.max(-90,Math.min(90,city.lat+(i-4)*2))).filter((v,i,a)=>i===0||a[i-1]!==v);
    const grid=await forecast(city,"temperature_2m",{latitude:lats.join(","),longitude:lats.map(()=>city.lon).join(","),forecast_days:7});
    const full=grid[0].hourly.time;
    const ids=full.map((v,i)=>v>=time?i:-1).filter(i=>i>=0).slice(0,o.hours).filter((_,i)=>i%o.step===0);
    const times=ids.map(i=>full[i]);
    requireData(grid.length===lats.length&&grid.every(r=>r.hourly.time.join()===full.join()),"Transect time grids do not align.");
    requireData(times.length&&grid.some(r=>ids.some(i=>finite(r.hourly.temperature_2m[i]))),"No temperatures in this transect window.");
    return {traces:[{type:"heatmap",x:times,y:grid.map(r=>r.latitude),z:grid.map(r=>ids.map(i=>r.hourly.temperature_2m[i])),colorscale:"Viridis",colorbar:{title:{text:"°C"}}}],layout:{xaxis:{title:{text:"Valid time (IST)"}},yaxis:{title:{text:"Latitude (°)"}}},note:"NOAA GFS via Open-Meteo · "+times[0]+" – "+times.at(-1)+" IST · "+o.step+" h samples · 2 m temperature · north–south transect at "+city.lon.toFixed(2)+"° longitude · "+(o.extent==="global"?"10° global spacing.":"2° regional spacing.")};
  }
  // Keep native vertical page scrolling, but never start a Plotly drag on touch.
  document.getElementById("research").addEventListener("touchstart",event=>{
    if(!event.target.closest(".lab-plot,.seis-plot"))return;
    if(event.touches.length>1&&event.cancelable)event.preventDefault();
    event.stopPropagation();
  },{capture:true,passive:false});
  function chartConfig(layout,config){
    config.displayModeBar=false;
    if(!matchMedia("(pointer: coarse)").matches)return config;
    layout.dragmode=false;
    for(const key of Object.keys(layout)){
      if(/^[xy]axis[0-9]*$/.test(key))layout[key]={...layout[key],fixedrange:true};
    }
    return {...config,scrollZoom:false,doubleClick:false};
  }
  let library;
  function plotting(){
    if(window.Plotly)return Promise.resolve(window.Plotly);
    if(!library)library=new Promise((resolve,reject)=>{
      const script=document.createElement("script");script.src="https://cdn.plot.ly/plotly-2.35.2.min.js";
      script.onload=()=>resolve(window.Plotly);script.onerror=()=>{library=null;script.remove();reject(Error("Chart library unavailable."));};document.head.append(script);
    });
    return library;
  }
  function mount(host){return ResearchView.mount(host,{groups,graph,readPairs,readIgra,plotting,json,setSignal:s=>{activeSignal=s;},checked:s=>checks.get(s),clear:()=>cache.clear()});}
  return {mount,plotting,chartConfig};
})();
