package io.github.tolotolo10.w9custom

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.GeolocationPermissions
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * One web view for the whole app process. It belongs to the process, not to the screen: closing the screen keeps
 * the page (and its ride recording) running as long as the Bluetooth service is alive. The screen only shows it.
 */
@SuppressLint("SetJavaScriptEnabled", "StaticFieldLeak")
object WebHost {
    const val HOST = "tolotolo10.github.io"
    const val URL = "https://$HOST/w9-custom/"

    var web: WebView? = null
        private set
    private var wrap: MutableContextWrapper? = null
    var activity: MainActivity? = null
        private set
    var visible = false
        private set
    private val main = Handler(Looper.getMainLooper())

    /** The web view for a screen (made the first time, reused afterwards). */
    fun attach(a: MainActivity): WebView {
        activity = a
        val w = web ?: create(a)
        wrap?.baseContext = a
        (w.parent as? ViewGroup)?.removeView(w)
        return w
    }

    /** Started again by Android with no screen (the process was restarted): load the page in the background. */
    fun headless(c: Context) { if (web == null) create(c.applicationContext) }

    fun detach(a: MainActivity) {
        if (activity !== a) return
        activity = null
        wrap?.baseContext = a.applicationContext
        web?.let { (it.parent as? ViewGroup)?.removeView(it) }
    }

    private fun create(c: Context): WebView {
        val mw = MutableContextWrapper(c)
        wrap = mw
        val w = WebView(mw)
        w.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            setGeolocationEnabled(true)
            userAgentString = "$userAgentString W9CustomApp/${BuildConfig.VERSION_NAME}"
        }
        // Keep the page's process important when it is off screen, so Android does not kill it mid-ride.
        w.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        w.addJavascriptInterface(Bridge, "W9Native")
        w.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                if (r.url.host == HOST) return false
                try { v.context.startActivity(Intent(Intent.ACTION_VIEW, r.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: Exception) {}
                return true
            }
            override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
                // The page's process died: throw this view away and build a new one.
                if (web === v) { web = null; wrap = null }
                (v.parent as? ViewGroup)?.removeView(v)
                v.destroy()
                activity?.recreate()
                return true
            }
        }
        w.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(origin: String, cb: GeolocationPermissions.Callback) {
                val a = activity
                if (a == null) { cb.invoke(origin, Perms.has(c, Perms.LOCATION), false); return }
                a.ask(Perms.LOCATION) { ok -> cb.invoke(origin, ok, false) }
            }
            override fun onShowFileChooser(v: WebView, cb: ValueCallback<Array<Uri>>, p: FileChooserParams): Boolean {
                val a = activity ?: return false
                a.chooseFile(cb, p)
                return true
            }
        }
        web = w
        w.loadUrl(URL)
        return w
    }

    fun js(code: String) { main.post { web?.evaluateJavascript(code, null) } }

    fun setVisible(v: Boolean) {
        visible = v
        ScooterService.onVisible(v)
        if (!v) startPulse()
    }

    // With the screen off, the page's timers slow down; a pulse each second while linked keeps them on time.
    private val pulse = object : Runnable {
        override fun run() {
            if (visible || !ScooterService.linkedNow) return
            js("window.__w9n&&__w9n.ev('pulse')")
            main.postDelayed(this, 1000)
        }
    }
    fun startPulse() { main.removeCallbacks(pulse); if (!visible) main.postDelayed(pulse, 1000) }
}
