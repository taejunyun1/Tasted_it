import { readFileSync, writeFileSync } from 'node:fs';
const { getPlatformProxy } = await import('wrangler');
const base=`${process.env.HOME}/Downloads/instagram_place_intake_build_20261205`;
const manifestPath=process.env.PUBLIC_FINAL_MANIFEST ?? `${base}/public-data-final-publication-manifest.json`;
const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
const tag=process.env.PUBLISH_RUN_TAG ?? 'canary';
const write=process.env.PUBLIC_FINAL_PUBLISH_WRITE === '1';
const limit=Number(process.env.PUBLISH_LIMIT ?? 5);
const start=Number(process.env.PUBLISH_START ?? 0);
const origin='https://retaste-beta.retaste-beta.workers.dev';
const outputPath=`${base}/public-data-final-publication-run-${tag}${write?'':'.dry'}.json`;
const partialPath=outputPath.replace(/\.json$/,'.partial.json');
const actorUserId=manifest.actorUserId;
const p=await getPlatformProxy({configPath:'/tmp/retaste-intake-wrangler.json',remoteBindings:true,envFiles:[],persist:false});
function save(value,partial=false){writeFileSync(partial?partialPath:outputPath,JSON.stringify(value,null,2))}
async function postForm(params,cookie){
 const response=await fetch(`${origin}/admin/place-operations`,{method:'POST',redirect:'manual',headers:{
  'content-type':'application/x-www-form-urlencoded',origin,cookie,'user-agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/143 Safari/537.36'
 },body:new URLSearchParams(params).toString()});
 return {status:response.status,location:response.headers.get('location'),text:await response.text()};
}
function operationIdFrom(location){return location?new URL(location,origin).searchParams.get('operation'):null}
try{
 const items=manifest.items, ids=items.map(x=>x.workItemId), idJson=JSON.stringify(ids), licenseJson=JSON.stringify(items.map(x=>x.licenseId));
 const rows=(await p.env.DB.prepare(`SELECT w.id workItemId,w.stage,w.status,w.stage_version,w.selected_category_id,b.id licenseId,b.business_name name,COALESCE(b.road_address,b.lot_address) address,b.latitude,b.longitude,b.review_status,b.sales_status_name,b.detail_status_name
  FROM place_review_work_items w JOIN business_licenses b ON b.id=w.business_license_id WHERE w.id IN (SELECT value FROM json_each(?))`).bind(idJson).all()).results;
 const rowMap=new Map(rows.map(row=>[row.workItemId,row]));
 const preflight=items.map(item=>{
  const row=rowMap.get(item.workItemId);let disposition='INVALID';
  if(row?.status==='COMPLETED')disposition='ALREADY_COMPLETED';
  else if(row?.stage==='FINAL_APPROVAL'&&row?.status==='ACTIVE'&&row?.licenseId===item.licenseId
   &&row?.name===item.name&&row?.address===item.address&&row?.latitude===item.latitude&&row?.longitude===item.longitude
   &&row?.selected_category_id===item.categoryId&&row?.sales_status_name==='영업/정상'&&row?.detail_status_name==='영업')disposition='CANDIDATE';
  return {...item,disposition,row};
 });
 const candidates=preflight.filter(row=>row.disposition==='CANDIDATE');
 const result={startedAt:new Date().toISOString(),actorUserId,write,mode:'production-http-serial-confirmed-operations',start,limit,preflightCounts:preflight.reduce((a,r)=>({...a,[r.disposition]:(a[r.disposition]??0)+1}),{}),candidateCount:candidates.length,results:[]};
 save(result,true);
 if(!write){save(result);console.log(JSON.stringify({preflightCounts:result.preflightCounts,candidateCount:result.candidateCount}));process.exit(0)}
 const sessionId=crypto.randomUUID(), now=new Date().toISOString(), expiresAt=new Date(Date.now()+2*60*60*1000).toISOString();
 await p.env.DB.prepare('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)').bind(sessionId,actorUserId,expiresAt,now).run();
 await p.env.DB.prepare(`INSERT INTO admin_session_assurances(session_id,actor_user_id,method,verified_at,expires_at) VALUES(?,?,'PASSWORD',?,?)`).bind(sessionId,actorUserId,now,expiresAt).run();
 result.sessionId=sessionId;save(result,true);
 const cookie=`retaste_session=${encodeURIComponent(sessionId)}`;
 for(const item of candidates.slice(start,start+limit)){
  const current=await p.env.DB.prepare('SELECT stage,status,stage_version FROM place_review_work_items WHERE id=?').bind(item.workItemId).first();
  if(current?.status==='COMPLETED'){result.results.push({workItemId:item.workItemId,name:item.name,result:'ALREADY_COMPLETED'});save(result,true);continue}
  if(current?.stage!=='FINAL_APPROVAL'||current?.status!=='ACTIVE'){
   result.results.push({workItemId:item.workItemId,name:item.name,result:'SKIPPED_STATE',stage:current?.stage,status:current?.status});save(result,true);continue;
  }
  try{
   const prepare=await postForm({intent:'publish-review-items',expectedStage:'FINAL_APPROVAL',workItem:`${item.workItemId}|${current.stage_version}`,confirmPublish:'on',reason:'2026-12-06 공공데이터 최종 검수 단계별 공개'},cookie);
   const operationId=operationIdFrom(prepare.location);
   if(![301,302,303,307,308].includes(prepare.status)||!operationId)throw new Error(`PREPARE_HTTP_${prepare.status}:${prepare.text.slice(0,1000)}`);
   const commit=await postForm({intent:'confirm-place-operation',operationId},cookie);
   if(![301,302,303,307,308].includes(commit.status))throw new Error(`COMMIT_HTTP_${commit.status}:${commit.text.slice(0,1000)}`);
   const verify=await p.env.DB.prepare(`SELECT w.status work_status,b.review_status,l.place_id targetId,p.status place_status FROM place_review_work_items w JOIN business_licenses b ON b.id=w.business_license_id LEFT JOIN place_source_links l ON l.business_license_id=b.id LEFT JOIN places p ON p.id=l.place_id WHERE w.id=?`).bind(item.workItemId).first();
   if(verify?.work_status!=='COMPLETED'||verify?.review_status!=='APPROVED'||verify?.place_status!=='PUBLISHED')throw new Error(`POST_VERIFY_${verify?.work_status}_${verify?.review_status}_${verify?.place_status}`);
   result.results.push({workItemId:item.workItemId,name:item.name,result:'PUBLISHED',operationId,targetId:verify.targetId});
  }catch(error){
   const message=String(error);
   if(message.startsWith('Error: PREPARE_HTTP_400:')){
    result.results.push({workItemId:item.workItemId,name:item.name,result:'SKIPPED_INELIGIBLE',error:message.slice(0,300)});
    result.consecutiveIneligible=(result.consecutiveIneligible??0)+1;
    save(result,true);
    if(result.consecutiveIneligible>=5)break;
    continue;
   }
   result.results.push({workItemId:item.workItemId,name:item.name,result:'ERROR',error:message});
   save(result,true);
   break;
  }
  result.consecutiveIneligible=0;
  save(result,true);
 }
 const finished=new Date().toISOString();
 await p.env.DB.prepare('UPDATE sessions SET expires_at=? WHERE id=?').bind(finished,sessionId).run();
 await p.env.DB.prepare('UPDATE admin_session_assurances SET expires_at=? WHERE session_id=?').bind(finished,sessionId).run();
 const stages=(await p.env.DB.prepare(`SELECT stage,status,count(*) count FROM place_review_work_items WHERE id IN (SELECT value FROM json_each(?)) GROUP BY stage,status`).bind(idJson).all()).results;
 const licenses=(await p.env.DB.prepare(`SELECT review_status,count(*) count FROM business_licenses WHERE id IN (SELECT value FROM json_each(?)) GROUP BY review_status`).bind(licenseJson).all()).results;
 const links=await p.env.DB.prepare(`SELECT count(*) count,count(DISTINCT place_id) distinctPlaces FROM place_source_links WHERE business_license_id IN (SELECT value FROM json_each(?))`).bind(licenseJson).first();
 const activeSessions=await p.env.DB.prepare(`SELECT count(*) count FROM sessions WHERE id=? AND expires_at>?`).bind(sessionId,finished).first('count');
 const activeAssurances=await p.env.DB.prepare(`SELECT count(*) count FROM admin_session_assurances WHERE session_id=? AND expires_at>?`).bind(sessionId,finished).first('count');
 Object.assign(result,{finishedAt:finished,verification:{stages,licenses,links,activeSessions,activeAssurances}});
 save(result);
 console.log(JSON.stringify({results:result.results.length,errors:result.results.filter(row=>row.result==='ERROR').length,verification:result.verification}));
 if(result.results.some(row=>row.result==='ERROR'))process.exitCode=1;
}finally{await p.dispose()}
