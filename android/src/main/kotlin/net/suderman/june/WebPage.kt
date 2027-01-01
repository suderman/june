package net.suderman.june

import android.annotation.SuppressLint
import android.content.Context
import android.view.View
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView

/** The daemon's PAGE_POLICY (src/page.ts), word for word: test/page.test.ts holds the two together. */
private const val PagePolicy =
    "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; form-action 'none'; base-uri 'none'"

/** The page's own address, which no network has (RFC 2606). Nothing is ever fetched from it. */
private const val PageAddress = "https://page.invalid/"

/**
 * The HTML file at PATH as its page (WebPage.qml on the desktop), which whoever wrote it is not trusted with: the bytes
 * come from the daemon by June's own client, and the view that draws them has no scripts, files, cookies or network and
 * follows no link. A recording in it plays only when its own control is pressed and stops when the page leaves the
 * screen. It waits for June's address, and stays through a dropped connection for as long as its session and history
 * do. BROKEN when a page that was asked for cannot be had or drawn, and its source shows instead.
 */
@Composable
internal fun WebPage(path: String, attachments: Attachments?, loading: @Composable (String) -> Unit, broken: () -> Unit) {
    // Leaving June takes ATTACHMENTS away until she is back; the page on show is only taken down when what it came from is.
    val from = remember(path) { arrayOfNulls<ReadCache.Stamp>(1) }
    from[0] = attachments?.ticket ?: from[0]?.takeIf { ReadCache.valid(it) }
    key(path, from[0]) { OwnedPage(path, attachments, loading, broken) }
}

@Composable
private fun OwnedPage(path: String, attachments: Attachments?, loading: @Composable (String) -> Unit, broken: () -> Unit) {
    val context = LocalContext.current
    val failed by rememberUpdatedState(broken)
    var view by remember { mutableStateOf<PageView?>(null) }
    val address = attachments?.url("$path/html")
    LaunchedEffect(address) {
        if (view != null || address == null) return@LaunchedEffect
        // A phone may have no WebView, or be changing it for a newer one.
        view = attachments.bytes("$path/html")?.let { runCatching { PageView(context, it) { failed() } }.getOrNull() }
        if (view == null) failed()
    }
    val page = view
    if (page == null) loading(loadingWords(address)) else AndroidView({ page }, Modifier.fillMaxSize(), onRelease = { it.leave() })
}

internal fun loadingWords(address: String?) = if (address == null) "waiting for June…" else "loading…"

/**
 * Whether an HTML file shows as its page. ASSOURCE is a person's choice and stays; PAGELESS is a page that failed, over
 * until it is tried again: by hand, or with the next connection.
 */
internal class PageShow {
    var asSource by mutableStateOf(false)
    var pageless by mutableStateOf(false)
    val source get() = asSource || pageless
    val label get() = if (pageless) "Try the page again" else if (asSource) "Show the page" else "Show its source"
    fun flip() {
        if (pageless) { pageless = false; asSource = false } else asSource = !asSource
    }
}

@Composable
internal fun rememberPageShow(item: Previewing, attachments: Attachments?, vararg keys: Any?, asSource: Boolean = false): PageShow {
    val show = remember(item, *keys) { PageShow().also { it.asSource = asSource } }
    val address = if (item.kind == "html") attachments?.url("${item.path}/html") else null
    LaunchedEffect(show, address) { if (address != null) show.pageless = false }
    return show
}

@SuppressLint("ViewConstructor")
private class PageView(context: Context, private val page: ByteArray, private val gone: () -> Unit) : WebView(context) {
    private var left = false

    init {
        settings.apply {
            javaScriptEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            blockNetworkLoads = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            mediaPlaybackRequiresUserGesture = true
            safeBrowsingEnabled = false
            setGeolocationEnabled(false)
            setSupportMultipleWindows(false)
            // Laid out for the phone, a wide one fitted to it, and pinched closer.
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = true
            displayZoomControls = false
        }
        webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse =
                if (request.isForMainFrame && request.url.toString() == PageAddress)
                    WebResourceResponse("text/html", "utf-8", 200, "OK", mapOf("Content-Security-Policy" to PagePolicy, "X-DNS-Prefetch-Control" to "off", "Referrer-Policy" to "no-referrer", "Cache-Control" to "no-store"), page.inputStream())
                else WebResourceResponse("text/plain", "utf-8", 403, "Refused", emptyMap(), ByteArray(0).inputStream())

            // Its own headings are jumped to without asking here; nothing else is followed.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

            // Unanswered, a page that brings its renderer down takes June with it.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { gone(); return true }
        }
        loadUrl(PageAddress)
    }

    /** Behind another app or window its sound waits, as a clip's does (PlayerView). */
    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (!left) if (visibility == View.VISIBLE) onResume() else onPause()
    }

    fun leave() {
        left = true
        onPause()
        stopLoading()
        destroy()
    }
}
