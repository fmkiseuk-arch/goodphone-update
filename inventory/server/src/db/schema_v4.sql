-- 판 4(화면 U1 마지막 점검): 기기 목록의 '마지막 앱 판'을 기기 번호로 바로 찾는 찾아보기 둘. 판 3에 더하기만 해요.
-- 표와 줄은 그대로예요([설정]이 10초마다 기기 목록을 불러도 기록이 쌓인 만큼 느려지지 않게).

CREATE INDEX batches_reg_device ON batches(reg_device_id, received_at);
CREATE INDEX actions_actor_device ON actions(actor_device_id, received_at);
