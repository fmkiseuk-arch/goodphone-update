-- 판 4(화면 U1 마지막 점검): 기기 목록의 '마지막 앱 판'을 기기 번호로 바로 찾는 찾아보기 둘. 판 3에 더하기만 해요.
-- 표와 줄은 그대로예요([설정]이 10초마다 기기 목록을 불러도 기록이 쌓인 만큼 느려지지 않게).

CREATE INDEX batches_reg_device ON batches(reg_device_id, received_at);
CREATE INDEX actions_actor_device ON actions(actor_device_id, received_at);

-- 화면 U3: 개통실이 확인한 묶음을 폰클에 넣었다는 표시(누가·언제), 같은 거래처의 지난 입고가를 찾는 찾아보기.
ALTER TABLE batches ADD COLUMN pk_done_at INTEGER;
ALTER TABLE batches ADD COLUMN pk_done_by TEXT;
CREATE INDEX batches_supplier ON batches(supplier_id, confirmed_at);
