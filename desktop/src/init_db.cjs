'use strict';
// 첫 실행 때 data 폴더에 빈 SQLite DB를 만듭니다.
// 저장소에는 DB 파일 대신 schema/*.sql만 두어 회원·출석 자료가 Git에 올라가지 않게 합니다.

const fs = require('node:fs');
const path = require('node:path');

const DATABASES = ['attendance_stage2', 'attendance_stage3'];

function ensureDatabases(projectRoot) {
  const dataDir = path.join(projectRoot, 'data');
  const created = [];
  fs.mkdirSync(dataDir, { recursive: true });
  for (const name of DATABASES) {
    const dbFile = path.join(dataDir, `${name}.sqlite`);
    if (fs.existsSync(dbFile)) continue;
    const schemaFile = path.join(__dirname, '..', 'schema', `${name}.sql`);
    if (!fs.existsSync(schemaFile)) throw new Error(`DB 스키마 파일이 없습니다: ${schemaFile}`);
    const { DatabaseSync } = require('node:sqlite');
    const tempFile = `${dbFile}.creating`;
    fs.rmSync(tempFile, { force: true });
    const db = new DatabaseSync(tempFile);
    try {
      db.exec('BEGIN');
      db.exec(fs.readFileSync(schemaFile, 'utf8'));
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch {}
      db.close();
      fs.rmSync(tempFile, { force: true });
      throw error;
    }
    db.close();
    fs.renameSync(tempFile, dbFile);
    created.push(dbFile);
  }
  return created;
}

module.exports = { ensureDatabases };

if (require.main === module) {
  const i = process.argv.indexOf('--project-root');
  const root = path.resolve(i >= 0 ? process.argv[i + 1] : path.join(__dirname, '..'));
  const created = ensureDatabases(root);
  console.log(created.length ? `빈 DB를 만들었습니다:\n${created.join('\n')}` : '이미 DB가 있습니다. 변경하지 않았습니다.');
}
