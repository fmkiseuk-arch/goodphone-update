# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# 앱이 켜질 때 러스트(타우리)가 이름으로 불러요. 지워지면 켜자마자 꺼져요(앱 0.7.5, 2026-12-28).
# 타우리가 만들어 주는 proguard-tauri.pro에도 같은 규칙이 있지만, 다른 나무에서 만든 target을 같이 쓰면 그 파일이 안 생겨요.
-keep class kr.goodphone.inventory.TauriActivity {
  public app.tauri.plugin.PluginManager getPluginManager();
}
