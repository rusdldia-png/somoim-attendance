# 설치·운영 안내

새 크루가 빈 상태에서 시작하는 순서입니다. 기존 운영 중인 크루의 폴더 위에 덮어쓰지 마세요.

## 1. 관리 프로그램 첫 설정

```bash
cd desktop
npm install
npm run setup     # http://127.0.0.1:43170/
```

첫 설정 화면에서 크루명, 월 출석 기준 횟수, 기준 적용 시작월, 소모임 크루 주소(선택)를 저장합니다.
소모임 주소가 없어도 회원 관리와 수동 출석은 쓸 수 있습니다.

설정 파일로 한 번에 적용할 수도 있습니다.

```bash
cp ../crew-settings.example.json 크루설정.json   # 값 수정 후
node src/configure_crew.cjs --settings 크루설정.json
```

이 명령은 `desktop/config/crew.json`과 `web/app/crew-config.ts`를 함께 만듭니다. 키나 비밀번호는 받지 않습니다.

출석 기준 규칙은 다음과 같습니다.
- 적용 시작월 이전은 0회(미달 판정 없음), 이후는 설정한 횟수입니다.
- 가입 후 14일 유예가 걸친 달은 판정에서 빠집니다.
- 출석 미달이어도 자동으로 탈퇴 처리하지 않습니다.
- 회원을 등록한 뒤에는 첫 설정 화면에서 크루 주소와 출석 기준을 바꿀 수 없습니다.

## 2. 프로그램 실행과 회원 등록

```bash
npm start         # http://127.0.0.1:43151/
```

회원 관리에서 회원을 등록하고, 담당자를 운영진으로 지정한 뒤 새 비밀번호를 설정합니다.

## 3. 웹뷰 배포 (Cloudflare Workers)

```bash
cd web
pnpm install
pnpm build
```

1. Cloudflare에 D1 데이터베이스(바인딩 이름 `DB`)와 R2 버킷(바인딩 이름 `PROFILE_IMAGES`)을 만듭니다.
2. `web/drizzle/`의 SQL을 번호 순서대로 새 D1에 적용합니다. 회원 자료를 복원하는 SQL은 없습니다.
3. 다음 환경변수를 새로 발급한 값으로 배포 환경에만 저장합니다. 저장소에는 넣지 않습니다.
   - `GOOGLE_SHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`
   - `VOTE_ADMIN_PIN`, `VOTE_MONITOR_SECRET`(32자 이상 임의 문자열)
4. 배포 후 받은 `https://` 주소를 관리 프로그램 첫 설정의 "웹뷰 HTTPS 주소"에 저장하고 프로그램을 다시 시작합니다.

> 원래 버전은 ChatGPT Sites(`@openai/sites-vite-plugin`, `web/.openai/hosting.json`)로 배포했습니다. 다른 방식으로 배포하면 `vite.config.ts`의 해당 플러그인을 Cloudflare 기본 설정으로 바꿔야 할 수 있습니다.

## 4. Google 연결

1. Google Cloud에서 서비스 계정을 만들고, 새 빈 Google Sheet에 그 계정의 편집 권한을 줍니다.
2. `desktop/config/google_members_sync.example.json`을 복사해 `google_members_sync.json`을 만들고, 시트 ID와 서비스 계정 키 파일 경로를 적습니다. 키 파일은 저장소 밖 안전한 폴더에 둡니다.
3. 프로필 사진을 Drive에 올리려면 데스크톱용 OAuth 클라이언트를 만들어 `google-drive-oauth-client.json`으로 저장하고, 프로그램에서 승인합니다.
4. 프로그램의 설정 > 동기화에서 전체 동기화를 실행하고, 시트에 탭과 자료가 만들어졌는지 확인합니다.

연결을 확인하기 전에는 자동수집·자동동기화를 켜지 마세요.

## 5. 백업과 업데이트

업데이트하거나 담당자를 바꿀 때는 다음 위치를 반드시 보존합니다.

- `desktop/data/` (DB와 `profiles` 포함)
- `desktop/profiles/` (있는 경우), `desktop/backup/`
- `desktop/config/`, `desktop/config.json`

담당자를 바꿀 때는 프로그램을 종료하고 전체 백업을 만든 뒤 위 폴더를 안전한 경로로 따로 전달합니다.

```bash
node src/stage3_full_backup.cjs --project-root . --reason manual_handover
```

새 환경에서 동작을 확인하기 전에는 기존 자료와 키를 지우지 마세요.
