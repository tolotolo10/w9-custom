plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The signing key comes from GitHub secrets (or a local keystore.properties); every build signed with the same key
// installs over the previous one and keeps your data.
val ks = System.getenv("W9_KEYSTORE")
android {
    namespace = "io.github.tolotolo10.w9custom"
    compileSdk = 34
    defaultConfig {
        applicationId = "io.github.tolotolo10.w9custom"
        minSdk = 26
        targetSdk = 34
        versionCode = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()
        versionName = "1.0." + (System.getenv("GITHUB_RUN_NUMBER") ?: "0")
    }
    signingConfigs {
        if (ks != null) create("release") {
            storeFile = file(ks)
            storePassword = System.getenv("W9_KEYSTORE_PASS")
            keyAlias = System.getenv("W9_KEY_ALIAS") ?: "w9"
            keyPassword = System.getenv("W9_KEYSTORE_PASS")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            // Without the GitHub secret: signed with the build machine's temporary key (installs, but updates need a reinstall).
            signingConfig = signingConfigs.getByName(if (ks != null) "release" else "debug")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    lint { abortOnError = false; checkReleaseBuilds = false }
}
