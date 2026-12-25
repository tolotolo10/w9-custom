package io.github.tolotolo10.w9custom

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Intent
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.ArrayAdapter

/** The Bluetooth list: scans for nearby devices and lets the user tap their scooter (scooters with a name first). */
@SuppressLint("MissingPermission")
object Picker {
    private class Found(val dev: BluetoothDevice, var name: String?, var rssi: Int)

    fun show(a: MainActivity, done: (BluetoothDevice?, String?) -> Unit) {
        a.ask(Perms.BLE) { ok ->
            if (!ok) { done(null, "SecurityError"); return@ask }
            val ad = a.getSystemService(BluetoothManager::class.java)?.adapter
            if (ad == null || !ad.isEnabled) {
                try { a.startActivity(Intent(android.bluetooth.BluetoothAdapter.ACTION_REQUEST_ENABLE)) } catch (_: Exception) {}
                done(null, "NotFoundError"); return@ask
            }
            // Android 11 and older only show Bluetooth devices when Location is switched on.
            if (Build.VERSION.SDK_INT < 31) {
                val lm = a.getSystemService(LocationManager::class.java)
                if (lm != null && !lm.isLocationEnabled) {
                    AlertDialog.Builder(a)
                        .setTitle("Location is off")
                        .setMessage("On this Android version, Bluetooth devices only show up when Location is on. Switch it on, then tap Connect again.")
                        .setPositiveButton("Open settings") { _, _ -> try { a.startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)) } catch (_: Exception) {} }
                        .setNegativeButton("Cancel", null)
                        .show()
                    done(null, "NotFoundError"); return@ask
                }
            }
            scan(a, ad.bluetoothLeScanner ?: run { done(null, "NotFoundError"); return@ask }, done)
        }
    }

    private fun scan(a: MainActivity, scanner: android.bluetooth.le.BluetoothLeScanner, done: (BluetoothDevice?, String?) -> Unit) {
        val found = ArrayList<Found>()
        val labels = ArrayAdapter<String>(a, android.R.layout.simple_list_item_1, ArrayList())
        val h = Handler(Looper.getMainLooper())
        var finished = false
        fun label(f: Found) = (f.name ?: "(no name)") + "   " + f.dev.address
        fun refresh() {
            found.sortWith(compareBy<Found>({ it.name == null }, { -it.rssi }))
            labels.clear(); labels.addAll(found.map(::label)); labels.notifyDataSetChanged()
        }
        val cb = object : ScanCallback() {
            override fun onScanResult(type: Int, r: ScanResult) {
                h.post {
                    val n = r.scanRecord?.deviceName ?: try { r.device.name } catch (_: Exception) { null }
                    val f = found.find { it.dev.address == r.device.address }
                    if (f == null) found.add(Found(r.device, n, r.rssi)) else { if (n != null) f.name = n; f.rssi = r.rssi }
                    refresh()
                }
            }
        }
        val stop = { try { scanner.stopScan(cb) } catch (_: Exception) {} }
        val dlg = AlertDialog.Builder(a)
            .setTitle("Choose your scooter")
            .setAdapter(labels) { _, i ->
                if (finished) return@setAdapter
                finished = true; stop()
                val f = found.getOrNull(i)
                done(f?.dev, if (f == null) "NotFoundError" else f.name)
            }
            .setNegativeButton("Cancel", null)
            .setOnDismissListener { if (!finished) { finished = true; stop(); done(null, "NotFoundError") } }
            .create()
        dlg.show()
        try {
            scanner.startScan(null, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), cb)
        } catch (e: Exception) { dlg.dismiss() }
        h.postDelayed({ stop() }, 30_000) // the list stays; scanning stops after 30 s
    }
}
