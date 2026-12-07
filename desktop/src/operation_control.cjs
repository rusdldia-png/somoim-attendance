'use strict';
const fs=require('node:fs'),path=require('node:path');
function suspended(projectRoot){
  const file=path.join(projectRoot,'config','operation_control.json');
  if(!fs.existsSync(file))return false;
  // A damaged stop file must never resume unattended work.
  try{return JSON.parse(fs.readFileSync(file,'utf8')).suspended!==false;}catch{return true;}
}
module.exports={suspended};
