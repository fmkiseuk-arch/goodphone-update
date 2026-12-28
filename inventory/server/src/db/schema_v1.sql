-- 굳폰 재고 1단계 표(버전 1). 뒤 버전은 더하기만 해요(칸·표를 지우거나 이름을 바꾸지 않아요).
-- 때는 UTC ms 정수, 날짜는 한국 날짜 'YYYY-MM-DD', 고르는 값은 약속 문서 1장의 영어 값 그대로예요.
-- chg = 바뀜 번호(트리거가 채워요), deleted = 지움 표시(줄은 지우지 않아요).

CREATE TABLE meta (                       -- 바뀜 번호를 세는 줄 하나
  id  INTEGER PRIMARY KEY CHECK (id = 1),
  chg INTEGER NOT NULL
);
INSERT INTO meta (id, chg) VALUES (1, 0);

CREATE TABLE local_kv (                   -- 이 PC에만 뜻이 있는 값(명단 사본, 백업·업데이트 진행). 바뀜 번호 없음
  key        TEXT PRIMARY KEY NOT NULL,
  value      TEXT NOT NULL,               -- JSON 글
  updated_at INTEGER NOT NULL
);

CREATE TABLE backup_runs (                -- 백업 장부(계획 3). 바뀜 번호 없음: 백업이 스스로를 다시 깨우지 않게
  run_id         INTEGER PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('full','delta','photos','local','pre_update')),
  backup_id      TEXT,
  epoch          TEXT NOT NULL,
  slot           TEXT,                    -- delta의 자리 'A'·'B'
  started_at     INTEGER NOT NULL,
  finished_at    INTEGER,
  ok             INTEGER,
  error_code     TEXT,
  chg_max        INTEGER,
  base_backup_id TEXT,
  parts          INTEGER,
  total_size     INTEGER,
  sha256         TEXT,
  local_path     TEXT,
  removed_at     INTEGER
);

CREATE TABLE settings (
  key     TEXT PRIMARY KEY NOT NULL,
  value   TEXT NOT NULL,                  -- JSON 글
  chg     INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE places (
  place_id INTEGER PRIMARY KEY NOT NULL CHECK (place_id BETWEEN 1 AND 2147483647),  -- 무작위(차례로 매기지 않아요)
  name     TEXT NOT NULL,
  sort     INTEGER NOT NULL DEFAULT 0,
  active   INTEGER NOT NULL DEFAULT 1,
  chg      INTEGER NOT NULL DEFAULT 0,
  deleted  INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX places_name ON places(name);
CREATE TRIGGER places_id_chosen BEFORE INSERT ON places WHEN NEW.place_id IS NULL OR NEW.place_id < 0   -- 번호를 안 주면 SQLite가 차례 번호를 매기니 막아요
BEGIN SELECT RAISE(ABORT, 'place_id must be random'); END;

CREATE TABLE place_alias (                -- 출퇴근 매장 이름 → 위치
  store    TEXT PRIMARY KEY NOT NULL,
  place_id INTEGER NOT NULL REFERENCES places(place_id),
  chg      INTEGER NOT NULL DEFAULT 0,
  deleted  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE suppliers (
  supplier_id     INTEGER PRIMARY KEY NOT NULL CHECK (supplier_id BETWEEN 1 AND 2147483647),  -- 무작위
  name            TEXT NOT NULL,
  cost_rule       TEXT NOT NULL DEFAULT 'release_price' CHECK (cost_rule IN ('release_price','cost_wait')),
  default_payment TEXT NOT NULL DEFAULT '여신',
  default_carrier TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  chg             INTEGER NOT NULL DEFAULT 0,
  deleted         INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX suppliers_name ON suppliers(name);
CREATE TRIGGER suppliers_id_chosen BEFORE INSERT ON suppliers WHEN NEW.supplier_id IS NULL OR NEW.supplier_id < 0
BEGIN SELECT RAISE(ABORT, 'supplier_id must be random'); END;

CREATE TABLE model_names (                -- 폰클 모델명(통신사 칸은 없어요)
  model_name_id INTEGER PRIMARY KEY,
  model_name    TEXT NOT NULL,
  pet_name      TEXT,
  capacity      TEXT,
  kind          TEXT NOT NULL DEFAULT '휴대폰',
  release_price INTEGER CHECK (release_price IS NULL OR release_price BETWEEN 0 AND 100000000),
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX model_names_name ON model_names(model_name);

CREATE TABLE models (                     -- 모델명 + 색상
  model_id      INTEGER PRIMARY KEY,
  model_name_id INTEGER NOT NULL REFERENCES model_names(model_name_id),
  colour        TEXT NOT NULL,
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX models_name_colour ON models(model_name_id, colour);

CREATE TABLE model_keys (                 -- 박스에서 읽히는 열쇠 → 모델
  kind       TEXT NOT NULL CHECK (kind IN ('gtin','label_key','code')),
  key        TEXT NOT NULL,
  model_id   INTEGER NOT NULL REFERENCES models(model_id),
  by_name    TEXT,
  by_gen     TEXT,
  by_role    TEXT,
  by_display TEXT,
  at         INTEGER NOT NULL,
  chg        INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, key)
);
CREATE INDEX model_keys_model ON model_keys(model_id);

CREATE TABLE devices (
  device_id     INTEGER PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('app','pc')),
  install_id    TEXT NOT NULL,            -- 앱: 설치 번호, PC: 브라우저 번호
  person        TEXT,                     -- 주인(명단 이름). PC의 관리자는 '관리자'
  state         TEXT NOT NULL CHECK (state IN ('approved','pending','rejected','released')),
  shared        INTEGER NOT NULL DEFAULT 0,
  model         TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  approved_by   TEXT,
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX devices_app ON devices(install_id) WHERE kind = 'app';          -- 폰은 설치 번호마다 한 줄
CREATE UNIQUE INDEX devices_pc  ON devices(install_id, person) WHERE kind = 'pc';   -- PC는 (브라우저, 사람) 짝
CREATE INDEX devices_person ON devices(person);

CREATE TABLE sessions (                   -- 열쇠와 대기표(해시만)
  session_id   INTEGER PRIMARY KEY,
  token_hash   TEXT NOT NULL,             -- 열쇠 글의 SHA-256(소문자 16진수)
  kind         TEXT NOT NULL CHECK (kind IN ('key','wait')),
  scope        TEXT NOT NULL CHECK (scope IN ('device','batch','pc')),
  device_id    INTEGER NOT NULL REFERENCES devices(device_id),
  name         TEXT,                      -- NULL = 사람 없는 열쇠(공용 폰)
  gen          TEXT,
  role         TEXT CHECK (role IS NULL OR role IN ('staff','office','admin')),   -- PC 열쇠만 채워요
  home_store   TEXT,
  test         INTEGER NOT NULL DEFAULT 0,
  batch_id     TEXT,                      -- scope = 'batch'일 때
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  ended_why    TEXT,                      -- logout·replaced·used·released·shared·gen·roster·epoch·rejected
  chg          INTEGER NOT NULL DEFAULT 0,
  deleted      INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX sessions_token ON sessions(token_hash);
CREATE INDEX sessions_device ON sessions(device_id);
CREATE INDEX sessions_name ON sessions(name);

CREATE TABLE login_failures (
  failure_id INTEGER PRIMARY KEY,
  who        TEXT NOT NULL,               -- 빈칸을 모두 뺀 이름, 또는 '관리자'
  device_key TEXT NOT NULL,               -- 설치 번호·브라우저 번호
  ip         TEXT NOT NULL,
  surface    TEXT NOT NULL CHECK (surface IN ('app','pc')),
  at         INTEGER NOT NULL,
  kst_date   TEXT NOT NULL,
  cleared    INTEGER NOT NULL DEFAULT 0,  -- 그 뒤 로그인이 돼서 (이름, 기기) 잠금 세기에서 뺀 줄
  chg        INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX login_failures_at ON login_failures(at);
CREATE INDEX login_failures_who ON login_failures(who, kst_date);

CREATE TABLE today_seen (                 -- (사람, 한국 날짜)마다 출퇴근의 마지막 답
  name       TEXT NOT NULL,
  kst_date   TEXT NOT NULL,
  found      INTEGER NOT NULL,
  dup        INTEGER NOT NULL DEFAULT 0,
  gen        TEXT,
  home_store TEXT,
  test       INTEGER NOT NULL DEFAULT 0,
  working    INTEGER NOT NULL DEFAULT 0,
  work_store TEXT,
  guess      INTEGER NOT NULL DEFAULT 0,
  work_date  TEXT,
  asked_at   INTEGER NOT NULL,
  chg        INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (name, kst_date)
);

CREATE TABLE batches (
  batch_id            TEXT PRIMARY KEY NOT NULL,        -- UUID v4
  state               TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','rejected')),  -- 안의 폰으로 정해요(arrows가 맞춰요)
  place_id            INTEGER NOT NULL REFERENCES places(place_id),
  supplier_id         INTEGER REFERENCES suppliers(supplier_id),
  supplier_name       TEXT,                             -- [목록에 없어요]로 적은 이름
  receive_method      TEXT NOT NULL CHECK (receive_method IN ('parcel','quick','direct','other')),
  tracking_no         TEXT,
  declared_count      INTEGER NOT NULL,
  unit_count          INTEGER NOT NULL,
  count_reason        TEXT,
  payment             TEXT,                             -- 묶음의 결제
  payment_own         INTEGER NOT NULL DEFAULT 0,       -- 0 = 거래처 기본 결제에서 온 값, 1 = 사람이 넣은 값
  note                TEXT,
  place_reason        TEXT,
  reg_name            TEXT NOT NULL,
  reg_gen             TEXT NOT NULL,
  reg_role            TEXT NOT NULL CHECK (reg_role IN ('staff','office')),
  reg_display         TEXT NOT NULL,                    -- '다산 김시험 · 창동'
  reg_label           TEXT NOT NULL,                    -- '다산 김시험'
  reg_device_id       INTEGER REFERENCES devices(device_id),
  registered_at       INTEGER NOT NULL,                 -- 고친 [등록] 시각 t
  phone_registered_at INTEGER NOT NULL,                 -- 본문의 registered_at 그대로
  clock_offset_ms     INTEGER NOT NULL,
  received_at         INTEGER NOT NULL,
  in_date             TEXT NOT NULL,
  seen_place_id       INTEGER,                          -- 폰이 알던 위치(모르는 값이면 NULL로 넣어요)
  flag_place_guess    INTEGER NOT NULL DEFAULT 0,
  flag_place_changed  INTEGER NOT NULL DEFAULT 0,
  flag_no_attendance  INTEGER NOT NULL DEFAULT 0,
  flag_phone_clock    INTEGER NOT NULL DEFAULT 0,
  test                INTEGER NOT NULL DEFAULT 0,
  app_version         TEXT,
  content_hash        TEXT NOT NULL,
  first_result        TEXT NOT NULL,                    -- 처음 준 200 답(JSON 글, state·missing_photos 빼고)
  confirmed_by        TEXT,
  confirmed_at        INTEGER,
  rejected_by         TEXT,
  rejected_at         INTEGER,
  rejected_reason     TEXT,
  chg                 INTEGER NOT NULL DEFAULT 0,
  deleted             INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX batches_state ON batches(state, registered_at);
CREATE INDEX batches_place ON batches(place_id, registered_at);
CREATE INDEX batches_reg ON batches(reg_name, registered_at);
CREATE INDEX batches_test ON batches(received_at) WHERE test = 1;

CREATE TABLE units (
  unit_id         INTEGER PRIMARY KEY,
  batch_id        TEXT NOT NULL REFERENCES batches(batch_id),
  brand           TEXT NOT NULL CHECK (brand IN ('apple','samsung')),
  number          TEXT NOT NULL,
  state           TEXT NOT NULL CHECK (state IN ('pending','stock','transit','customer_out','out','rejected')),
  place_id        INTEGER NOT NULL REFERENCES places(place_id),
  test            INTEGER NOT NULL DEFAULT 0,           -- 묶음에서 복사(아래 색인에 써요)
  defect          INTEGER NOT NULL DEFAULT 0,
  carrier         TEXT NOT NULL,                        -- 목록의 글 또는 'unknown'
  model_id        INTEGER REFERENCES models(model_id),  -- NULL = 새 모델
  app_model       TEXT,                                 -- 앱 추측 이름 {model, colour, capacity}(JSON 글)
  gtin            TEXT,
  gtin_doubt      INTEGER NOT NULL DEFAULT 0,
  label_key       TEXT,
  code            TEXT,
  code_one_colour INTEGER NOT NULL DEFAULT 0,
  read_how        TEXT NOT NULL CHECK (read_how IN ('auto','photo','manual','corrected')),  -- API의 read
  original_number TEXT,
  raw             TEXT,
  format          TEXT,
  cost            INTEGER CHECK (cost IS NULL OR cost BETWEEN 0 AND 100000000),              -- NULL = 원가 대기
  cost_auto       INTEGER NOT NULL DEFAULT 0 CHECK (cost_auto = 0 OR cost IS NOT NULL),       -- 1 = 출고가에서 저절로 들어간 값
  payment         TEXT,                                 -- 이 폰에만 따로 넣은 결제. NULL = 묶음의 결제를 따라가요
  note            TEXT,
  rejected_via    TEXT CHECK (rejected_via IS NULL OR rejected_via IN ('batch','remove','test')),
  rejected_reason TEXT,
  rejected_at     INTEGER,
  chg             INTEGER NOT NULL DEFAULT 0,
  deleted         INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX units_live ON units(brand, number) WHERE state IN ('pending','stock','transit','customer_out') AND test = 0;
CREATE UNIQUE INDEX units_batch_number ON units(batch_id, brand, number);
CREATE INDEX units_number ON units(number);

CREATE TABLE events (                     -- 기록. 더하기만 돼요
  event_id        INTEGER PRIMARY KEY,
  at              INTEGER NOT NULL,
  kind            TEXT NOT NULL,
  batch_id        TEXT,
  unit_id         INTEGER,
  actor_name      TEXT,
  actor_gen       TEXT,
  actor_role      TEXT NOT NULL CHECK (actor_role IN ('staff','office','admin','system')),
  actor_display   TEXT,
  actor_device_id INTEGER,
  place_id        INTEGER,                -- 그 일이 있은 위치(앱에 가는 place_name용)
  reason          TEXT,
  data            TEXT,                   -- JSON 글
  obs_key         TEXT,                   -- 관찰 기록만: '<batch_id>|<brand>|<number>'
  chg             INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX events_obs ON events(obs_key) WHERE obs_key IS NOT NULL;
CREATE INDEX events_unit ON events(unit_id);
CREATE INDEX events_batch ON events(batch_id);
CREATE TRIGGER events_no_update BEFORE UPDATE ON events WHEN NOT (OLD.chg = 0 AND NEW.chg > 0)
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER events_chg_ai AFTER INSERT ON events WHEN NEW.chg = 0
BEGIN
  UPDATE meta SET chg = chg + 1 WHERE id = 1;
  UPDATE events SET chg = (SELECT chg FROM meta WHERE id = 1) WHERE event_id = NEW.event_id;
END;
CREATE TRIGGER events_chg_keep_ai AFTER INSERT ON events WHEN NEW.chg > 0   -- 되살리기가 넣은 기록(events는 고칠 수 없어 UPDATE 짝은 없어요)
BEGIN UPDATE meta SET chg = NEW.chg WHERE id = 1 AND chg < NEW.chg; END;

CREATE TABLE photos (
  sha256       TEXT PRIMARY KEY NOT NULL,
  size         INTEGER,                   -- NULL = 아직 안 옴
  received_at  INTEGER,                   -- NULL = 기다리는 중
  wanted_since INTEGER NOT NULL,          -- 기다리기 시작한 때(켤 때 파일이 없으면 그때로 다시)
  chg          INTEGER NOT NULL DEFAULT 0,
  deleted      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE unit_photos (
  unit_id INTEGER NOT NULL REFERENCES units(unit_id),
  sha256  TEXT NOT NULL REFERENCES photos(sha256),
  kind    TEXT NOT NULL CHECK (kind IN ('label','marked')),
  chg     INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (unit_id, sha256)
);
CREATE INDEX unit_photos_sha ON unit_photos(sha256);
