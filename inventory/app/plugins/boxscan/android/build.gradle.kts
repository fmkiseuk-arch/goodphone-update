import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "kr.goodphone.boxscan"
    compileSdk = 37

    defaultConfig {
        minSdk = 24

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        consumerProguardFiles("consumer-rules.pro")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

dependencies {

    implementation("androidx.core:core-ktx:1.9.0")
    // CameraX는 zxing-cpp 3.1.1이 쓰는 camera-core 1.5.2에 맞춰요(버전이 섞이면 폰에서 오류가 나요).
    implementation("androidx.camera:camera-camera2:1.5.2")
    implementation("androidx.camera:camera-lifecycle:1.5.2")
    implementation("androidx.camera:camera-view:1.5.2")
    // 바코드 엔진: zxing-cpp. 돌아간 라벨·검은 바탕 흰 바코드(갤럭시 S947N)도 읽어요.
    // 같은 버전의 파이썬 패키지(zxing-cpp==3.1.1)로 실제 라벨 사진을 미리 확인할 수 있어요(README).
    implementation("io.github.zxing-cpp:android:3.1.1")
    implementation("androidx.exifinterface:exifinterface:1.3.7")
    implementation("androidx.appcompat:appcompat:1.6.0")
    implementation("com.google.android.material:material:1.7.0")
    testImplementation("junit:junit:4.13.2")
    implementation(project(":tauri-android"))
}
