// One module: the assistant (VoiceInteractionService, its session, a stub recognizer) and its launcher activity.
// Android Gradle Plugin 9 compiles Kotlin itself; the Compose compiler plugin matches the Kotlin it brings in.
plugins {
    id("com.android.application") version "9.5.0"
    id("org.jetbrains.kotlin.plugin.compose") version "2.4.21"
}

android {
    namespace = "net.suderman.june"
    // No lint in the release build: it downloads the Play SDK Index snapshot and Google Maven's indexes whatever checks
    // are enabled, and Google rewrites them in place, while the Nix build pins every fetch by hash (deps.json), so each
    // rewrite broke the build on any host without the old copy.
    lint {
        checkReleaseBuilds = false
    }
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "net.suderman.june"
        minSdk = 33
        targetSdk = 36
        versionCode = 1
        versionName = "0.1"
        // QuickJS is native: only the phone's own architecture, not a copy for every Android CPU.
        ndk {
            abiFilters += "arm64-v8a"
        }
    }

    buildFeatures {
        compose = true
    }

    // AGP 9 gives JVM tests only to the tested build type: release, the one Nix builds, so the tests reuse its classes.
    testBuildType = "release"

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Release builds come out unsigned; the install app signs them with the host's debug key. R8 shrinks Compose and
    // OkHttp to what June uses; the manifest's components and the libraries' own rules keep what reflection needs.
    buildTypes {
        release {
            isMinifyEnabled = true
            // ONNX Runtime's native half finds its Java classes by name.
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "onnxruntime.pro")
        }
    }
}

dependencies {
    val compose = platform("androidx.compose:compose-bom:2026.09.00")
    implementation(compose)
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui")
    // The WebSocket to June's listener.
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    // QuickJS, to run the decisions the phone shares with the desktop client (assets/june.js, built by Nix).
    implementation("io.github.dokar3:quickjs-kt:1.0.15")
    // The phone's own voice (Pocket.kt), on the processor. The release nearest the desktop worker's 1.27.1.
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.27.0")
    // JVM tests of the plain classes (SendQueue.kt against the outbox contract shared with June's Node tests); the real
    // org.json, since the one in android.jar is only stubs off the phone.
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
