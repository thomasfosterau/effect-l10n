plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.compose.compiler)
}

android {
    namespace = "com.example.basket"
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "com.example.basket"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "1.0"
    }

    buildFeatures {
        compose = true
    }

    // What effect-l10n generates: an app compiles its messages to a folder like this.
    sourceSets["main"].res.directories.add("src/main/l10n/res")
    sourceSets["main"].kotlin.directories.add("src/main/l10n/kotlin")

    // More of its output, only for the tests: each way of formatting a value, and text to escape.
    for (checks in listOf("checks", "escapes")) {
        sourceSets["debug"].res.directories.add("src/debug/$checks/res")
        sourceSets["debug"].kotlin.directories.add("src/debug/$checks/kotlin")
    }
    sourceSets["test"].kotlin.directories.add("src/test/generated")

    testOptions {
        unitTests.isIncludeAndroidResources = true
    }
}

kotlin {
    explicitApi()
    compilerOptions {
        allWarningsAsErrors = true
    }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)

    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    debugImplementation(libs.compose.ui.test.manifest)
}
