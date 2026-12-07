'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { chromium } = require('playwright');
const {groupHeadingPattern,assertUniqueSchedules,scheduleCoverage}=require('./web_event_lifecycle.cjs');

const args = process.argv.slice(2);
const rootArgIndex = args.indexOf('--project-root');
const PROJECT_ROOT = rootArgIndex >= 0 ? path.resolve(args[rootArgIndex + 1]) : path.resolve(__dirname, '..');
if(require('./operation_control.cjs').suspended(PROJECT_ROOT))throw new Error('운영이 중지되어 웹 수집을 실행하지 않습니다.');
const appConfig=path.join(PROJECT_ROOT,'app','config.json'),packagedConfig=path.join(PROJECT_ROOT,'config.json');
const CONFIG = JSON.parse(fs.readFileSync(fs.existsSync(appConfig)?appConfig:packagedConfig, 'utf8'));

if(!CONFIG.group_url||!CONFIG.group_page_id)throw Error('첫 설정에서 소모임 크루 주소를 먼저 저장해 주세요.');
const PATHS = {
  data: path.join(PROJECT_ROOT, 'data'),
  database: path.join(PROJECT_ROOT, 'data', 'attendance_stage2.sqlite'),
  rawWeb: path.join(PROJECT_ROOT, 'data', 'raw', 'web'),
  screenshotInbox: path.join(PROJECT_ROOT, 'data', 'raw', 'screenshots', 'inbox'),
  screenshotProcessed: path.join(PROJECT_ROOT, 'data', 'raw', 'screenshots', 'registered'),
  processed: path.join(PROJECT_ROOT, 'data', 'processed'),
  unresolved: path.join(PROJECT_ROOT, 'data', 'unresolved'),
  logs: path.join(PROJECT_ROOT, 'data', 'logs'),
  backup: path.join(PROJECT_ROOT, 'backup', 'web_collection'),
  output: path.join(PROJECT_ROOT, 'output')
};

for (const dir of Object.values(PATHS).filter((value) => value !== PATHS.database && value !== PATHS.backup)) {
  fs.mkdirSync(dir, { recursive: true });
}

const collectionLockPath=path.join(PATHS.output,'run','web_collection.lock');
function processAlive(pid){if(!Number.isInteger(pid)||pid<=0)return false;try{process.kill(pid,0);return true;}catch{return false;}}
function acquireCollectorLock(){
  fs.mkdirSync(path.dirname(collectionLockPath),{recursive:true});
  const schedulerToken=args.includes('--scheduler-lock-token')?args[args.indexOf('--scheduler-lock-token')+1]:null;
  if(schedulerToken){const current=JSON.parse(fs.readFileSync(collectionLockPath,'utf8'));if(current.token!==schedulerToken)throw new Error('백그라운드 수집 잠금 소유권을 확인하지 못했습니다.');return{token:schedulerToken,owned:false};}
  const payload={pid:process.pid,token:crypto.randomUUID(),created_at:new Date().toISOString()};
  try{const fd=fs.openSync(collectionLockPath,'wx');fs.writeFileSync(fd,JSON.stringify(payload),'utf8');fs.closeSync(fd);return{...payload,owned:true};}catch(error){
    if(error.code!=='EEXIST')throw error;let old=null;try{old=JSON.parse(fs.readFileSync(collectionLockPath,'utf8'));}catch{}
    if(!processAlive(Number(old?.pid))&&(!old?.created_at||Date.now()-Date.parse(old.created_at)>60_000)){try{fs.unlinkSync(collectionLockPath);}catch{}return acquireCollectorLock();}
    throw new Error('이미 웹 수집이 실행 중입니다. 완료된 뒤 다시 시도해 주세요.');
  }
}
function releaseCollectorLock(lock){if(!lock?.owned)return;try{const current=JSON.parse(fs.readFileSync(collectionLockPath,'utf8'));if(current.token===lock.token)fs.unlinkSync(collectionLockPath);}catch{}}

function nowKst() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date()).reduce((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}+09:00`;
}

function stamp(value = nowKst()) {
  return value.slice(0, 19).replace(/[-:T]/g, '');
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function htmlEscape(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  }[ch]));
}

function extractProfileImageId(url) {
  const match = String(url || '').match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return match ? match[1].toLowerCase() : null;
}

function normalizeImageFamily(url) {
  const id = extractProfileImageId(url);
  if (id) return `profile:${id}`;
  return String(url || '').replace(/[tn](\.[a-z0-9]+)(?:\?.*)?$/i, '$1').toLowerCase();
}

function parseParticipantCountText(value) {
  const matches = [...String(value || '').matchAll(/(\d+)\s*\/\s*(\d+)/g)];
  if (!matches.length) return { applicant_count: null, capacity: null };
  // 카드에는 날짜(예: 8/27)와 참가자 수(예: 4/20)가 함께 있다.
  // 참가자 수는 카드 본문의 마지막 현재인원/정원 표기이다.
  const match = matches[matches.length - 1];
  return { applicant_count: Number(match[1]), capacity: Number(match[2]) };
}

function findBrowserExecutable() {
  const bundledCandidates = [];
  try { bundledCandidates.push(chromium.executablePath()); } catch {}
  const browserRoot = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (browserRoot && fs.existsSync(browserRoot)) {
    const visit = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) visit(full);
        else if (/^(?:chrome|chrome-headless-shell)\.exe$/i.test(entry.name)) bundledCandidates.push(full);
      }
    };
    visit(browserRoot);
  }
  const bundled = bundledCandidates.find((candidate) => candidate && fs.existsSync(candidate));
  if (bundled) return bundled;
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

function backupDatabase() {
  if (!fs.existsSync(PATHS.database)) return null;
  fs.mkdirSync(PATHS.backup, { recursive: true });
  const destination = path.join(PATHS.backup, `attendance_stage2_${stamp()}.sqlite`);
  fs.copyFileSync(PATHS.database, destination);
  return destination;
}

function openDatabase() {
  const db = new DatabaseSync(PATHS.database);
  db.exec(`
    PRAGMA journal_mode = DELETE;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS collections (
      collection_id TEXT PRIMARY KEY,
      collected_at TEXT NOT NULL,
      source_url TEXT NOT NULL,
      raw_directory TEXT NOT NULL,
      event_count INTEGER NOT NULL,
      result_status TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      event_id TEXT PRIMARY KEY,
      group_page_id TEXT NOT NULL,
      event_date TEXT NOT NULL,
      event_time TEXT NOT NULL,
      title TEXT NOT NULL,
      place TEXT,
      applicant_count INTEGER,
      visible_profile_count INTEGER NOT NULL,
      status TEXT NOT NULL,
      cover_image_url TEXT,
      first_seen_at TEXT NOT NULL,
      last_collected_at TEXT NOT NULL,
      latest_collection_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS event_profiles (
      event_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      image_url TEXT NOT NULL,
      profile_image_id TEXT,
      image_family_key TEXT NOT NULL,
      participant_order INTEGER NOT NULL,
      is_current INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      PRIMARY KEY (event_id, source_type, image_url),
      FOREIGN KEY (event_id) REFERENCES events(event_id)
    );

    CREATE TABLE IF NOT EXISTS event_snapshots (
      snapshot_id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      applicant_count INTEGER,
      visible_profile_count INTEGER NOT NULL,
      collection_status TEXT NOT NULL,
      profile_keys_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      UNIQUE(collection_id, event_id),
      FOREIGN KEY (collection_id) REFERENCES collections(collection_id),
      FOREIGN KEY (event_id) REFERENCES events(event_id)
    );

    CREATE TABLE IF NOT EXISTS screenshot_imports (
      screenshot_import_id TEXT PRIMARY KEY,
      event_id TEXT,
      original_path TEXT NOT NULL,
      file_sha256 TEXT NOT NULL UNIQUE,
      imported_at TEXT NOT NULL,
      analysis_status TEXT NOT NULL,
      notes TEXT,
      FOREIGN KEY (event_id) REFERENCES events(event_id)
    );

    CREATE TABLE IF NOT EXISTS screenshot_profiles (
      screenshot_profile_id TEXT PRIMARY KEY,
      screenshot_import_id TEXT NOT NULL,
      event_id TEXT,
      participant_order INTEGER,
      crop_path TEXT,
      extracted_name TEXT,
      profile_image_id TEXT,
      image_family_key TEXT,
      perceptual_hash TEXT,
      review_status TEXT NOT NULL DEFAULT 'needs_user_review',
      matched_web_image_url TEXT,
      extraction_region_json TEXT,
      FOREIGN KEY (screenshot_import_id) REFERENCES screenshot_imports(screenshot_import_id),
      FOREIGN KEY (event_id) REFERENCES events(event_id)
    );

    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      logged_at TEXT NOT NULL,
      level TEXT NOT NULL,
      code TEXT NOT NULL,
      message TEXT NOT NULL,
      event_id TEXT,
      details_json TEXT
    );
  `);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name='is_current'").get()) {
    db.exec('ALTER TABLE events ADD COLUMN is_current INTEGER NOT NULL DEFAULT 1');
  }
  if(!db.prepare("SELECT 1 FROM pragma_table_info('collections') WHERE name='schedule_coverage_json'").get())db.exec('ALTER TABLE collections ADD COLUMN schedule_coverage_json TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_event_snapshots_event_time ON event_snapshots(event_id,captured_at DESC);');
  return db;
}

function createLogger(db) {
  const day = nowKst().slice(0, 10);
  const logPath = path.join(PATHS.logs, `${day}.log`);
  const insert = db.prepare(`
    INSERT INTO logs (logged_at, level, code, message, event_id, details_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  return (level, code, message, eventId = null, details = null) => {
    const time = nowKst();
    const line = `[${time}] [${level}] [${code}] ${message}${eventId ? ` (event_id=${eventId})` : ''}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
    insert.run(time, level, code, message, eventId, details ? JSON.stringify(details) : null);
  };
}

function registerScreenshotInbox(db, log) {
  const supported = new Set(['.png', '.jpg', '.jpeg', '.webp']);
  const files = fs.readdirSync(PATHS.screenshotInbox, { withFileTypes: true })
    .filter((entry) => entry.isFile() && supported.has(path.extname(entry.name).toLowerCase()));
  const known = db.prepare('SELECT screenshot_import_id FROM screenshot_imports WHERE file_sha256 = ?');
  const insert = db.prepare(`
    INSERT INTO screenshot_imports
    (screenshot_import_id, event_id, original_path, file_sha256, imported_at, analysis_status, notes)
    VALUES (?, NULL, ?, ?, ?, 'pending_event_assignment', ?)
  `);
  let registered = 0;
  for (const file of files) {
    const fullPath = path.join(PATHS.screenshotInbox, file.name);
    const hash = sha256(fs.readFileSync(fullPath));
    if (known.get(hash)) continue;
    const id = `shot_${hash.slice(0, 24)}`;
    const preservedPath = path.join(PATHS.screenshotProcessed, `${hash}${path.extname(file.name).toLowerCase()}`);
    if (!fs.existsSync(preservedPath)) fs.copyFileSync(fullPath, preservedPath);
    insert.run(id, preservedPath, hash, nowKst(), `원래 파일명: ${file.name}. 아직 모임 지정과 프로필 영역 확인이 필요합니다.`);
    registered += 1;
    log('INFO', 'screenshot_registered', `앱 캡처 "${file.name}"을 원본으로 등록했습니다. 아직 자동 출석에는 사용하지 않습니다.`);
  }
  return registered;
}

async function collectFromWeb(log) {
  const executablePath = findBrowserExecutable();
  if (!executablePath) throw new Error('배포용 Chromium 또는 이 PC의 Chrome/Edge 브라우저를 찾지 못했습니다.');

  const browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const collectedAt = nowKst();
  const rawDir = path.join(PATHS.rawWeb, stamp(collectedAt));
  fs.mkdirSync(rawDir, { recursive: true });

  try {
    await page.goto(CONFIG.group_url, { waitUntil: 'domcontentloaded', timeout: CONFIG.browser_timeout_ms });
    try {
      await page.getByRole('heading', { level: 1, name: groupHeadingPattern(CONFIG.group_name) }).waitFor({ timeout: CONFIG.browser_timeout_ms });
    } catch (error) {
      log('ERROR', 'group_search_failure', '공개 페이지에서 크루 크루를 확인하지 못했습니다. 모임 이름이나 주소가 바뀌었는지 확인이 필요합니다.');
      throw error;
    }
    const scheduleHeading = page.getByRole('heading', { level: 2, name: /정모 일정/ }).first();
    await scheduleHeading.waitFor({ timeout: CONFIG.browser_timeout_ms });
    // 공개 페이지가 프로필 이미지를 불러오며 DOM을 다시 그릴 수 있으므로,
    // 잠시 전에 얻은 ElementHandle을 쓰지 않고 같은 evaluate 안에서 다시 찾아 스크롤한다.
    await page.evaluate(() => {
      const heading=[...document.querySelectorAll('h2')].find(element=>/정모 일정/.test(element.textContent||''));
      if(!heading)throw new Error('정모 일정 영역을 찾지 못했습니다.');
      heading.parentElement?.scrollIntoView({block:'center'});
    });
    await page.waitForTimeout(800);

    fs.writeFileSync(path.join(rawDir, 'group_page.html'), await page.content(), 'utf8');
    await page.screenshot({ path: path.join(rawDir, 'group_page.png'), fullPage: true });

    const extracted = await page.evaluate(() => {
      const heading=[...document.querySelectorAll('h2')].find(element=>/정모 일정/.test(element.textContent||''));
      const section=heading?.parentElement;
      if(!section)throw new Error('정모 일정 영역을 다시 찾지 못했습니다.');
      const result = [];
      for (const heading of section.querySelectorAll('h3')) {
        const detail = heading.parentElement;
        const card = detail && detail.parentElement;
        if (!detail || !card) continue;
        const cover = [...card.querySelectorAll('img')].find((img) => {
          const src = img.getAttribute('src') || '';
          return /\d{12}s\d*\./i.test(src);
        });
        const locationIcon = [...detail.querySelectorAll('img')].find((img) => (img.getAttribute('src') || '').includes('i_location2.svg'));
        const locationRow = locationIcon ? locationIcon.parentElement?.parentElement : null;
        const place = locationRow ? locationRow.querySelector('p')?.textContent?.trim() || '' : '';
        const profiles = [...card.querySelectorAll('img[alt="member face"]')].map((img, index) => ({
          image_url: img.getAttribute('src') || '',
          participant_order: index + 1,
          loaded: Boolean(img.complete && img.naturalWidth > 0)
        }));
        result.push({
          title: heading.textContent?.trim() || '',
          place,
          cover_image_url: cover?.getAttribute('src') || '',
          profiles,
          raw_text: card.innerText || ''
        });
      }
      return {heading:heading.textContent||'',events:result};
    });
    const rawEvents=extracted.events.map(raw=>({...raw,...parseParticipantCountText(raw.raw_text)}));

    const events = [];
    const usedEventIds = new Set();
    for (const raw of rawEvents) {
      const coverPattern = new RegExp(`${CONFIG.group_page_id}(\\d{8})(\\d{4})s\\d*\\.`, 'i');
      const match = raw.cover_image_url.match(coverPattern);
      if (!match) {
        log('ERROR', 'date_parse_failure', `"${raw.title || '제목 없음'}" 모임의 날짜와 시간을 읽지 못했습니다.`, null, raw);
        continue;
      }
      const [, ymd, hm] = match;
      const eventDate = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
      const eventTime = `${hm.slice(0, 2)}:${hm.slice(2, 4)}`;
      const baseEventId = `${CONFIG.group_page_id}_${ymd}_${hm}`;
      const eventId = usedEventIds.has(baseEventId)
        ? `${baseEventId}_${sha256(`${raw.title}|${raw.place}|${raw.cover_image_url}`).slice(0, 10)}`
        : baseEventId;
      if (usedEventIds.has(baseEventId)) log('WARN','event_id_time_collision',`같은 날짜와 시간의 다른 모임을 별도 event_id로 저장합니다: ${raw.title}`,eventId);
      usedEventIds.add(eventId);
      usedEventIds.add(baseEventId);
      const profiles = raw.profiles.map((profile) => ({
        ...profile,
        profile_image_id: extractProfileImageId(profile.image_url),
        image_family_key: normalizeImageFamily(profile.image_url)
      }));

      let status = 'complete';
      const problems = [];
      if (!raw.place) {
        status = 'collection_error';
        problems.push('장소를 확인하지 못했습니다.');
        log('ERROR', 'place_read_failure', `"${raw.title}" 모임의 장소를 읽지 못했습니다.`, eventId);
      }
      if (raw.applicant_count === null) {
        status = 'collection_error';
        problems.push('신청 인원을 확인하지 못했습니다.');
      } else if (raw.applicant_count !== profiles.length) {
        const exposureLimited=raw.applicant_count>15&&profiles.length<=15;
        status = exposureLimited?'web_exposure_limit':'needs_full_participant_check';
        problems.push(`신청자 ${raw.applicant_count}명 중 웹에서는 ${profiles.length}명만 확인됩니다.${exposureLimited?' 웹 노출 제한으로 캡처 보완이 필요합니다.':''}`);
        log(exposureLimited?'INFO':'WARN', exposureLimited?'web_exposure_limit':'participant_count_mismatch', `이 모임은 신청자가 ${raw.applicant_count}명이지만 현재 웹페이지에서 ${profiles.length}명만 확인됩니다. 앱 참가자 목록 캡처가 필요합니다.`, eventId);
      }
      const missingIds = profiles.filter((profile) => !profile.profile_image_id).length;
      if (missingIds > 0) {
        problems.push(`${missingIds}개 프로필은 기본 이미지이거나 이미지 식별값이 없습니다.`);
        log('WARN', 'profile_image_id_missing', `"${raw.title}" 모임에서 profile_image_id가 없는 프로필 ${missingIds}개를 확인했습니다.`, eventId);
      }
      const unloaded = profiles.filter((profile) => !profile.loaded).length;
      if (unloaded > 0) {
        problems.push(`${unloaded}개 이미지가 화면에서 완전히 로드되지 않았습니다.`);
        if (status === 'complete') status = 'collection_error';
        log('WARN', 'profile_image_load_failure', `"${raw.title}" 모임에서 프로필 이미지 ${unloaded}개가 완전히 로드되지 않았습니다. URL은 원본 기록에 보존했습니다.`, eventId);
      }

      events.push({
        event_id: eventId,
        group_page_id: CONFIG.group_page_id,
        date: eventDate,
        time: eventTime,
        title: raw.title,
        place: raw.place,
        applicant_count: raw.applicant_count,
        visible_profile_count: profiles.length,
        profiles,
        collected_at: collectedAt,
        status,
        status_message: problems.join(' '),
        cover_image_url: raw.cover_image_url,
        source_url: CONFIG.group_url
      });
    }

    assertUniqueSchedules(events);
    const coverage=scheduleCoverage(extracted.heading,rawEvents.length,events);
    let newMembers;try{newMembers=await require('./web_new_members.cjs').collectNewMembers(page,PROJECT_ROOT);}catch(error){newMembers={status:'error',items:[],error:error.message};log('WARN','new_member_read_failure',error.message);}
    const rawPayload = {
      new_members:newMembers,
      schedule_coverage:coverage,
      collected_at: collectedAt,
      source_url: CONFIG.group_url,
      group_page_id: CONFIG.group_page_id,
      raw_events: rawEvents,
      normalized_events: events
    };
    fs.writeFileSync(path.join(rawDir, 'collection.json'), JSON.stringify(rawPayload, null, 2), 'utf8');
    return { collectedAt, rawDir, events, coverage };
  } catch (error) {
    log('ERROR', 'group_page_read_failure', `크루 공개 페이지를 읽지 못했습니다: ${error.message}`);
    try {
      fs.writeFileSync(path.join(rawDir, 'error_page.html'), await page.content(), 'utf8');
      await page.screenshot({ path: path.join(rawDir, 'error_page.png'), fullPage: true });
    } catch {}
    throw error;
  } finally {
    await context.close();
    await browser.close();
  }
}

function saveCollection(db, collection, log) {
  assertUniqueSchedules(collection.events);
  const collectionId = `web_${stamp(collection.collectedAt)}_${sha256(collection.rawDir).slice(0, 8)}`;
  const upsertEvent = db.prepare(`
    INSERT INTO events
      (event_id, group_page_id, event_date, event_time, title, place, applicant_count,
       visible_profile_count, status, cover_image_url, first_seen_at, last_collected_at, latest_collection_id, is_current)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(event_id) DO UPDATE SET
      title = excluded.title,
      place = excluded.place,
      applicant_count = excluded.applicant_count,
      visible_profile_count = excluded.visible_profile_count,
      status = excluded.status,
      cover_image_url = excluded.cover_image_url,
      last_collected_at = excluded.last_collected_at,
      latest_collection_id = excluded.latest_collection_id,
      is_current = 1
  `);
  const markOld = db.prepare(`UPDATE event_profiles SET is_current = 0 WHERE event_id = ? AND source_type = 'web'`);
  const upsertProfile = db.prepare(`
    INSERT INTO event_profiles
      (event_id, source_type, image_url, profile_image_id, image_family_key, participant_order,
       is_current, first_seen_at, last_seen_at)
    VALUES (?, 'web', ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(event_id, source_type, image_url) DO UPDATE SET
      profile_image_id = excluded.profile_image_id,
      image_family_key = excluded.image_family_key,
      participant_order = excluded.participant_order,
      is_current = 1,
      last_seen_at = excluded.last_seen_at
  `);
  const insertSnapshot = db.prepare(`
    INSERT INTO event_snapshots
      (snapshot_id, collection_id, event_id, captured_at, applicant_count,
       visible_profile_count, collection_status, profile_keys_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(collection_id, event_id) DO NOTHING
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    const resultStatus = collection.events.some((event) => event.status !== 'complete') ? 'needs_review' : 'complete';
    db.prepare(`
      INSERT INTO collections
      (collection_id, collected_at, source_url, raw_directory, event_count, result_status, schedule_coverage_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(collectionId, collection.collectedAt, CONFIG.group_url, collection.rawDir, collection.events.length, resultStatus,JSON.stringify(collection.coverage||null));
    db.prepare('UPDATE events SET is_current=0').run();
    db.prepare(`UPDATE event_profiles SET is_current=0 WHERE source_type='web' AND event_id IN
      (SELECT event_id FROM events WHERE event_date>=?)`).run(collection.collectedAt.slice(0,10));
    for (const event of collection.events) {
      upsertEvent.run(
        event.event_id, event.group_page_id, event.date, event.time, event.title, event.place,
        event.applicant_count, event.visible_profile_count, event.status, event.cover_image_url,
        event.collected_at, event.collected_at, collectionId
      );
      markOld.run(event.event_id);
      for (const profile of event.profiles) {
        upsertProfile.run(
          event.event_id, profile.image_url, profile.profile_image_id, profile.image_family_key,
          profile.participant_order, event.collected_at, event.collected_at
        );
      }
      const profileKeys = event.profiles.map((profile) => ({
        image_url: profile.image_url,
        profile_image_id: profile.profile_image_id || null,
        image_family_key: profile.image_family_key,
        participant_order: profile.participant_order
      }));
      insertSnapshot.run(
        `SNAP_${sha256(`${collectionId}|${event.event_id}`).slice(0, 24)}`,
        collectionId,
        event.event_id,
        event.collected_at,
        event.applicant_count,
        event.visible_profile_count,
        event.status,
        JSON.stringify(profileKeys),
        event.collected_at
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    log('ERROR', 'database_save_failure', `수집 결과를 저장하지 못했습니다: ${error.message}`);
    throw error;
  }
  return collectionId;
}

function writeOutputs(db, collection, screenshotRegistered) {
  const latest = {
    project: '크루 출석관리 자동화 2단계',
    purpose: '읽기 전용 웹 수집 및 앱 캡처 보완 준비',
    collected_at: collection.collectedAt,
    source_url: CONFIG.group_url,
    screenshot_files_newly_registered: screenshotRegistered,
    important_rule: 'status가 complete가 아닌 모임은 최종 출석 확정에 사용할 수 없습니다.',
    events: collection.events
  };
  fs.writeFileSync(path.join(PATHS.processed, 'latest_events.json'), JSON.stringify(latest, null, 2), 'utf8');
  fs.writeFileSync(path.join(PATHS.output, '최신_수집_결과.json'), JSON.stringify(latest, null, 2), 'utf8');

  const eventRows = collection.events.map((event) => {
    const isComplete = event.status === 'complete';
    const label = isComplete ? '정상 수집' : event.status === 'needs_full_participant_check' ? '전체 참가자 확인 필요' : '수집 오류 확인 필요';
    return `<tr>
      <td>${htmlEscape(event.date)} ${htmlEscape(event.time)}</td>
      <td><strong>${htmlEscape(event.title)}</strong><br><span class="muted">${htmlEscape(event.place)}</span></td>
      <td>${event.applicant_count ?? '-'}</td>
      <td>${event.visible_profile_count}</td>
      <td><span class="badge ${isComplete ? 'ok' : 'warn'}">${label}</span><div class="note">${htmlEscape(event.status_message)}</div></td>
    </tr>`;
  }).join('\n');

  const counts = db.prepare('SELECT COUNT(*) AS events FROM events').get();
  const screenshotCount = db.prepare('SELECT COUNT(*) AS screenshots FROM screenshot_imports').get();
  const html = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>크루 최신 수집 결과</title>
<style>
body{font-family:"Malgun Gothic",sans-serif;background:#f5f7fb;color:#172033;margin:0;padding:28px}.wrap{max-width:1050px;margin:auto}.card{background:#fff;border-radius:16px;padding:24px;box-shadow:0 5px 20px #1e293b14;margin-bottom:18px}h1{margin:0 0 8px;font-size:28px}h2{font-size:18px;margin:0 0 14px}.muted{color:#6b7280}.summary{display:flex;gap:12px;flex-wrap:wrap}.pill{background:#eef2ff;border-radius:12px;padding:12px 16px}.pill strong{font-size:22px;display:block}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:13px 10px;border-bottom:1px solid #e5e7eb;vertical-align:top}th{font-size:13px;color:#64748b}.badge{display:inline-block;padding:5px 9px;border-radius:999px;font-size:13px;font-weight:700}.ok{background:#dcfce7;color:#166534}.warn{background:#fff1d6;color:#9a4d00}.note{font-size:12px;color:#6b7280;margin-top:6px}.warning{border-left:5px solid #f59e0b}.path{word-break:break-all;background:#f8fafc;padding:10px;border-radius:8px;font-size:13px}
</style></head><body><div class="wrap">
<div class="card"><h1>크루 최신 수집 결과</h1><div class="muted">수집 시각: ${htmlEscape(collection.collectedAt)}</div></div>
<div class="card summary"><div class="pill"><strong>${collection.events.length}</strong>이번 수집 모임</div><div class="pill"><strong>${counts.events}</strong>중복 제외 저장 모임</div><div class="pill"><strong>${screenshotCount.screenshots}</strong>등록된 앱 캡처</div></div>
<div class="card"><h2>모임별 안전 상태</h2><table><thead><tr><th>일시</th><th>모임</th><th>신청 인원</th><th>웹 사진</th><th>상태</th></tr></thead><tbody>${eventRows}</tbody></table></div>
<div class="card warning"><h2>중요</h2><p>신청 인원과 웹 사진 수가 다르면 현재 보이는 사람만으로 출석을 확정하지 않습니다. 해당 모임은 앱 참가자 목록 캡처가 추가될 때까지 계속 확인 필요 상태로 남습니다.</p></div>
<div class="card"><h2>원본 보존 위치</h2><div class="path">${htmlEscape(collection.rawDir)}</div><p class="muted">웹페이지 HTML, 화면 이미지, 원본 수집 JSON을 함께 보존했습니다.</p></div>
</div></body></html>`;
  fs.writeFileSync(path.join(PATHS.output, '최신_수집_결과.html'), html, 'utf8');

  const unresolved = collection.events.filter((event) => event.status !== 'complete');
  fs.writeFileSync(path.join(PATHS.unresolved, '확인필요_모임.json'), JSON.stringify(unresolved, null, 2), 'utf8');
}

async function main() {
  const collectorLock=acquireCollectorLock();
  let backup = null;
  const targetPath=path.join(PROJECT_ROOT,'data','attendance_stage3.sqlite');
  if(fs.existsSync(targetPath)&&fs.existsSync(PATHS.database)){
    const source=new DatabaseSync(PATHS.database,{readOnly:true});
    const migrating=!source.prepare("SELECT 1 FROM pragma_table_info('collections') WHERE name='schedule_coverage_json'").get();source.close();
    if(migrating){backup=backupDatabase();const target=new DatabaseSync(targetPath);try{require('./backup_service.cjs').createFullBackup(target,PROJECT_ROOT,'before_web_collection_coverage_schema','automatic');}finally{target.close();}}
  }
  const db = openDatabase();
  const log = createLogger(db);
  if (backup) log('INFO', 'database_backup_created', `데이터 변경 전에 백업을 만들었습니다: ${backup}`);
  log('INFO', 'collection_started', '크루 공개 페이지 읽기 전용 수집을 시작합니다.');
  try {
    const screenshots = registerScreenshotInbox(db, log);
    const collection = await collectFromWeb(log);
    if (collection.events.length === 0) {
      throw new Error('현재 페이지에서 정모 정보를 하나도 읽지 못했습니다.');
    }
    const collectionId = saveCollection(db, collection, log);
    writeOutputs(db, collection, screenshots);
    log('INFO', 'collection_completed', `모임 ${collection.events.length}건을 저장했습니다. 중복 모임은 기존 기록을 갱신했습니다.`, null, { collection_id: collectionId });

    const complete = collection.events.filter((event) => event.status === 'complete').length;
    const needsCheck = collection.events.filter((event) => event.status === 'needs_full_participant_check').length;
    console.log('');
    console.log('크루 모임 정보 수집이 완료되었습니다.');
    console.log(`- 정상 수집: ${complete}건`);
    console.log(`- 전체 참가자 확인 필요: ${needsCheck}건`);
    console.log(`- 결과 파일: ${path.join(PATHS.output, '최신_수집_결과.html')}`);
  } catch (error) {
    log('ERROR', 'collection_failed', `수집을 완료하지 못했습니다: ${error.message}`);
    console.error('');
    console.error(`수집 중 문제가 발생했습니다: ${error.message}`);
    process.exitCode = 1;
  } finally {
    db.close();
    releaseCollectorLock(collectorLock);
  }
}

if (require.main === module) main();

module.exports = { parseParticipantCountText, findBrowserExecutable, openDatabase, saveCollection };
