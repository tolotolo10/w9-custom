package io.github.tolotolo10.w9custom

import android.bluetooth.BluetoothManager
import android.content.ContentValues
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.io.File

/** What the page (native.js) can ask of the app. Answers come back through window.__w9n.cb / .ev. */
object Bridge {
    private val main = Handler(Looper.getMainLooper())

    fun ok(id: Int, json: String = "null") = WebHost.js("window.__w9n&&__w9n.cb($id,true,$json)")
    fun fail(id: Int, name: String, msg: String) =
        WebHost.js("window.__w9n&&__w9n.cb($id,false,${JSONObject().put("name", name).put("message", msg)})")
    fun ev(type: String, json: String = "null") = WebHost.js("window.__w9n&&__w9n.ev('$type',$json)")

    @JavascriptInterface fun version(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface fun saved(): String {
        val a = Prefs.addr ?: return ""
        return JSONObject().put("id", a).put("name", Prefs.name ?: "").toString()
    }

    @JavascriptInterface fun available(): Boolean {
        val c = WebHost.web?.context ?: return true
        return c.getSystemService(BluetoothManager::class.java)?.adapter?.isEnabled == true
    }

    @JavascriptInterface fun pick(id: Int) = main.post {
        val a = WebHost.activity ?: return@post fail(id, "NotFoundError", "no screen")
        Picker.show(a) { dev, info ->
            if (dev == null) fail(id, info ?: "NotFoundError", "no scooter chosen")
            else {
                ScooterService.choose(dev.address, info)
                ok(id, JSONObject().put("id", dev.address).put("name", info ?: "").toString())
            }
        }
    }

    @JavascriptInterface fun connect(id: Int) = main.post {
        val c = WebHost.web?.context?.applicationContext ?: return@post fail(id, "NetworkError", "no app")
        ScooterService.request(c, id)
        WebHost.activity?.askBatteryOnce()
    }

    @JavascriptInterface fun disconnect() = main.post { ScooterService.stopAll() }

    @JavascriptInterface fun read(id: Int, key: String) = main.post { ScooterService.read(id, key) }

    @JavascriptInterface fun write(id: Int, key: String, hex: String, withResponse: Boolean) =
        main.post { ScooterService.write(id, key, hex, withResponse) }

    @JavascriptInterface fun keepScreen(on: Boolean) { WebHost.activity?.keepScreen(on) }

    /** Ride logs, backups, GPX: saved in the phone's Downloads folder. */
    @JavascriptInterface fun saveFile(name: String, mime: String, b64: String): Boolean {
        val c = WebHost.web?.context?.applicationContext ?: return false
        return try {
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            val safe = name.replace(Regex("[^A-Za-z0-9._ -]"), "_")
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safe)
                    put(MediaStore.Downloads.MIME_TYPE, mime)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = c.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: return false
                c.contentResolver.openOutputStream(uri)?.use { it.write(bytes) } ?: return false
            } else {
                val dir = c.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return false
                File(dir, safe).writeBytes(bytes)
            }
            true
        } catch (_: Exception) { false }
    }
}
