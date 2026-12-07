let schemaReady:Promise<void>|null=null;
async function ensureSchema(db:D1Database){if(!schemaReady)schemaReady=db.prepare(`CREATE TABLE IF NOT EXISTS security_rate_limits (bucket TEXT NOT NULL, subject_hash TEXT NOT NULL, window_started_at INTEGER NOT NULL, request_count INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(bucket,subject_hash))`).run().then(()=>undefined).catch(error=>{schemaReady=null;throw error});await schemaReady}
export async function enforceRateLimit(db:D1Database,request:Request,bucket:string,subject:string,limit:number,windowSeconds:number){
  await ensureSchema(db);
  const ip=request.headers.get('cf-connecting-ip')||request.headers.get('x-real-ip')||'unknown',bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${bucket}:${ip}:${subject}`)),hash=[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join(''),now=Math.floor(Date.now()/1000),row=await db.prepare('SELECT window_started_at,request_count FROM security_rate_limits WHERE bucket=? AND subject_hash=?').bind(bucket,hash).first<{window_started_at:number;request_count:number}>(),started=row&&now-Number(row.window_started_at)<windowSeconds?Number(row.window_started_at):now,count=started===Number(row?.window_started_at)?Number(row?.request_count||0):0;
  if(count>=limit)return false;
  await db.prepare(`INSERT INTO security_rate_limits(bucket,subject_hash,window_started_at,request_count,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(bucket,subject_hash) DO UPDATE SET window_started_at=excluded.window_started_at,request_count=excluded.request_count,updated_at=excluded.updated_at`).bind(bucket,hash,started,count+1,new Date().toISOString()).run();
  return true;
}

export async function enforceSubjectRateLimit(db:D1Database,bucket:string,subject:string,limit:number,windowSeconds:number){
  await ensureSchema(db);
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${bucket}:subject:${subject}`)),hash=[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join(''),now=Math.floor(Date.now()/1000),row=await db.prepare('SELECT window_started_at,request_count FROM security_rate_limits WHERE bucket=? AND subject_hash=?').bind(bucket,hash).first<{window_started_at:number;request_count:number}>(),started=row&&now-Number(row.window_started_at)<windowSeconds?Number(row.window_started_at):now,count=started===Number(row?.window_started_at)?Number(row?.request_count||0):0;
  if(count>=limit)return false;
  await db.prepare(`INSERT INTO security_rate_limits(bucket,subject_hash,window_started_at,request_count,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(bucket,subject_hash) DO UPDATE SET window_started_at=excluded.window_started_at,request_count=excluded.request_count,updated_at=excluded.updated_at`).bind(bucket,hash,started,count+1,new Date().toISOString()).run();
  return true;
}

// A single write counts concurrent credential guesses without a read/write race.
export async function enforceAtomicSubjectRateLimit(db:D1Database,bucket:string,subject:string,limit:number,windowSeconds:number){
  await ensureSchema(db);
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`${bucket}:subject:${subject}`)),hash=[...new Uint8Array(bytes)].map(value=>value.toString(16).padStart(2,'0')).join(''),now=Math.floor(Date.now()/1000),cutoff=now-windowSeconds;
  const row=await db.prepare(`INSERT INTO security_rate_limits(bucket,subject_hash,window_started_at,request_count,updated_at) VALUES(?,?,?,1,?)
    ON CONFLICT(bucket,subject_hash) DO UPDATE SET window_started_at=CASE WHEN window_started_at<=? THEN excluded.window_started_at ELSE window_started_at END,
    request_count=CASE WHEN window_started_at<=? THEN 1 ELSE request_count+1 END,updated_at=excluded.updated_at RETURNING request_count`)
    .bind(bucket,hash,now,new Date().toISOString(),cutoff,cutoff).first<{request_count:number}>();
  return Boolean(row&&Number(row.request_count)<=limit);
}
