package dev.easyhwp.viewer

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.webkit.WebViewCompat

/**
 * 시스템 WebView 최소 버전 검사.
 * 문서 엔진(WASM)을 CSP 'wasm-unsafe-eval' 로 실행하려면 Chromium 97 이상이 필요하다.
 * Android 8 기기라도 Play 스토어로 WebView 가 갱신되므로 대부분 통과하고,
 * 갱신되지 않은 기기에서만 안내를 띄운다(조용히 빈 화면이 되는 것을 막는다).
 */
object WebViewRequirement {

    const val MIN_MAJOR = 97

    /** 통과하면 true. 미달이면 안내 창을 띄우고 false. */
    fun check(activity: Activity): Boolean {
        val pkg = WebViewCompat.getCurrentWebViewPackage(activity)
        val major = pkg?.versionName?.substringBefore('.')?.toIntOrNull()
        if (major != null && major >= MIN_MAJOR) {
            return true
        }

        val current = pkg?.versionName ?: "확인 불가"
        AlertDialog.Builder(activity)
            .setTitle("Android 시스템 WebView 업데이트 필요")
            .setMessage(
                "문서를 표시하는 데 쓰는 Android 시스템 WebView 가 오래되었습니다.\n\n" +
                    "현재 버전 : $current\n필요 버전 : $MIN_MAJOR 이상\n\n" +
                    "Play 스토어에서 'Android System WebView' 를 업데이트한 뒤 다시 실행해 주세요.",
            )
            .setCancelable(false)
            .setPositiveButton("업데이트하러 가기") { _, _ ->
                openStore(activity, pkg?.packageName ?: "com.google.android.webview")
                activity.finish()
            }
            .setNegativeButton("닫기") { _, _ -> activity.finish() }
            .show()
        return false
    }

    // 스토어 앱으로 넘길 뿐 이 앱이 통신하지는 않는다.
    private fun openStore(activity: Activity, packageName: String) {
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageName")))
        } catch (_: ActivityNotFoundException) {
            // 스토어가 없는 기기 — 안내문만으로 끝낸다.
        }
    }
}
