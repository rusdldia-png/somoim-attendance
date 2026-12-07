'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createWorkbook, columnName } = require('../src/xlsx_writer.cjs');
const { ensureDatabases } = require('../src/init_db.cjs');

// .xlsx(zip) 안의 파일 하나를 꺼내 문자열로 돌려줍니다.
function readZipEntry(buffer, wanted) {
  let offset = 0;
  while (buffer.readUInt32LE(offset) === 0x04034b50) {
    const size = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
    const start = offset + 30 + nameLength + extraLength;
    if (name === wanted) return zlib.inflateRawSync(buffer.subarray(start, start + size)).toString('utf8');
    offset = start + size;
  }
  return null;
}

test('열 이름 변환', () => {
  assert.equal(columnName(0), 'A');
  assert.equal(columnName(25), 'Z');
  assert.equal(columnName(26), 'AA');
  assert.equal(columnName(701), 'ZZ');
});

test('여러 시트 xlsx 생성과 특수문자 이스케이프', () => {
  const out = createWorkbook([
    { name: '회원목록', headers: ['이름', '출석률'], rows: [['A&<B>', 0.5]], percentColumns: [1] },
    { name: '모임/목록', headers: ['날짜'], rows: [] },
  ]);
  assert.equal(out.subarray(0, 2).toString(), 'PK');
  const workbook = readZipEntry(out, 'xl/workbook.xml');
  assert.match(workbook, /name="회원목록"/);
  assert.match(workbook, /name="모임 목록"/, '시트 이름에 쓸 수 없는 문자는 공백으로 바뀜');
  const sheet1 = readZipEntry(out, 'xl/worksheets/sheet1.xml');
  assert.match(sheet1, /A&amp;&lt;B&gt;/);
  assert.match(sheet1, /<c r="B2" s="3"><v>0.5<\/v><\/c>/);
  assert.ok(readZipEntry(out, 'xl/worksheets/sheet2.xml'));
});

test('첫 실행 때 빈 DB를 만들고 이미 있으면 건드리지 않음', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-attendance-'));
  try {
    const created = ensureDatabases(root);
    assert.equal(created.length, 2);
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(root, 'data', 'attendance_stage3.sqlite'));
    assert.equal(db.prepare('SELECT COUNT(*) n FROM members').get().n, 0);
    assert.equal(db.prepare("SELECT setting_value v FROM app_settings WHERE setting_key='auto_collection_enabled'").get().v, '0', '자동수집은 기본 꺼짐');
    db.close();
    assert.deepEqual(ensureDatabases(root), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
