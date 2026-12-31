plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

fun envOr(name: String, fallback: String): String {
    return System.getenv(name)?.takeIf { it.isNotBlank() } ?: fallback
}

val personalStore = file(envOr("FINEDESK_STORE_FILE", "../personal.keystore"))

android {
    namespace = "app.finedesk.client"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.finedesk.client"
        minSdk = 29
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
        ndk {
            abiFilters += listOf("arm64-v8a", "x86_64")
        }
    }

    signingConfigs {
        create("personal") {
            if (personalStore.exists()) {
                storeFile = personalStore
                storePassword = envOr("FINEDESK_STORE_PASSWORD", "finedesk-personal")
                keyAlias = envOr("FINEDESK_KEY_ALIAS", "finedesk")
                keyPassword = envOr("FINEDESK_KEY_PASSWORD", envOr("FINEDESK_STORE_PASSWORD", "finedesk-personal"))
            }
        }
    }

    buildTypes {
        debug {
            if (personalStore.exists()) {
                signingConfig = signingConfigs.getByName("personal")
            }
        }
        release {
            isMinifyEnabled = false
            signingConfig = if (personalStore.exists()) {
                signingConfigs.getByName("personal")
            } else {
                signingConfigs.getByName("debug")
            }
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
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.documentfile:documentfile:1.0.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.bouncycastle:bcprov-jdk18on:1.79")
    implementation("io.github.webrtc-sdk:android:150.7871.10")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}
