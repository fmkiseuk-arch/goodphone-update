# 이 플러그인을 쓰는 앱에 같이 들어가는 R8 규칙이에요.
# 바코드 엔진(zxing-cpp)은 자기 규칙(-keep class zxingcpp.** { *; })을 갖고 와요.
# scripts/check-apk.py가 빌드마다 엔진 라이브러리와 네이티브 함수 이름이 그대로인지 검사해요.
