package dev.easyhwp.viewer

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream

/**
 * 화면은 공통 웹 모듈(assets)이 전부 그린다. 여기서는
 * ① 앱 내부 자산만 WebView 에 내주고 그 밖의 요청은 모두 막고
 * ② 파일 선택(SAF)·다른 앱에서 넘어온 문서·인쇄만 이어 준다.
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var root: FrameLayout
    private lateinit var assetLoader: WebViewAssetLoader
    private val incoming = IncomingDocument()

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pageReady = false
    // 화면 엔진이 꺼져 화면을 다시 띄웠을 때, 다 뜬 뒤 보여 줄 안내의 종류
    private var pendingNotice: String? = null

    // 파일 열기 — SAF. 사용자가 고른 파일 한 개에만 일시 접근권이 생긴다.
    // HWP 를 MIME 으로 등록하지 않은 저장소가 많아 */* 로 열고, 형식 판정은 엔진에 맡긴다.
    private val openDocument = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        fileCallback?.onReceiveValue(uri?.let { arrayOf(it) })
        fileCallback = null
    }

    // 내보낸 파일 저장(MD 내보내기) — SAF 「다른 이름으로 저장」. 사용자가 고른 파일 하나에만 쓴다(저장소 권한 없음).
    // 웹이 base64 조각으로 넘긴 내용을 앱 캐시의 임시 파일(export/)에 모았다가, 고른 곳에 복사하고 지운다.
    private class PendingSave(val id: String, val file: java.io.File, val mime: String)
    @Volatile private var pendingSave: PendingSave? = null
    private val createMd = registerForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { finishSave(it) }
    private val createZip = registerForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { finishSave(it) }

    private fun exportDir() = java.io.File(cacheDir, "export")

    private fun finishSave(uri: Uri?) {
        val save = pendingSave ?: return
        pendingSave = null
        // 큰 파일 복사로 화면이 멈추지 않게 따로 돌린다
        Thread {
            val result = if (uri == null) {
                "cancel"
            } else {
                runCatching {
                    contentResolver.openOutputStream(uri, "wt")?.use { out ->
                        save.file.inputStream().use { it.copyTo(out) }
                    } ?: error("출력 스트림 없음")
                    "saved"
                }.getOrElse { "error" }
            }
            save.file.delete()
            runOnUiThread {
                if (pageReady) {
                    webView.evaluateJavascript("window.hwpViewer && hwpViewer.saveResult(${JSONObject.quote(save.id)}, '$result')", null)
                }
            }
        }.start()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/doc/", incoming.pathHandler(contentResolver))
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this)
        configure(webView)

        // Android 15(targetSdk 35)는 화면을 시스템 표시줄 밑까지 그린다 — 바깥 틀에 여백을 준다.
        root = FrameLayout(this)
        root.addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)

        // 지난 실행에서 저장하다 남은 임시 파일 정리
        exportDir().listFiles()?.forEach { it.delete() }

        handleIntent(intent)
        if (!WebViewRequirement.check(this)) {
            return
        }
        if (savedInstanceState == null) {
            webView.loadUrl(START_URL)
        } else {
            webView.restoreState(savedInstanceState)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configure(view: WebView) {
        with(view.settings) {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            setGeolocationEnabled(false)
            setSupportZoom(false)            // 확대·축소는 뷰어가 직접 한다(가상화·검색 좌표 일관성)
            builtInZoomControls = false
            displayZoomControls = false
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
            textZoom = 100
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SAFE_BROWSING_ENABLE)) {
            WebSettingsCompat.setSafeBrowsingEnabled(view.settings, false)
        }
        WebView.setWebContentsDebuggingEnabled(applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0)

        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (isAppUrl(request.url)) {
                    return assetLoader.shouldInterceptRequest(request.url) ?: emptyResponse(404, "Not Found")
                }
                // 앱 밖으로 나가는 요청은 전부 여기서 끊는다(권한이 없어도 2중으로 막는다).
                return emptyResponse(403, "Forbidden")
            }

            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean =
                !isAppUrl(request.url)

            override fun onPageFinished(v: WebView, url: String) {
                pageReady = true
                pendingNotice?.let { kind ->
                    pendingNotice = null
                    v.evaluateJavascript("window.hwpViewer && hwpViewer.notice('$kind')", null)
                }
                deliverIncoming()
            }

            // 문서가 너무 커서 메모리가 모자라면 Android 가 화면 엔진(렌더러)을 끈다.
            // 여기서 true 를 돌려주지 않으면 앱이 통째로 종료된다 — 화면을 새로 띄우고 까닭을 알린다.
            override fun onRenderProcessGone(v: WebView, detail: RenderProcessGoneDetail): Boolean {
                if (v === webView) {
                    restartWebView()
                }
                return true
            }
        }

        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                v: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                fileCallback?.onReceiveValue(null)
                fileCallback = callback
                openDocument.launch(arrayOf("*/*"))
                return true
            }
        }

        view.addJavascriptInterface(PrintBridge(this, view), "HwpAndroid")
        view.addJavascriptInterface(ShellBridge(), "HwpShell")
    }

    /**
     * JS ↔ 셸 : 화면 테마. WebView 저장소를 꺼 두었으므로 고른 테마는 앱 설정에 기억한다(문서 정보는 저장하지 않는다).
     * 시스템 표시줄 자리의 바탕색·아이콘 밝기도 화면에 맞춘다.
     */
    private inner class ShellBridge {
        private val prefs get() = getSharedPreferences("settings", MODE_PRIVATE)

        @JavascriptInterface
        fun theme(): String = prefs.getString("theme", "system") ?: "system"

        @JavascriptInterface
        fun setTheme(name: String) {
            if (name in setOf("system", "light", "sepia", "dark", "dark-invert")) {
                prefs.edit().putString("theme", name).apply()
            }
        }

        @JavascriptInterface
        fun systemDark(): Boolean = isSystemDark(resources.configuration)

        // ----- 내보낸 파일 저장 : saveBegin → saveChunk(여러 번) → saveEnd → hwpViewer.saveResult -----
        // 한 번에 하나만 받는다. 새로 시작하면 이전 임시 파일은 지운다.
        private var writing: PendingSave? = null

        @JavascriptInterface
        fun saveBegin(name: String, mime: String): String {
            if (mime != "text/markdown" && mime != "application/zip") {
                return ""
            }
            val dir = exportDir()
            dir.mkdirs()
            dir.listFiles()?.forEach { it.delete() }
            val id = java.util.UUID.randomUUID().toString()
            val file = java.io.File(dir, id)
            file.createNewFile()
            writing = PendingSave(id, file, mime)
            return id
        }

        @JavascriptInterface
        fun saveChunk(id: String, base64: String): Boolean {
            val save = writing?.takeIf { it.id == id } ?: return false
            return runCatching {
                java.io.FileOutputStream(save.file, true).use { it.write(android.util.Base64.decode(base64, android.util.Base64.NO_WRAP)) }
            }.isSuccess
        }

        @JavascriptInterface
        fun saveEnd(id: String, name: String) {
            val save = writing?.takeIf { it.id == id } ?: return
            writing = null
            val fileName = name.replace(Regex("[\\\\/:*?\"<>|\\x00-\\x1f]"), "_").ifBlank { "문서" }
            runOnUiThread {
                pendingSave = save
                runCatching {
                    if (save.mime == "application/zip") createZip.launch(fileName) else createMd.launch(fileName)
                }.onFailure {
                    // 「다른 이름으로 저장」 화면을 띄울 수 없는 기기
                    finishSave(null)
                }
            }
        }

        @JavascriptInterface
        fun applyBars(dark: Boolean, color: String) {
            if (!color.matches(Regex("#[0-9a-fA-F]{6}"))) {
                return
            }
            val argb = Color.parseColor(color)
            runOnUiThread {
                root.setBackgroundColor(argb)
                @Suppress("DEPRECATION")
                run {
                    window.statusBarColor = argb
                    window.navigationBarColor = argb
                }
                WindowCompat.getInsetsController(window, root).apply {
                    isAppearanceLightStatusBars = !dark
                    isAppearanceLightNavigationBars = !dark
                }
            }
        }
    }

    private fun isSystemDark(config: Configuration) =
        config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    /** 시스템의 밝게·어둡게가 바뀌면(화면을 다시 만들지 않으므로) 웹 화면에 알린다. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        if (pageReady) {
            webView.evaluateJavascript("window.hwpViewer && hwpViewer.systemThemeChanged()", null)
        }
    }

    /** 꺼진 WebView 는 다시 쓸 수 없다 — 버리고 새로 만든다. 열려 있던 문서는 닫힌다. */
    private fun restartWebView() {
        fileCallback?.onReceiveValue(null)
        fileCallback = null
        pageReady = false
        pendingNotice = "memory"
        val dead = webView
        root.removeView(dead)
        dead.destroy()
        webView = WebView(this)
        configure(webView)
        root.addView(webView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        webView.loadUrl(START_URL)
    }

    private fun isAppUrl(uri: Uri) = uri.scheme == "https" && uri.host == WebViewAssetLoader.DEFAULT_DOMAIN

    private fun emptyResponse(code: Int, reason: String) =
        WebResourceResponse("text/plain", "utf-8", code, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)))

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
        deliverIncoming()
    }

    /** 다른 앱에서 "열기"·"공유"로 넘어온 문서를 받아 둔다. */
    private fun handleIntent(intent: Intent?) {
        val uri = when (intent?.action) {
            Intent.ACTION_VIEW -> intent.data
            Intent.ACTION_SEND -> IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            else -> null
        } ?: return

        val name = displayName(uri)
        if (intent?.type == "application/octet-stream" && name != null && !name.matches(Regex(".*\\.hwpx?$", RegexOption.IGNORE_CASE))) {
            Toast.makeText(this, R.string.not_hwp, Toast.LENGTH_LONG).show()
            return
        }
        incoming.set(uri, name ?: "문서")
    }

    private fun displayName(uri: Uri): String? = runCatching {
        contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }
    }.getOrNull()

    private fun deliverIncoming() {
        if (!pageReady) {
            return
        }
        val (token, name) = incoming.takePending() ?: return
        val js = "window.hwpViewer && hwpViewer.openUrl('/doc/current?t=$token', ${JSONObject.quote(name)})"
        webView.evaluateJavascript(js, null)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        fileCallback?.onReceiveValue(null)
        webView.destroy()
        super.onDestroy()
    }

    private companion object {
        const val START_URL = "https://${WebViewAssetLoader.DEFAULT_DOMAIN}/index.html"
    }
}
