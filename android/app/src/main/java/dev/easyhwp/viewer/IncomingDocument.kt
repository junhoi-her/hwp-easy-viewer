package dev.easyhwp.viewer

import android.content.ContentResolver
import android.net.Uri
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader

/**
 * 다른 앱에서 넘어온 문서 하나를 보관하고, WebView 에 앱 내부 주소(/doc/current)로 내준다.
 * 바이트를 JS 문자열로 옮기지 않고 스트림으로 바로 넘겨 큰 문서도 메모리를 두 번 쓰지 않는다.
 */
class IncomingDocument {

    @Volatile private var uri: Uri? = null
    @Volatile private var name: String = ""
    @Volatile private var token = 0
    @Volatile private var delivered = 0

    fun set(uri: Uri, name: String) {
        this.uri = uri
        this.name = name
        token++
    }

    /** 아직 화면에 넘기지 않은 문서가 있으면 (토큰, 이름)을 돌려준다. */
    fun takePending(): Pair<Int, String>? {
        if (uri == null || delivered == token) {
            return null
        }
        delivered = token
        return token to name
    }

    fun pathHandler(resolver: ContentResolver) = WebViewAssetLoader.PathHandler { path ->
        val current = uri
        if (path != "current" || current == null) {
            null
        } else {
            runCatching {
                resolver.openInputStream(current)?.let { WebResourceResponse("application/octet-stream", null, it) }
            }.getOrNull()
        }
    }
}
