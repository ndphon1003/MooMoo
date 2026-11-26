// The app: Compose Multiplatform screens shared by Android and iOS, plus the Android entry point.
import org.jetbrains.kotlin.gradle.plugin.mpp.apple.XCFramework
import java.util.Properties

plugins {
    alias(libs.plugins.kotlin.multiplatform)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.compose.compiler)
    alias(libs.plugins.compose.multiplatform)
    alias(libs.plugins.android.application)
}

kotlin {
    androidTarget()

    val xcf = XCFramework("ComposeApp")
    listOf(iosArm64(), iosSimulatorArm64()).forEach {
        it.binaries.framework {
            baseName = "ComposeApp"
            isStatic = true
            xcf.add(this)
        }
    }

    jvmToolchain(17)

    sourceSets {
        commonMain.dependencies {
            implementation(projects.shared)
            implementation(compose.runtime)
            implementation(compose.foundation)
            implementation(compose.material3)
            implementation(compose.ui)
            implementation(libs.androidx.lifecycle.viewmodel.compose)
            implementation(libs.androidx.lifecycle.runtime.compose)
            implementation(libs.androidx.navigation.compose)
            implementation(libs.kotlinx.serialization.json)
        }
        androidMain.dependencies {
            implementation(libs.androidx.activity.compose)
        }
    }
}

// Where the app finds the API. Release builds take MOOMOO_API_URL (set by the release workflow);
// debug builds default to the API running on your computer, as seen from the Android emulator.
val apiUrl: String = System.getenv("MOOMOO_API_URL")?.takeIf { it.isNotBlank() } ?: "http://10.0.2.2:3000"

// Password of the seeded demo accounts (DEMO_PASSWORD in apps/api/.env.local), so judges sign in with one tap.
// Taken from MOOMOO_DEMO_PASSWORD or `moomoo.demoPassword` in mobile/local.properties (never committed).
// Left blank, the login screen asks for it. It only opens the synthetic demo accounts; never put
// JWT_SECRET or DEMO_RESET_TOKEN here.
val demoPassword: String =
    System.getenv("MOOMOO_DEMO_PASSWORD")?.takeIf { it.isNotBlank() }
        ?: rootProject.file("local.properties").takeIf { it.exists() }?.let { file ->
            Properties().apply { file.inputStream().use { load(it) } }.getProperty("moomoo.demoPassword")
        }.orEmpty()

android {
    namespace = "app.moomoo.app"
    compileSdk = libs.versions.android.compileSdk.get().toInt()

    defaultConfig {
        applicationId = "app.moomoo"
        minSdk = libs.versions.android.minSdk.get().toInt()
        targetSdk = libs.versions.android.targetSdk.get().toInt()
        versionCode = (System.getenv("MOOMOO_VERSION_CODE") ?: "1").toInt()
        versionName = System.getenv("MOOMOO_VERSION_NAME") ?: "0.1.0-dev"
        buildConfigField("String", "API_BASE_URL", "\"$apiUrl\"")
        buildConfigField("String", "DEMO_PASSWORD", "\"${demoPassword.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
    }
    buildFeatures {
        buildConfig = true
    }
    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            // Demo builds for the judges are signed with the debug key so they install without
            // a Play Store account. Swap in a real keystore before publishing anywhere.
            signingConfig = signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
