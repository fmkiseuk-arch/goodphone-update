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

    testOptions {
        unitTests {
            // 그림을 그리는 코드(라벨 사진 저장)를 폰 없이 실제 안드로이드 그래픽 엔진으로 시험해요(Robolectric).
            isIncludeAndroidResources = true
            all {
                // PC와 같이 읽는 표라, 표만 바뀌어도 이 시험을 다시 돌려요(ModelLinkCasesTest)
                it.inputs.file("../../../../core/tests/data/same_label_cases.txt")
                // Robolectric은 안드로이드 런타임을 Maven Central에서 받아요. 막힌 환경에서는 ROBOLECTRIC_REPO로 다른 저장소를 알려 줘요.
                System.getenv("ROBOLECTRIC_REPO")?.let { repo -> it.systemProperty("robolectric.dependency.repo.url", repo) }
                // 시험 도구: 만든 라벨 사진을 눈으로 보려고 내보낼 폴더(없으면 내보내지 않아요)
                System.getenv("EVIDENCE_OUT")?.let { dir -> it.environment("EVIDENCE_OUT", dir) }
                System.getenv("EVIDENCE_IN")?.let { dir -> it.environment("EVIDENCE_IN", dir) }
            }
        }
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
    // 바코드 엔진: zxing-cpp. 돌아간 라벨과 검은 바탕의 네모 코드(갤럭시 S947N)도 읽어요. 흰 막대는 앱이 뒤집은 그림을 넘겨서 읽어요.
    // 같은 버전의 파이썬 패키지(zxing-cpp==3.1.1)로 실제 라벨 사진을 미리 확인할 수 있어요(README).
    implementation("io.github.zxing-cpp:android:3.1.1")
    // 라벨 글씨 읽기(0.0.14): 구글 ML Kit 한국어(영어·숫자도). 읽기 부품은 구글 플레이 서비스가 처음 한 번 내려받아요(앱에 넣으면 10MB를 넘어요).
    implementation("com.google.android.gms:play-services-mlkit-text-recognition-korean:16.0.2")
    implementation("androidx.exifinterface:exifinterface:1.3.7")
    implementation("androidx.appcompat:appcompat:1.6.0")
    implementation("com.google.android.material:material:1.7.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.18.1")
    // 플러그인 명령 시험에서 타우리와 같은 방식으로 인자를 읽으려고(타우리가 쓰는 버전과 같게)
    testImplementation("com.fasterxml.jackson.core:jackson-databind:2.15.3")
    implementation(project(":tauri-android"))
}
