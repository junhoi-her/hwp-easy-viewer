import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Properties

// 릴리스 서명 정보는 저장소 밖(D:/app/keys)에 둔다. 파일이 없으면 릴리스는 서명 없이 만들어진다.
val keystoreProps = Properties().apply {
    val f = rootProject.file("../../keys/easyhwpviewer-keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.easyhwp.viewer"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.easyhwp.viewer"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
        // 앱 정보 창에 표시할 빌드 날짜(예: 2026. 12. 1.)
        buildConfigField(
            "String", "BUILD_DATE",
            "\"" + LocalDate.now().format(DateTimeFormatter.ofPattern("yyyy. M. d.")) + "\"",
        )
    }

    buildFeatures {
        buildConfig = true
    }

    // 화면·엔진은 공통 웹 모듈(../../web)을 그대로 assets 로 넣는다 — 복사본을 두지 않는다.
    // src/main/webfonts 는 Android 에만 필요한 글꼴(/fonts/…)이다 — Windows 설치본에는 넣지 않는다.
    sourceSets["main"].assets.srcDirs("../../web", "src/main/webfonts")

    signingConfigs {
        if (keystoreProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
}
