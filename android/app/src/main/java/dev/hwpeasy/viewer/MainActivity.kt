package dev.hwpeasy.viewer

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.view.ViewGroup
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
