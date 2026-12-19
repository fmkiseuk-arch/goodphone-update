-- 판 2(2단계 설계 11-1, 약속 1장): 판매·이동·나감·확인할 것·재고조사. 판 1에 더하기만 해요.

-- 폰: 나감 종류·때, 이동(받을 곳·이동 번호), 지금 상태가 된 때, 나감 취소용 앞 상태·위치, 확인 표시, 마지막 일.
ALTER TABLE units ADD COLUMN out_kind TEXT CHECK (out_kind IS NULL OR out_kind IN ('sale','return','lost'));
ALTER TABLE units ADD COLUMN out_at INTEGER;
ALTER TABLE units ADD COLUMN to_place_id INTEGER REFERENCES places(place_id);   -- 이동중일 때 받을 곳(place_id는 보낸 곳 그대로)
ALTER TABLE units ADD COLUMN move_id TEXT;
ALTER TABLE units ADD COLUMN state_at INTEGER;                                  -- 상태나 위치가 마지막으로 바뀐 때
ALTER TABLE units ADD COLUMN prev_state TEXT;
ALTER TABLE units ADD COLUMN prev_place_id INTEGER REFERENCES places(place_id);
ALTER TABLE units ADD COLUMN confirmed_at INTEGER;                              -- NULL = 개통실이 아직 확인 안 함
ALTER TABLE units ADD COLUMN last_action_id TEXT;                               -- 이 폰을 마지막으로 바꾼 일
CREATE INDEX units_state_place ON units(state, place_id);
CREATE INDEX units_to_place ON units(to_place_id) WHERE state = 'transit';

-- 기록: 그 기록을 만든 일.
ALTER TABLE events ADD COLUMN action_id TEXT;
CREATE INDEX events_action ON events(action_id) WHERE action_id IS NOT NULL;

CREATE TABLE actions (                    -- 일 하나(앱·PC). 같은 일 번호가 다시 오면 이 줄로 답해요
  action_id          TEXT PRIMARY KEY NOT NULL,          -- UUID v4
  kind               TEXT NOT NULL CHECK (kind IN ('sell','customer_out','customer_back','send','receive','receive_other',
                       'take_over','revive','defect_on','defect_off','cancel_send','return','lost','cancel_out','fix_place')),
  source             TEXT NOT NULL CHECK (source IN ('app','pc')),
  actor_name         TEXT,
  actor_gen          TEXT,
  actor_role         TEXT NOT NULL CHECK (actor_role IN ('staff','office','admin')),
  actor_display      TEXT,
  actor_device_id    INTEGER,
  done_at            INTEGER NOT NULL,                   -- 고친 [처리] 시각
  phone_done_at      INTEGER,                            -- 본문의 done_at 그대로(앱만)
  clock_offset_ms    INTEGER,
  received_at        INTEGER NOT NULL,
  place_id           INTEGER,
  to_place_id        INTEGER,
  reason             TEXT,
  note               TEXT,
  place_reason       TEXT,
  unit_count         INTEGER NOT NULL,
  flag_place_guess   INTEGER NOT NULL DEFAULT 0,
  flag_place_changed INTEGER NOT NULL DEFAULT 0,
  flag_no_attendance INTEGER NOT NULL DEFAULT 0,
  flag_phone_clock   INTEGER NOT NULL DEFAULT 0,
  flag_late          INTEGER NOT NULL DEFAULT 0,
  flag_replayed      INTEGER NOT NULL DEFAULT 0,
  test               INTEGER NOT NULL DEFAULT 0,
  app_version        TEXT,
  content_hash       TEXT,                               -- PC 일은 NULL(영수증 없음)
  first_result       TEXT NOT NULL,                      -- 처음 준 200 답(JSON 글)
  chg                INTEGER NOT NULL DEFAULT 0,
  deleted            INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX actions_done ON actions(done_at);

CREATE TABLE moves (                      -- 이동 하나(이동 번호 = 보내기 일 번호). 상태는 move_units로 계산해요
  move_id       TEXT PRIMARY KEY NOT NULL,
  from_place_id INTEGER NOT NULL REFERENCES places(place_id),
  to_place_id   INTEGER NOT NULL REFERENCES places(place_id),
  unit_count    INTEGER NOT NULL,
  sent_at       INTEGER NOT NULL,
  sent_by       TEXT NOT NULL,                           -- 보낸 사람 표시
  note          TEXT,
  test          INTEGER NOT NULL DEFAULT 0,
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE move_units (                 -- 이동에 든 폰과 그 결과(NULL = 아직 오는 중)
  move_id          TEXT NOT NULL REFERENCES moves(move_id),
  unit_id          INTEGER NOT NULL REFERENCES units(unit_id),
  result           TEXT CHECK (result IS NULL OR result IN ('received','received_other','sold','cancelled','returned','lost')),
  result_at        INTEGER,
  result_action_id TEXT,
  chg              INTEGER NOT NULL DEFAULT 0,
  deleted          INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (move_id, unit_id)
);
CREATE INDEX move_units_open ON move_units(unit_id) WHERE result IS NULL;

CREATE TABLE checks (                     -- 확인할 것(저장하는 줄만. 폰 목록은 events.action_id로 찾아요)
  check_id      INTEGER PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('take_over','receive_other','revive','late_conflict','replay_failed')),
  action_id     TEXT NOT NULL,
  place_id      INTEGER,
  actor_display TEXT,
  reason        TEXT,
  body          TEXT,                                    -- 늦게 온 일·되살린 일의 몸(JSON 글)
  test          INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  done_at       INTEGER,
  done_by       TEXT,
  done_note     TEXT,
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX checks_once ON checks(kind, action_id);

CREATE TABLE stocktakes (                 -- 재고조사 하나. 번호마다의 결과는 result(JSON 글) 한 칸에 둬요
  stocktake_id  TEXT PRIMARY KEY NOT NULL,               -- UUID v4(앱이 정해요)
  place_id      INTEGER NOT NULL REFERENCES places(place_id),
  supplier_id   INTEGER,
  actor_name    TEXT,
  actor_display TEXT,
  actor_role    TEXT NOT NULL CHECK (actor_role IN ('staff','office','admin')),
  started_at    INTEGER NOT NULL,
  done_at       INTEGER NOT NULL,
  expected      INTEGER NOT NULL,
  seen          INTEGER NOT NULL,
  missing       INTEGER NOT NULL,
  extra         INTEGER NOT NULL,
  test          INTEGER NOT NULL DEFAULT 0,
  result        TEXT NOT NULL,
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);

-- 채우기: 이미 확인된 폰의 확인 표시와, 모든 폰의 '지금 상태가 된 때'.
UPDATE units SET confirmed_at = (SELECT COALESCE(b.confirmed_at, b.registered_at) FROM batches b WHERE b.batch_id = units.batch_id)
  WHERE state NOT IN ('pending','rejected');
UPDATE units SET state_at = COALESCE(confirmed_at, rejected_at, (SELECT b.registered_at FROM batches b WHERE b.batch_id = units.batch_id));
