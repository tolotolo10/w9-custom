package io.github.tolotolo10.w9custom

import android.app.Application
import android.content.Context
import android.content.SharedPreferences

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Prefs.init(this)
    }
}

/** The chosen scooter and whether the user wants to be linked to it (survives the app being closed). */
object Prefs {
    private lateinit var p: SharedPreferences
    fun init(c: Context) { p = c.getSharedPreferences("w9", Context.MODE_PRIVATE) }
    var addr: String?
        get() = p.getString("addr", null)
        set(v) = p.edit().putString("addr", v).apply()
    var name: String?
        get() = p.getString("name", null)
        set(v) = p.edit().putString("name", v).apply()
    var wanted: Boolean
        get() = p.getBoolean("wanted", false)
        set(v) = p.edit().putBoolean("wanted", v).apply()
    var askedBattery: Boolean
        get() = p.getBoolean("askedBattery", false)
        set(v) = p.edit().putBoolean("askedBattery", v).apply()
}
