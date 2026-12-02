# 이 플러그인을 쓰는 앱에 같이 들어가는 R8 규칙이에요.

# ML Kit은 manifest에 적힌 이름으로 등록기(ComponentRegistrar)를 리플렉션으로 만들어요.
# firebase-components의 규칙은 클래스 이름만 지켜서, R8 full mode(기본값)가 빈 생성자를 지워 버려요.
# 그러면 등록기가 안 만들어지고 BarcodeScanning.getClient()에서 null 오류가 나요(2026-12-02 사장님 폰).
-keep class * implements com.google.firebase.components.ComponentRegistrar { <init>(); }
