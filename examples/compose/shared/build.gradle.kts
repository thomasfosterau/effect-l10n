plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.compose.compiler)
}

kotlin {
    explicitApi()
    jvmToolchain(21)

    android {
        namespace = "com.example.basket"
        compileSdk {
            version = release(37) { minorApiLevel = 1 }
        }
        minSdk = 26
        // Compose's resources are in the library's assets.
        androidResources { enable = true }
    }
    jvm()
    listOf(iosArm64(), iosSimulatorArm64()).forEach {
        it.binaries.framework {
            baseName = "Shared"
            isStatic = true
        }
    }

    compilerOptions { allWarningsAsErrors = true }

    sourceSets {
        commonMain {
            kotlin.srcDir("src/commonMain/l10n/kotlin")
            dependencies {
                implementation(libs.compose.runtime)
                implementation(libs.compose.foundation)
                implementation(libs.compose.resources)
                implementation(libs.kotlinx.datetime)
            }
        }
        commonTest {
            kotlin.srcDirs("src/commonTest/l10n/kotlin", "src/commonTest/generated")
            dependencies {
                implementation(kotlin("test"))
                implementation(libs.compose.ui.test)
                implementation(libs.kotlinx.coroutines.test)
            }
        }
    }
}

// The generated resources, in place of each source set's `composeResources`.
compose.resources {
    packageOfResClass = "com.example.basket.resources"
    listOf("commonMain", "commonTest").forEach {
        customDirectory(it, provider { layout.projectDirectory.dir("src/$it/l10n/composeResources") })
    }
}
