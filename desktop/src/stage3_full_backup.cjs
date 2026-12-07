'use strict';
const path=require('node:path');
const fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const features=require('./stage3_features.cjs');
const i=process.argv.indexOf('--project-root');
const root=path.resolve(i>=0?process.argv[i+1]:path.join(__dirname,'..'));
const dbPath=path.join(root,'data','attendance_stage3.sqlite');
if(fs.existsSync(dbPath)){
  const db=new DatabaseSync(dbPath);
  try{console.log(features.createFullBackup(db,root,process.argv.includes('--reason')?process.argv[process.argv.indexOf('--reason')+1]:'manual','manual'));}
  finally{db.close();}
}
