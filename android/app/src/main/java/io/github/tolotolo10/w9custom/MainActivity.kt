package io.github.tolotolo10.w9custom

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowManager
import android.webkit.ValueCallback
import android.webkit.WebChromeClient

object Perms {
    val LOCATION = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
    /** What Bluetooth needs on this Android version (plus notifications for the "connected" notice). */
    val BLE: Array<String> = when {
        Build.VERSION.SDK_INT >= 33 -> arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.POST_NOTIFICATIONS)
        Build.VERSION.SDK_INT >= 31 -> arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        else -> arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
    }
    fun has(c: Context, list: Array<String>) = list.all { c.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
    fun canConnect(c: Context) = Build.VERSION.SDK_INT < 31 || c.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
}

class MainActivity : Activity() {
    private val asks = HashMap<Int, (Boolean) -> Unit>()
    private var nextAsk = 1
    private var fileCb: ValueCallback<Array<Uri>>? = null

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        setContentView(WebHost.attach(this))
    }

    override fun onStart() { super.onStart(); WebHost.setVisible(true) }
    override fun onStop() { WebHost.setVisible(false); super.onStop() }
    override fun onDestroy() { WebHost.detach(this); super.onDestroy() }

    // Back: go back inside the app (a More section → the menu); at the top, leave the app running in the background.
    @Deprecated("Still called with targetSdk 34 when the predictive-back opt-in is off")
    override fun onBackPressed() {
        val w = WebHost.web
        if (w != null && w.canGoBack()) w.goBack() else moveTaskToBack(true)
    }

    fun ask(perms: Array<String>, done: (Boolean) -> Unit) {
        if (Perms.has(this, perms)) { done(true); return }
        val code = nextAsk++
        asks[code] = done
        requestPermissions(perms, code)
    }

    override fun onRequestPermissionsResult(code: Int, perms: Array<out String>, res: IntArray) {
        super.onRequestPermissionsResult(code, perms, res)
        // Notifications are nice to have: the answer for Bluetooth is what counts.
        val needed = perms.indices.filter { perms[it] != Manifest.permission.POST_NOTIFICATIONS }
        asks.remove(code)?.invoke(needed.isNotEmpty() && needed.all { res.getOrNull(it) == PackageManager.PERMISSION_GRANTED })
    }

    fun keepScreen(on: Boolean) = runOnUiThread {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    fun chooseFile(cb: ValueCallback<Array<Uri>>, p: WebChromeClient.FileChooserParams) {
        fileCb?.onReceiveValue(null)
        fileCb = cb
        try { startActivityForResult(p.createIntent(), 42) } catch (_: Exception) { fileCb = null; cb.onReceiveValue(null) }
    }

    @Deprecated("Fine for a single file picker")
    override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        super.onActivityResult(code, result, data)
        if (code == 42) { fileCb?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data)); fileCb = null }
    }

    /** Once: ask Android not to put the app to sleep, so the link survives a locked phone. */
    fun askBatteryOnce() {
        if (Prefs.askedBattery) return
        Prefs.askedBattery = true
        val pm = getSystemService(PowerManager::class.java)
        if (pm.isIgnoringBatteryOptimizations(packageName)) return
        try {
            @Suppress("BatteryLife")
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        } catch (_: Exception) {}
    }
}
