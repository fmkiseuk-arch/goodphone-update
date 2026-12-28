# 이 플러그인을 쓰는 앱에 같이 들어가는 R8 규칙이에요.
# 바코드 엔진(zxing-cpp)은 자기 규칙(-keep class zxingcpp.** { *; })을 갖고 와요.
# scripts/check-apk.py가 빌드마다 엔진 라이브러리와 네이티브 함수 이름이 그대로인지 검사해요.
#
# 라벨 글씨 읽기(0.0.14, 구글 ML Kit): ML Kit은 manifest에 적힌 등록기(ComponentRegistrar) 이름으로 빈 생성자를 불러 만들어요.
# 0.0.2 때 R8이 이 빈 생성자를 지워서 폰에서 스캐너가 안 열렸어요. 그래서 지우지 않게 지켜요(check-apk.py가 빌드마다 확인해요).
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }
