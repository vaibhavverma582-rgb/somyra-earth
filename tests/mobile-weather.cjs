// Run with node tests/mobile-weather.cjs and Playwright installed.
// No network or device position is used. All responses are local fixtures.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path");
const dist=path.resolve(__dirname,"../dist");
const day="2026-12-23",tomorrow="2026-12-24";
const times=Array.from({length:48},(_,i)=>(i<24?day:tomorrow)+"T"+String(i%24).padStart(2,"0")+":00");
const repeat=n=>times.map(()=>n);
const forecast={
  elevation:211,
  current:{time:day+"T18:45",temperature_2m:20,weather_code:0,is_day:0},
  hourly:{time:times,temperature_2m:repeat(18),weather_code:repeat(3),is_day:repeat(0),visibility:repeat(12400),
    wind_speed_10m:repeat(4),precipitation_probability:repeat(5)},
  daily:{time:[day,tomorrow],sunrise:[day+"T07:00",tomorrow+"T07:00"],
    sunset:[day+"T18:50",tomorrow+"T17:30"],weather_code:[0,45],
    temperature_2m_max:[26,45],temperature_2m_min:[14,24],precipitation_sum:[0,0]}
};
forecast.hourly.weather_code.splice(19,6,45,61,2,95,71,51);
forecast.hourly.visibility[19]=350;
forecast.hourly.visibility[20]=null;
forecast.hourly.weather_code[36]=0;
forecast.hourly.is_day[36]=1;
forecast.hourly.wind_speed_10m[36]=44;
forecast.hourly.precipitation_probability[36]=80;

async function run(){
  const browser=await chromium.launch();
  try{
    const page=await browser.newPage({viewport:{width:360,height:800},isMobile:true,hasTouch:true,
      permissions:["geolocation"],geolocation:{latitude:26.23,longitude:78.19,accuracy:30}});
    const errors=[];
    page.on("pageerror",error=>{errors.push(error.message);console.error(error);});
    let result=null;
    let stations=[];
    const air={time:day+"T18:30",us_aqi:160,us_aqi_pm2_5:160,us_aqi_ozone:20};
    await page.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.hostname==="air-quality-api.open-meteo.com")return route.fulfill({json:{current:air}});
      if(url.hostname==="somyra.test"){
        if(url.pathname==="/observations/metar")return route.fulfill({json:stations});
        if(url.pathname.startsWith("/observations/location/")){
          return result?route.fulfill({json:result}):route.fulfill({status:502});
        }
        const file=path.basename(url.pathname)||"index.html";
        const folder=url.pathname.startsWith("/vendor/")?"vendor":"";
        return route.fulfill({path:path.join(dist,folder,file)});
      }
      if(url.hostname==="api.open-meteo.com"&&url.searchParams.has("current")){
        return route.fulfill({json:forecast});
      }
      return route.fulfill({status:404});
    });
    await page.clock.setFixedTime(new Date(day+"T18:54:00+05:30"));
    page.setDefaultTimeout(6000);
    const text=id=>page.locator("#"+id).textContent();
    async function checkIcon(type){
      await page.locator("#weatherIcon ."+type).waitFor();
      assert.equal(await page.locator("#weatherIcon svg").getAttribute("aria-label"),await text("mainLabel"));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    await page.goto("https://somyra.test/");
    await checkIcon("moon");
    await page.waitForFunction(()=>document.getElementById("city").textContent==="Gwalior");
    assert.equal(await text("selectedCity"),"Gwalior");
    assert.equal(await text("mainValue"),"20");
    const visibility=page.locator("#conditions .stat-visibility strong");
    assert.equal(await visibility.textContent(),"12.4 km");
    for(const width of [1440,1280,1251,1151,961,768,561,320,360]){
      await page.setViewportSize({width,height:800});
      await page.locator("#heatTrend svg").waitFor();
      if(width>960){
        const offset=await page.evaluate(()=>{
          const bottom=selector=>document.querySelector(selector).getBoundingClientRect().bottom;
          return Math.abs(bottom(".grid .detail")-bottom("#daily"));
        });
        assert.ok(offset<1,"Forecast columns differ by "+offset+"px at "+width);
      }
      if(width===1280||width===360){
        await page.evaluate(()=>document.querySelector(".hour-column").hidden=true);
        await page.waitForTimeout(120);
        await page.evaluate(()=>document.querySelector(".hour-column").hidden=false);
        await page.locator("#heatTrend svg").waitFor();
        const gaps=await page.evaluate(()=>["#heatTrend","#outlook button"].map(selector=>{
          const item=document.querySelector(selector);
          return item.closest(".card").getBoundingClientRect().bottom-item.getBoundingClientRect().bottom;
        }));
        console.log("Forecast bottom spacing",width,gaps);
        assert.ok(gaps.every(gap=>gap>=0&&gap<=20));
      }
      assert.ok(await page.locator("#conditions .stat").evaluateAll(cards=>cards.every(card=>{
        const box=card.getBoundingClientRect(),label=card.querySelector("span").getBoundingClientRect();
        const value=card.querySelector("strong").getBoundingClientRect();
        const top=Math.min(label.top,value.top)-box.top,bottom=box.bottom-Math.max(label.bottom,value.bottom);
        return Math.abs(top-bottom)<2&&top>=8&&card.scrollWidth<=card.clientWidth+1;
      })), "Weather card alignment at "+width);
      assert.ok(await visibility.evaluate(el=>el.scrollWidth<=el.clientWidth));
      assert.ok(await page.locator("#conditions strong.unavailable").evaluateAll(items=>
        items.length>=3&&items.every(el=>getComputedStyle(el).whiteSpace==="nowrap"&&
          el.scrollWidth<=el.clientWidth+1)),String(width));
      if(process.env.WEATHER_PREVIEW)await page.locator("#conditions").screenshot({path:process.env.WEATHER_PREVIEW.replace(".png","-visibility"+width+".png")});
    }
    await page.evaluate(()=>window.scrollTo(0,0));
    assert.equal(await page.locator("#solar>div").count(),6);
    const moon=()=>page.locator("#solar b").allTextContents().then(values=>values.slice(3));
    const gwalior=await moon();
    assert.match(gwalior[2],/^\d+%$/);
    if(process.env.WEATHER_PREVIEW)await page.locator("#solar").screenshot({path:process.env.WEATHER_PREVIEW.replace(".png","-moon.png")});
    assert.equal(await text("waveAlerts"),"");
    assert.equal(await page.locator("#hours button:first-child .moon").count(),1);
    if(process.env.WEATHER_PREVIEW)await page.screenshot({path:process.env.WEATHER_PREVIEW.replace(".png","-night.png")});
    await page.clock.setFixedTime(new Date(day+"T18:49:00+05:30"));
    await page.evaluate(()=>refreshVisibleForecast());
    await checkIcon("sun");
    await page.clock.setFixedTime(new Date(day+"T18:54:00+05:30"));
    await page.evaluate(()=>refreshVisibleForecast());
    await checkIcon("moon");
    console.log("Gwalior fallback and clear night at 18:54 IST passed");
    for(const [index,type] of [[19,"fog"],[20,"rain"],[21,"partly"],[22,"storm"],[23,"snow"],[24,"drizzle"],[36,"sun"]]){
      await page.locator('#hours button[data-time="'+times[index]+'"]').click();
      await checkIcon(type);
      if(index===19)assert.equal(await visibility.textContent(),"350 m");
      if(index===20)assert.equal(await visibility.textContent(),"Unavailable");
    }
    assert.match(await text("waveAlerts"),/Heat wave risk.*45°C/);
    assert.notDeepEqual(await moon(),gwalior);
    assert.match(await text("alerts"),/80%.*Strong winds/);
    console.log("Hourly icons, heat wave, rain and wind passed");
    // Simulate a new device fix while the page stays open.
    await page.clock.setFixedTime(new Date(day+"T18:55:00+05:30"));
    result={features:[{properties:{suburb:"Morar",state:"Madhya Pradesh",country:"India"}}]};
    await page.context().setGeolocation({latitude:26.226,longitude:78.224,accuracy:30});
    await page.waitForFunction(()=>document.getElementById("city").textContent==="Morar");
    assert.equal(await text("selectedCity"),"Morar");
    console.log("Live GPS change to an area-only result passed");
    result={features:[{properties:{city:"Noida",district:"Sector 62",state:"Uttar Pradesh",country:"India"}}]};
    forecast.current.weather_code=45;
    forecast.daily.temperature_2m_min[0]=4;
    await page.clock.setFixedTime(new Date(day+"T18:56:00+05:30"));
    await page.context().setGeolocation({latitude:28.58,longitude:77.33,accuracy:30});
    await page.waitForFunction(()=>document.getElementById("city").textContent==="Noida");
    assert.equal(await text("selectedCity"),"Noida");
    await page.reload();
    await checkIcon("fog");
    await page.waitForFunction(()=>document.getElementById("city").textContent==="Noida");
    assert.equal(await text("selectedCity"),"Noida");
    assert.match(await text("waveAlerts"),/Cold wave risk.*4°C/);
    assert.notDeepEqual(await moon(),gwalior);
    console.log("Moonrise, moonset and illumination",await moon());
    assert.equal(await page.evaluate(()=>Sky.risks({temp:44.9,low:4.1},null).length),0);
    assert.equal(await page.evaluate(()=>Sky.risks({temp:null,low:null},undefined).length),0);
    assert.deepEqual(errors,[]);
    console.log("Noida, current fog and cold wave boundaries passed");
    const station={icaoId:"VIDD",name:"New Delhi/Safdarjung, DL, IN",lat:28.583,lon:77.211,
      temp:17,dewp:17,wdir:"VRB",wspd:1,altim:1018,cover:"OVX",obsTime:Date.parse(day+"T18:30:00+05:30")/1000,wxString:"FG",visib:.19,
      rawOb:"METAR VIDD 231300Z VRB01KT 0300 FG VV/// 17/17 Q1018 TEMPO 0150 FG"};
    forecast.current.cloud_cover=17;
    stations=[station];
    forecast.current.weather_code=1;
    forecast.current.visibility=2480;
    await page.reload();
    await page.waitForFunction(()=>document.getElementById("mainLabel").textContent==="Fog");
    await checkIcon("fog");
    assert.equal(await visibility.textContent(),"300 m");
    assert.equal(await page.locator("#fogReport").count(),0);
    assert.equal(await text("date"),"Updated 6:56:00 PM IST");
    assert.match(await page.locator("#date").getAttribute("title"),/Moderate fog.*Safdarjung.*VIDD/);
    assert.equal(await text("mainValue"),"17");
    assert.equal(await page.locator("#hours button:first-child strong").textContent(),"17°");
    assert.match(await text("conditions"),/100.*1[.]9.*1018/);
    assert.doesNotMatch(await text("conditions")+await text("source"),/VIDD|ModelLow/);
    assert.equal(await page.locator("#conditions small").count(),0);
    assert.doesNotMatch(await text("metrics"),/VRB/);
    assert.match(await text("metrics"),/1[.]9 km.*Cloud cover17 %/);
    assert.match(await page.locator("#metrics > div:last-child").getAttribute("title"),/Open-Meteo/);
    assert.equal(await page.locator("#hours button:first-child .fog").count(),1);
    for(const selector of ["#weatherIcon svg","#hours button:first-child svg"]){
      const icon=page.locator(selector);
      assert.equal(await icon.getAttribute("aria-label"),"Fog");
      assert.ok(await icon.evaluate(svg=>{
        const box=svg.getBBox();
        return box.x>=2&&box.y>=2&&box.x+box.width<=62&&box.y+box.height<=62;
      }),"Fog artwork including stroke fits within the viewBox");
    }
    assert.equal(await page.locator("#hours button").nth(2).locator(".rain").count(),1);
    assert.equal(await page.evaluate(()=>Sky.condition(61,false,100,98,{}).type),"rain");
    assert.deepEqual(await page.evaluate(()=>[49,50,150,200,300,500].map(Sky.fogLabel)),["Very dense fog","Dense fog","Dense fog","Moderate fog","Moderate fog","Shallow fog"]);
    stations=[{...station,wxString:"HZ",rawOb:"METAR VIDD 231300Z VRB01KT 2500 HZ 17/12 Q1018"}];
    await page.evaluate(()=>updateStation(city,records.get(city.id)));
    await page.waitForFunction(()=>document.getElementById("mainLabel").textContent==="Smog likely");
    await checkIcon("smog");
    assert.equal(await page.locator("#hours button:first-child .smog").count(),1);
    assert.equal(await page.locator("#hours .smog").count(),1);
    assert.deepEqual(await page.evaluate(()=>{
      const r=records.get(city.id),air=r.aqi;
      const label=(pm,ozone,time=air.time)=>Sky.condition(1,false,2500,60,r.station,
        {time,pollutants:{us_aqi_pm2_5:pm,us_aqi_ozone:ozone}}).label;
      return [label(100,20),label(20,101),label(160,10,"2000-01-01T10:00"),label(null,null)];
    }),["Haze","Smog likely","Haze","Haze"]);
    await page.evaluate(()=>{
      records.get(city.id).aqi.time="2000-01-01T10:00";
      refreshVisibleForecast();
    });
    assert.equal(await text("mainLabel"),"Haze");
    assert.equal(await page.locator("#hours .smog").count(),0);
    console.log("Smog, AQI thresholds, stale data and Now icon passed");
    stations=[{...station,wxString:"RA",temp:12,wspd:0,cover:"BKN",rawOb:"METAR VIDD 231300Z 00000KT 9999 RA BKN030 12/10 Q1018"}];
    await page.evaluate(()=>updateStation(city,records.get(city.id)));
    await page.waitForFunction(()=>document.getElementById("mainLabel").textContent==="Rain");
    assert.equal(await text("mainValue"),"12");
    assert.equal(await visibility.textContent(),"≥10 km");
    assert.match(await text("metrics"),/0 km.*Broken/);
    stations=[{...station,obsTime:station.obsTime-3600},{...station,lat:29.3}];
    await page.evaluate(()=>updateStation(city,records.get(city.id)));
    await page.waitForFunction(()=>document.getElementById("mainLabel").textContent==="Low visibility");
    assert.equal(await text("mainLabel"),"Low visibility");
    assert.equal(await visibility.textContent(),"2.5 km");
    assert.deepEqual(errors,[]);
    console.log("Station fog, trend exclusion, visibility and expiry passed");
    await page.evaluate(()=>window.scrollTo(0,0));
    // Change GPS locations within a single minute and revisit a cached forecast.
    const airport={...station,icaoId:"VIDP",name:"Delhi/Palam",lat:28.566,lon:77.103,temp:21};
    async function moveTo(lon,name,temp){
      await page.context().setGeolocation({latitude:28.56,longitude:lon,accuracy:20});
      await page.waitForFunction(expected=>document.getElementById("source").textContent.includes(expected),name,{timeout:5000});
      assert.equal(await text("mainValue"),String(temp));
    }
    stations=[station,airport];
    await moveTo(77.39,"Safdarjung",17);
    await page.waitForFunction(()=>!records.get(city.id).pending.size);
    await page.evaluate(()=>{records.get(city.id).complete=Date.now();});
    await moveTo(77.11,"Palam",21);
    stations=[{...station,temp:19},airport];
    await moveTo(77.39,"Safdarjung",19);
    assert.equal(await page.evaluate(()=>records.get(city.id).cached),true);
    stations=[];
    await page.fill("#placeName","26.23,78.19");
    await page.press("#placeName","Enter");
    await page.waitForFunction(()=>document.getElementById("mainValue").textContent==="20",null,{timeout:5000});
    assert.doesNotMatch(await text("source"),/Safdarjung|Palam/);
    assert.deepEqual(errors,[]);
    console.log("Automatic station changes, cached return and manual point fallback passed");
    if(process.env.WEATHER_PREVIEW)await page.screenshot({path:process.env.WEATHER_PREVIEW});
  }finally{await browser.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
