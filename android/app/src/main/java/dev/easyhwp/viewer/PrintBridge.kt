package dev.easyhwp.viewer

import android.app.Activity
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.webkit.JavascriptInterface
import android.webkit.WebView

/**
 * JS → 인쇄. 웹 모듈이 인쇄용 페이지를 펼친 뒤 HwpAndroid.print(제목)을 부른다.
 * Android 인쇄 프레임워크가 WebView 를 그리므로, 대화상자의 "PDF로 저장"이 곧 PDF 변환이다
 * (저장 위치는 시스템 저장 대화상자가 정한다 — 저장소 권한이 필요 없다).
 */
class PrintBridge(private val activity: Activity, private val webView: WebView) {

    /** 앱 정보 창의 "버전: 0.1.0 (빌드 날짜)" 에 쓴다. */
    @JavascriptInterface
    fun buildDate(): String = BuildConfig.BUILD_DATE

    @JavascriptInterface
    fun print(title: String?, widthMm: Double, heightMm: Double) {
        val media = mediaFor(widthMm, heightMm)
        activity.runOnUiThread { start(title?.takeIf { it.isNotBlank() } ?: "문서", media) }
    }

    /** 문서 첫 페이지와 가장 가까운 표준 용지. 맞는 것이 없으면 시스템 기본값을 쓴다. */
    private fun mediaFor(w: Double, h: Double): PrintAttributes.MediaSize? {
        if (w <= 0 || h <= 0) {
            return null
        }
        val (shortSide, longSide) = if (w < h) w to h else h to w
        val candidates = listOf(
            PrintAttributes.MediaSize.ISO_A4, PrintAttributes.MediaSize.ISO_A3,
            PrintAttributes.MediaSize.ISO_A5, PrintAttributes.MediaSize.ISO_B4,
            PrintAttributes.MediaSize.ISO_B5, PrintAttributes.MediaSize.JIS_B4,
            PrintAttributes.MediaSize.JIS_B5, PrintAttributes.MediaSize.NA_LETTER,
            PrintAttributes.MediaSize.NA_LEGAL,
        )
        // MediaSize 는 1/1000 인치 단위
        val match = candidates.firstOrNull {
            kotlin.math.abs(it.widthMils * 0.0254 - shortSide) < 3 && kotlin.math.abs(it.heightMils * 0.0254 - longSide) < 3
        } ?: return null
        return if (w > h) match.asLandscape() else match
    }

    private fun start(title: String, media: PrintAttributes.MediaSize?) {
        val manager = activity.getSystemService(PrintManager::class.java) ?: return
        val base = webView.createPrintDocumentAdapter(title)

        // 인쇄 작업이 끝나면 웹 모듈의 인쇄용 DOM 을 비워 메모리를 돌려준다.
        val adapter = object : PrintDocumentAdapter() {
            override fun onStart() = base.onStart()

            override fun onLayout(
                old: PrintAttributes?, new: PrintAttributes, cancel: CancellationSignal?,
                callback: LayoutResultCallback, extras: Bundle?,
            ) = base.onLayout(old, new, cancel, callback, extras)

            override fun onWrite(
                pages: Array<out PageRange>, destination: ParcelFileDescriptor,
                cancel: CancellationSignal?, callback: WriteResultCallback,
            ) = base.onWrite(pages, destination, cancel, callback)

            override fun onFinish() {
                base.onFinish()
                webView.evaluateJavascript("window.hwpViewer && hwpViewer.afterPrint()", null)
            }
        }
        val attrs = PrintAttributes.Builder()
        media?.let { attrs.setMediaSize(it) }
        manager.print(title, adapter, attrs.build())
    }
}
