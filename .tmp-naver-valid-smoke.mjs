import { writeFileSync } from 'node:fs';
const { getPlatformProxy } = await import('wrangler');
const origin='https://retaste-beta.retaste-beta.workers.dev';
const workItemId='intake:05d2b2c239c4a209e5af5709dfeecd5810eb9e2e460edce5462d4823a9911544:127';
const outPath='/Users/jaysong/Downloads/instagram_place_intake_build_20261205/naver-valid-smoke-20261207.json';
const p=await getPlatformProxy({configPath:'/tmp/retaste-intake-wrangler.json',remoteBindings:true,envFiles:[],persist:false});
const out={startedAt:new Date().toISOString(),workItemId};
function q(sql,...binds){return p.env.DB.prepare(sql).bind(...binds)}
try{
 const before=await q(`SELECT w.stage,w.status,w.stage_version,p.name,p.address,p.status place_status,l.naver_status,l.naver_last_checked_at FROM place_review_work_items w JOIN places p ON p.id=w.place_id LEFT JOIN place_liveness_states l ON l.place_id=p.id WHERE w.id=?`,workItemId).first();
 out.before=before;
 if(!before||before.stage!=='NAVER_VERIFICATION'||before.status!=='ACTIVE') throw new Error('PRECHECK_STATE');
 const sessionId=crypto.randomUUID(), now=new Date().toISOString(), expiresAt=new Date(Date.now()+10*60*1000).toISOString();
 await q('INSERT INTO sessions(id,user_id,expires_at,created_at) VALUES(?,?,?,?)',sessionId,'code-admin',expiresAt,now).run();
 await q(`INSERT INTO admin_session_assurances(session_id,actor_user_id,method,verified_at,expires_at) VALUES(?,?,'PASSWORD',?,?)`,sessionId,'code-admin',now,expiresAt).run();
 out.sessionId=sessionId;
 const body=new URLSearchParams({intent:'auto-verify-review-item-with-naver',expectedStage:'NAVER_VERIFICATION',workItem:`${workItemId}|${before.stage_version}`}).toString();
 const response=await fetch(`${origin}/admin/place-operations`,{method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded',origin,cookie:`retaste_session=${encodeURIComponent(sessionId)}`,'user-agent':'Mozilla/5.0'},body});
 const text=await response.text();
 out.response={status:response.status,location:response.headers.get('location'),text:text.slice(0,3000)};
 const finished=new Date().toISOString();
 await q('UPDATE sessions SET expires_at=? WHERE id=?',finished,sessionId).run();
 await q('UPDATE admin_session_assurances SET expires_at=? WHERE session_id=?',finished,sessionId).run();
 out.after=await q(`SELECT w.stage,w.status,w.stage_version,p.name,l.naver_status,l.naver_last_checked_at,l.naver_mapped_category_id FROM place_review_work_items w JOIN places p ON p.id=w.place_id LEFT JOIN place_liveness_states l ON l.place_id=p.id WHERE w.id=?`,workItemId).first();
 out.quotaRows=(await q(`SELECT utc_day,cutover_state,reserved_total,reserved_gwangju,reserved_jeonnam,last_reservation_id,updated_at FROM provider_daily_quotas WHERE provider='NAVER_LOCAL_SEARCH' AND utc_day=?`,finished.slice(0,10)).all()).results;
 out.attempts=(await q(`SELECT id,region_code,source,outcome,failure_code,reserved_at,dispatch_started_at,finished_at,run_id FROM provider_call_attempts WHERE provider='NAVER_LOCAL_SEARCH' AND utc_day=? ORDER BY reserved_at`,finished.slice(0,10)).all()).results;
 out.activeSessions=await q('SELECT count(*) c FROM sessions WHERE id=? AND expires_at>?',sessionId,finished).first('c');
 out.activeAssurances=await q('SELECT count(*) c FROM admin_session_assurances WHERE session_id=? AND expires_at>?',sessionId,finished).first('c');
 out.finishedAt=finished;
 writeFileSync(outPath,JSON.stringify(out,null,2));
 console.log(JSON.stringify({status:response.status,after:out.after,quotaRows:out.quotaRows,attempts:out.attempts,activeSessions:out.activeSessions,activeAssurances:out.activeAssurances}));
}finally{await p.dispose()}
