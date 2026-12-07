import{env}from'cloudflare:workers';
import{centralDataSnapshotSchema}from'../../db/schema';
import{sanitizeSnapshot,sanitizeSnapshotRecord,queueRetentionSweep}from'./_remote-privacy';

export type SnapshotRecord={cache_key:string;body_json:string;versions_json:string;synced_at:string;updated_at:string};

let schemaPromise:Promise<void>|null=null;

function database(){return(env as unknown as{DB?:D1Database}).DB}
export async function ensureCentralSnapshotDb(){
  const db=database();
  if(!db)return null;
  if(!schemaPromise)schemaPromise=db.prepare(centralDataSnapshotSchema).run().then(()=>undefined).catch(error=>{schemaPromise=null;throw error});
  await schemaPromise;
  return db;
}
export async function readSnapshotRecord(cacheKey:string){
  const db=await ensureCentralSnapshotDb();
  if(!db)return null;
  queueRetentionSweep();return sanitizeSnapshotRecord(await db.prepare('SELECT cache_key,body_json,versions_json,synced_at,updated_at FROM central_data_snapshots WHERE cache_key=?').bind(cacheKey).first<SnapshotRecord>());
}
export async function readLatestSnapshotRecord(prefix:string){
  const db=await ensureCentralSnapshotDb();
  if(!db)return null;
  queueRetentionSweep();return sanitizeSnapshotRecord(await db.prepare('SELECT cache_key,body_json,versions_json,synced_at,updated_at FROM central_data_snapshots WHERE cache_key LIKE ? ORDER BY updated_at DESC LIMIT 1').bind(`${prefix}%`).first<SnapshotRecord>());
}
export async function listSnapshotRecords(pattern:string){
  const db=await ensureCentralSnapshotDb();
  if(!db)return[];
  return Promise.all((await db.prepare('SELECT cache_key,body_json,versions_json,synced_at,updated_at FROM central_data_snapshots WHERE cache_key LIKE ?').bind(pattern).all<SnapshotRecord>()).results.map(row=>sanitizeSnapshotRecord(row)));
}
export async function upsertSnapshotRecord(cacheKey:string,body:unknown,versions:Record<string,string>,syncedAt:string){
  const db=await ensureCentralSnapshotDb();
  if(!db)return;
  const updatedAt=new Date().toISOString();if(body&&typeof body==='object'&&'sheets'in body)body=await sanitizeSnapshot(body as {sheets:Record<string,Record<string,string>[]>});
  await db.prepare(`INSERT INTO central_data_snapshots(cache_key,body_json,versions_json,synced_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(cache_key) DO UPDATE SET body_json=excluded.body_json,versions_json=excluded.versions_json,synced_at=excluded.synced_at,updated_at=excluded.updated_at`).bind(cacheKey,JSON.stringify(body),JSON.stringify(versions),syncedAt,updatedAt).run();
}
