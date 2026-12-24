// FIRMS VIIRS pixels are thermal anomalies, not fire perimeters or incident counts.
const FireLayer=(()=>{
  const colors={low:"#ffca32",nominal:"#ff761b",high:"#e31930"};
  let records=[],checked=0,pending,visible=[],hits=[];
  const stamp=t=>new Date(t).toISOString().slice(0,16).replace("T"," ");
  const time=t=>stamp(t)+" UTC · "+stamp(t+19800000)+" IST";
  function parse(csv){
    const rows=csv.trim().split(/\r?\n/),header=rows.shift().split(",");
    const fields=["latitude","longitude","acq_date","acq_time","confidence","frp"].map(k=>header.indexOf(k));
    if(fields.includes(-1))throw Error("Invalid FIRMS columns");
    const result=[];
    for(const row of rows){
      const cells=row.split(",");
      const [y,x,date,clock,confidence,power]=fields.map(i=>cells[i]);
      if(!y?.trim()||!x?.trim()||!(Math.abs(+y)<=90&&Math.abs(+x)<=180)||
         !Object.hasOwn(colors,confidence)||!/^\d{3,4}$/.test(clock))continue;
      const hhmm=clock.padStart(4,"0");
      const t=Date.parse(date+"T"+hhmm.slice(0,2)+":"+hhmm.slice(2)+"Z");
      if(Number.isFinite(t))result.push({lat:+y,lon:+x,t,confidence,mw:power?.trim()&&Number.isFinite(+power)?+power:null});
    }
    if(!result.length)throw Error("No usable FIRMS records");
    return result.sort((a,b)=>a.t-b.t);
  }
  // A full 24-hour global CSV can block interaction on the main thread.
  // Reuse the exact parser in the worker and the file/offline fallback.
  function decode(csv){
    if(csv.length<250000||typeof Worker==="undefined")return parse(csv);
    return new Promise((resolve,reject)=>{
      const code="const colors="+JSON.stringify(colors)+";"+parse.toString()+
        ";onmessage=e=>{try{postMessage({rows:parse(e.data)})}catch(error){postMessage({error:error.message})}}";
      const url=URL.createObjectURL(new Blob([code],{type:"text/javascript"}));
      let worker,timer;
      const finish=()=>{clearTimeout(timer);worker?.terminate();URL.revokeObjectURL(url);};
      function fallback(){finish();try{resolve(parse(csv));}catch(error){reject(error);}}
      try{
        worker=new Worker(url);
        worker.onmessage=({data})=>{finish();if(data.error)reject(Error(data.error));else resolve(data.rows);};
        worker.onerror=fallback;
        timer=setTimeout(()=>{finish();reject(Error("Fire data processing timed out"));},30000);
        worker.postMessage(csv);
      }catch{fallback();}
    });
  }
  async function load(force,background=false){
    if(!force&&Date.now()-checked<900000)return;
    if(!pending){
      const host=location.protocol==="file:"?"http://127.0.0.1:8767":"";
      pending=mapRequest(host+"/observations/fires",{cache:"no-store",priority:background?"low":"high",signal:AbortSignal.timeout(30000)})
        .then(r=>{if(!r.ok)throw Error("FIRMS unavailable");return r.text();})
        .then(decode).then(rows=>{records=rows;checked=Date.now();})
        .finally(()=>{pending=null;});
    }
    await pending;
  }
  function refresh(india,failed){
    const now=Date.now();
    visible=records.filter(p=>p.t<=now&&p.t>=now-86400000);
    if(india)visible=visible.filter(p=>p.lat<=39&&p.lat>=39-475/14&&Math.abs(p.lon-82.5)<=380/12.8);
    const last=visible.at(-1);
    document.getElementById("validTime").textContent=last?"Latest detection · "+time(last.t):"";
    document.getElementById("gridMeta").textContent=(failed?"Refresh failed. ":"")+
      (checked?(failed?"Saved data · ":"")+visible.length.toLocaleString()+" hotspot pixels · "+(india?"India view":"Worldwide")+" · Checked "+time(checked):"NASA FIRMS unavailable.");
    return visible;
  }
  function describe(p){
    return p.lat.toFixed(4)+"°, "+p.lon.toFixed(4)+"° · "+p.confidence+" confidence · "+time(p.t)+
      (p.mw===null?"":" · Fire radiative power "+p.mw+" MW");
  }
  function draw(ctx,project,scale,zoom,opacity){
    hits=[];
    const radius=scale*Math.min(4,1.15+zoom*.32);
    // Keep the newest actual pixel per screen bin. Reproject all pixels on zoom.
    const occupied=new Set(),cols=Math.ceil(ctx.canvas.width/radius);
    ctx.save();ctx.globalAlpha=opacity;ctx.strokeStyle="#661708";ctx.lineWidth=.65*scale;
    for(let i=visible.length-1;i>=0;i--){
      const p=visible[i];
      const xy=project(p.lat,p.lon);
      if(!xy)continue;
      const [x,y]=xy;
      if(x<0||y<0||x>ctx.canvas.width||y>ctx.canvas.height)continue;
      const bin=Math.floor(y/radius)*cols+Math.floor(x/radius);
      if(occupied.has(bin))continue;
      occupied.add(bin);
      hits.push({x,y,p});
      ctx.beginPath();ctx.arc(x,y,radius,0,Math.PI*2);ctx.fillStyle=colors[p.confidence];ctx.fill();ctx.stroke();
    }
    ctx.restore();
  }
  function pick(x,y,scale){
    let near=null,best=(9*scale)**2;
    for(const h of hits){
      const d=(h.x-x)**2+(h.y-y)**2;
      if(d<=best){near=h.p;best=d;}
    }
    if(near)document.getElementById("inspect").textContent=describe(near);
    return !!near;
  }
  return {colors,load,refresh,describe,draw,pick};
})();
