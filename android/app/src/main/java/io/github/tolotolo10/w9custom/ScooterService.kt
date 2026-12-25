package io.github.tolotolo10.w9custom

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.UUID

/**
 * Holds the Bluetooth link to the scooter in the background (foreground service with a notification).
 *
 *  LINK       connected and passing data to the page; reconnects at once if the link drops.
 *  REST_OFF   the scooter is off (no data): checks every 5 s on screen, 30 s to 3 min in the background,
 *             and links again as soon as data flows (the scooter was switched on).
 *  REST_IDLE  parked 5 min with the app in the background: let go so the scooter can switch itself off;
 *             checks now and then and links again once it is moving, or at once when the app is opened.
 *  OFF        the user tapped Disconnect.
 *
 * The page only ever sees "linked" (with data) or "not linked": the short checks stay inside the service.
 */
@SuppressLint("MissingPermission")
@Suppress("DEPRECATION")
class ScooterService : Service() {

    companion object {
        const val ACT_START = "start"
        const val ACT_STOP = "stop"
        const val ACT_PROBE = "probe"
        private const val NOTE_ID = 1
        private const val CH = "link"
        private val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private val DATA: UUID = UUID.fromString("0000ff61-0000-1000-8000-00805f9b34fb")
        private val WRITE: UUID = UUID.fromString("0000ff62-0000-1000-8000-00805f9b34fb")
        private val HELLO = listOf("1aa141020100b4481ff1", "1aa1300201016eb41ff1") // same start as the official app
        private const val DATA_WAIT_MS = 8_000L
        private const val SILENT_MS = 15_000L
        private const val IDLE_MS = 5 * 60_000L

        private var inst: ScooterService? = null
        private val pending = ArrayList<Int>()
        private var visible = false
        @Volatile var linkedNow = false
            private set

        fun request(c: Context, id: Int) {
            pending.add(id)
            Prefs.wanted = true
            val s = inst
            if (s != null) s.want()
            else try {
                c.startForegroundService(Intent(c, ScooterService::class.java).setAction(ACT_START))
            } catch (e: Exception) { failPending("SecurityError", e.message ?: "cannot start the Bluetooth service") }
        }

        fun choose(addr: String, name: String?) {
            val changed = addr != Prefs.addr
            Prefs.addr = addr; Prefs.name = name
            if (changed) inst?.restart()
        }

        fun stopAll() { Prefs.wanted = false; inst?.shutdown() ?: failPending("NotFoundError", "stopped") }
        fun onVisible(v: Boolean) { visible = v; inst?.visibilityChanged() }
        fun read(id: Int, key: String) { inst?.enqueueRead(id, key) ?: Bridge.fail(id, "NetworkError", "not connected") }
        fun write(id: Int, key: String, hex: String, resp: Boolean) { inst?.enqueueWrite(id, key, hex, resp) ?: Bridge.fail(id, "NetworkError", "not connected") }

        private fun failPending(name: String, msg: String) { for (id in pending) Bridge.fail(id, name, msg); pending.clear() }

        private fun hex(b: ByteArray): String { val sb = StringBuilder(b.size * 2); for (x in b) sb.append(String.format("%02x", x.toInt() and 0xff)); return sb.toString() }
        private fun unhex(s: String) = ByteArray(s.length / 2) { i -> s.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
    }

    private enum class Mode { OFF, LINK, REST_OFF, REST_IDLE }
    private sealed class Op {
        class Desc(val ch: BluetoothGattCharacteristic, val v: ByteArray) : Op()
        class Read(val id: Int, val ch: BluetoothGattCharacteristic) : Op()
        class Write(val id: Int, val ch: BluetoothGattCharacteristic, val v: ByteArray, val type: Int) : Op()
        class Mark(val run: () -> Unit) : Op()
    }

    private val h = Handler(Looper.getMainLooper())
    private var mode = Mode.OFF
    private var gatt: BluetoothGatt? = null
    private var session = 0
    private var ready = false
    private var linked = false
    private var servicesJson = "[]"
    private val chars = HashMap<String, BluetoothGattCharacteristic>()
    private var writeCh: BluetoothGattCharacteristic? = null
    private val ops = ArrayDeque<Op>()
    private var busy: Op? = null
    private var frames = 0
    private var lastFrame = 0L
    private var lastMove = 0L
    private var restSince = 0L
    private var openFails = 0
    private var speed = 0.0
    private var volts = 0.0
    private var noteAt = 0L
    private lateinit var linkLock: PowerManager.WakeLock
    private lateinit var probeLock: PowerManager.WakeLock

    private fun now() = SystemClock.elapsedRealtime()

    // ---------------- life cycle ----------------
    override fun onCreate() {
        super.onCreate()
        inst = this
        val pm = getSystemService(PowerManager::class.java)
        linkLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "w9custom:link").apply { setReferenceCounted(false) }
        probeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "w9custom:check").apply { setReferenceCounted(false) }
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CH, "Scooter link", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
    }

    override fun onStartCommand(i: Intent?, flags: Int, startId: Int): Int {
        if (!goForeground()) return START_NOT_STICKY
        when (i?.action) {
            ACT_STOP -> { Prefs.wanted = false; Bridge.ev("stopped"); shutdown(); return START_NOT_STICKY }
            ACT_PROBE -> { if ((mode == Mode.REST_OFF || mode == Mode.REST_IDLE) && gatt == null) open() }
            ACT_START -> want()
            null -> { // restarted by Android after the process was killed
                if (!Prefs.wanted) { shutdown(); return START_NOT_STICKY }
                WebHost.headless(applicationContext)
                want()
            }
        }
        return START_STICKY
    }

    override fun onBind(i: Intent?): IBinder? = null

    override fun onDestroy() {
        if (inst === this) inst = null
        linkedNow = false
        cancelProbe(); h.removeCallbacksAndMessages(null); closeGatt()
        if (linkLock.isHeld) linkLock.release()
        if (probeLock.isHeld) probeLock.release()
        super.onDestroy()
    }

    private fun goForeground(): Boolean = try {
        if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE_ID, build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
        else startForeground(NOTE_ID, build())
        true
    } catch (e: Exception) {
        failPending("SecurityError", "Bluetooth permission missing")
        mode = Mode.OFF; stopSelf(); false
    }

    // ---------------- what the page asks ----------------
    fun want() {
        if (linked) { resolvePending(); return }
        when (mode) {
            Mode.OFF -> { mode = Mode.LINK; openFails = 0; open() }
            Mode.LINK -> { if (gatt == null) open() }
            Mode.REST_OFF, Mode.REST_IDLE -> {} // answered when the scooter wakes up
        }
    }

    fun restart() {
        if (mode == Mode.OFF) return
        if (linked) dropLink() else closeGatt()
        cancelProbe(); mode = Mode.LINK; openFails = 0; open()
    }

    fun shutdown() {
        mode = Mode.OFF
        if (inst === this) inst = null // a new Connect starts a fresh service
        cancelProbe(); h.removeCallbacksAndMessages(null)
        linked = false; linkedNow = false
        closeGatt()
        if (linkLock.isHeld) linkLock.release()
        if (probeLock.isHeld) probeLock.release()
        failPending("NotFoundError", "stopped")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    fun visibilityChanged() {
        when (mode) {
            Mode.REST_IDLE -> { if (visible) { cancelProbe(); mode = Mode.LINK; openFails = 0; if (gatt == null) open() } }
            Mode.REST_OFF -> { if (gatt == null) { if (visible) { cancelProbe(); open() } else scheduleProbe() } }
            else -> {}
        }
        if (linked) { h.removeCallbacks(watch); h.post(watch) }
    }

    private fun resolvePending() { for (id in pending) Bridge.ok(id, servicesJson); pending.clear() }

    // ---------------- connecting ----------------
    private val openRun = Runnable { if (gatt == null && mode != Mode.OFF) open() }
    private val openTimeout = Runnable { if (!ready) onOpenFailed() }

    private fun open() {
        h.removeCallbacks(openRun)
        val addr = Prefs.addr ?: run { failPending("NotFoundError", "no scooter chosen"); shutdown(); return }
        if (!Perms.canConnect(this)) { failPending("SecurityError", "Bluetooth permission missing"); shutdown(); return }
        val ad = getSystemService(BluetoothManager::class.java)?.adapter
        if (ad == null || !ad.isEnabled) { closeGatt(); toRest(Mode.REST_OFF); return } // Bluetooth off: keep checking
        closeGatt()
        cancelProbe()
        session++
        val s = session
        ready = false; frames = 0
        probeLock.acquire(30_000)
        gatt = try { ad.getRemoteDevice(addr).connectGatt(this, false, Cb(s), BluetoothDevice.TRANSPORT_LE) } catch (e: Exception) { null }
        if (gatt == null) { onOpenFailed(); return }
        h.postDelayed(openTimeout, 25_000)
        note()
    }

    private fun closeGatt() {
        h.removeCallbacks(openTimeout); h.removeCallbacks(judge); h.removeCallbacks(helloRun); h.removeCallbacks(opTimeout)
        (listOfNotNull(busy) + ops).forEach {
            when (it) { is Op.Read -> { Bridge.fail(it.id, "NetworkError", "link lost") }; is Op.Write -> { if (it.id >= 0) Bridge.fail(it.id, "NetworkError", "link lost") }; else -> {} }
        }
        ops.clear(); busy = null
        gatt?.let { g -> try { g.disconnect() } catch (_: Exception) {}; try { g.close() } catch (_: Exception) {} }
        gatt = null; ready = false; chars.clear(); writeCh = null
        session++ // late answers from the old link are ignored
    }

    private fun onOpenFailed() {
        closeGatt()
        when (mode) {
            Mode.LINK -> { if (++openFails < 2) h.postDelayed(openRun, 1500) else toRest(Mode.REST_OFF) }
            Mode.REST_OFF, Mode.REST_IDLE -> scheduleProbe()
            Mode.OFF -> {}
        }
    }

    private fun onDropped() {
        val was = linked
        if (linked) dropLink() else closeGatt()
        if (mode == Mode.OFF) return
        if (was && mode == Mode.LINK) { openFails = 0; h.postDelayed(openRun, 1000); return } // dropped mid-ride: straight back
        onOpenFailed()
    }

    private fun onDiscovered(g: BluetoothGatt) {
        h.removeCallbacks(openTimeout)
        val arr = JSONArray()
        chars.clear(); writeCh = null
        for (svc in g.services) {
            val cs = JSONArray()
            for (c in svc.characteristics) {
                val p = c.properties
                val key = "${svc.uuid}/${c.uuid}"
                chars[key] = c
                if (c.uuid == WRITE) writeCh = c
                cs.put(JSONObject().put("uuid", c.uuid.toString()).put("props", JSONObject()
                    .put("read", p and BluetoothGattCharacteristic.PROPERTY_READ != 0)
                    .put("write", p and BluetoothGattCharacteristic.PROPERTY_WRITE != 0)
                    .put("writeWithoutResponse", p and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0)
                    .put("notify", p and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0)
                    .put("indicate", p and BluetoothGattCharacteristic.PROPERTY_INDICATE != 0)))
            }
            arr.put(JSONObject().put("uuid", svc.uuid.toString()).put("chars", cs))
        }
        servicesJson = arr.toString()
        // Subscribe to every channel that can notify (as the probe page does), then wait for data.
        for (c in chars.values) {
            val p = c.properties
            if (p and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0) ops.add(Op.Desc(c, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE))
            else if (p and BluetoothGattCharacteristic.PROPERTY_INDICATE != 0) ops.add(Op.Desc(c, BluetoothGattDescriptor.ENABLE_INDICATION_VALUE))
        }
        ops.add(Op.Mark { onSubscribed() })
        runOps()
    }

    private fun onSubscribed() {
        ready = true
        h.postDelayed(helloRun, 2000)
        h.postDelayed(judge, DATA_WAIT_MS)
    }

    // Some scooters only start talking after the app says hello.
    private val helloRun = Runnable {
        val w = writeCh
        if (frames == 0 && w != null && ready && !linked) for (f in HELLO) ops.add(Op.Write(-1, w, unhex(f), writeType(w, false)))
        runOps()
    }

    // Decides after a few seconds of listening (the first data frame links straight away in LINK / REST_OFF).
    private val judge = Runnable {
        if (linked) return@Runnable
        if (frames == 0) { closeGatt(); toRest(Mode.REST_OFF) } // connected but silent: the scooter is off
        else { closeGatt(); toRest(Mode.REST_IDLE) }          // still parked
    }

    private fun goLinked() {
        h.removeCallbacks(judge); h.removeCallbacks(helloRun)
        cancelProbe()
        mode = Mode.LINK; linked = true; linkedNow = true; openFails = 0
        lastMove = now(); lastFrame = now()
        linkLock.acquire(6 * 3600_000L)
        if (probeLock.isHeld) probeLock.release()
        resolvePending()
        note()
        WebHost.startPulse()
        h.removeCallbacks(watch); h.postDelayed(watch, 2000)
    }

    private fun dropLink() {
        linked = false; linkedNow = false
        h.removeCallbacks(watch)
        if (linkLock.isHeld) linkLock.release()
        Bridge.ev("disc")
        closeGatt()
    }

    private val watch = object : Runnable {
        override fun run() {
            if (!linked) return
            val t = now()
            if (t - lastFrame > SILENT_MS) { dropLink(); toRest(Mode.REST_OFF); return }             // switched off
            if (!visible && t - lastMove > IDLE_MS) { dropLink(); toRest(Mode.REST_IDLE); return }  // parked
            h.postDelayed(this, 2000)
        }
    }

    // ---------------- resting: checking now and then ----------------
    private fun toRest(m: Mode) {
        if (mode == Mode.LINK || mode == Mode.OFF) restSince = now()
        mode = m
        scheduleProbe()
    }

    private val probeRun = Runnable { if ((mode == Mode.REST_OFF || mode == Mode.REST_IDLE) && gatt == null) open() }

    private fun probeIntent() = PendingIntent.getService(this, 7,
        Intent(this, ScooterService::class.java).setAction(ACT_PROBE), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun scheduleProbe() {
        cancelProbe()
        if (mode != Mode.REST_OFF && mode != Mode.REST_IDLE) return
        if (probeLock.isHeld) probeLock.release()
        note()
        val rest = now() - restSince
        val d = when {
            visible -> 5_000L
            rest < 15 * 60_000L -> 30_000L
            rest < 2 * 3600_000L -> 90_000L
            else -> 180_000L
        }
        if (visible) { h.postDelayed(probeRun, d); return }
        val am = getSystemService(AlarmManager::class.java)
        val at = now() + d
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, probeIntent())
        else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, probeIntent())
    }

    private fun cancelProbe() {
        h.removeCallbacks(probeRun)
        try { getSystemService(AlarmManager::class.java).cancel(probeIntent()) } catch (_: Exception) {}
    }

    // ---------------- data ----------------
    private fun onValue(c: BluetoothGattCharacteristic, v: ByteArray) {
        if (!ready && !linked) return
        val isData = c.uuid == DATA
        if (isData) { frames++; lastFrame = now(); decode(v) }
        if (linked) {
            Bridge.ev("value", JSONObject().put("k", "${c.service.uuid}/${c.uuid}").put("v", hex(v)).toString())
            if (now() - noteAt > 3000) note()
            return
        }
        if (!isData) return
        when (mode) {
            Mode.LINK, Mode.REST_OFF -> goLinked()
            Mode.REST_IDLE -> { if (speed >= 2.0) goLinked() }
            Mode.OFF -> {}
        }
    }

    // Just enough of the W9 protocol for the notification and the "is it moving" rule (the page decodes everything).
    private fun decode(b: ByteArray) {
        if (b.size < 9 || (b[0].toInt() and 0xff) != 0x1a || (b[1].toInt() and 0xff) != 0xa1 || (b[3].toInt() and 0xff) != 0x03) return
        fun u(i: Int) = b[i].toInt() and 0xff
        when (u(2)) {
            0x20 -> { if (b.size > 16) { speed = (u(9) or ((u(13) and 0x03) shl 8)) / 10.0; if (speed >= 1.0) lastMove = now() } }
            0x21 -> { if (b.size > 9) volts = (u(7) or (u(8) shl 8)) / 100.0 }
        }
    }

    // ---------------- one Bluetooth request at a time ----------------
    private fun writeType(c: BluetoothGattCharacteristic, resp: Boolean) =
        if (!resp && c.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0) BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
        else BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT

    fun enqueueRead(id: Int, key: String) {
        val c = chars[key]
        if (!linked || c == null) { Bridge.fail(id, "NetworkError", "not connected"); return }
        ops.add(Op.Read(id, c)); runOps()
    }

    fun enqueueWrite(id: Int, key: String, hexStr: String, resp: Boolean) {
        val c = chars[key]
        if (!linked || c == null) { Bridge.fail(id, "NetworkError", "not connected"); return }
        val bytes = try { unhex(hexStr) } catch (e: Exception) { Bridge.fail(id, "NetworkError", "bad data"); return }
        ops.add(Op.Write(id, c, bytes, writeType(c, resp))); runOps()
    }

    private val opTimeout = Runnable { done(false, null) }

    private fun runOps() {
        if (busy != null) return
        val g = gatt ?: return
        val op = ops.removeFirstOrNull() ?: return
        if (op is Op.Mark) { op.run(); runOps(); return }
        busy = op
        val started = try {
            when (op) {
                is Op.Desc -> {
                    g.setCharacteristicNotification(op.ch, true)
                    val d = op.ch.getDescriptor(CCCD)
                    if (d == null) false else { d.value = op.v; g.writeDescriptor(d) }
                }
                is Op.Read -> g.readCharacteristic(op.ch)
                is Op.Write -> { op.ch.writeType = op.type; op.ch.value = op.v; g.writeCharacteristic(op.ch) }
                is Op.Mark -> true
            }
        } catch (e: Exception) { false }
        if (!started) { done(false, null); return }
        h.postDelayed(opTimeout, 4000)
    }

    private fun done(ok: Boolean, value: ByteArray?) {
        h.removeCallbacks(opTimeout)
        val op = busy ?: return
        busy = null
        when (op) {
            is Op.Read -> { if (ok && value != null) Bridge.ok(op.id, "\"${hex(value)}\"") else Bridge.fail(op.id, "NetworkError", "read failed") }
            is Op.Write -> { if (op.id >= 0) { if (ok) Bridge.ok(op.id) else Bridge.fail(op.id, "NetworkError", "write failed") } }
            else -> {}
        }
        runOps()
    }

    private inner class Cb(val s: Int) : BluetoothGattCallback() {
        private fun on(f: () -> Unit) = h.post { if (s == session) f() }
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, state: Int) = on {
            if (state == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                if (!g.discoverServices()) onOpenFailed()
            } else if (state == BluetoothProfile.STATE_DISCONNECTED) onDropped()
        }.let {}
        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) = on {
            if (status == BluetoothGatt.GATT_SUCCESS) onDiscovered(g) else onOpenFailed()
        }.let {}
        override fun onDescriptorWrite(g: BluetoothGatt, d: BluetoothGattDescriptor, status: Int) = on { done(status == BluetoothGatt.GATT_SUCCESS, null) }.let {}
        override fun onCharacteristicWrite(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) = on { done(status == BluetoothGatt.GATT_SUCCESS, null) }.let {}
        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray, status: Int) {
            val v = value.copyOf(); on { done(status == BluetoothGatt.GATT_SUCCESS, v) }
        }
        @Deprecated("Android 12 and older")
        override fun onCharacteristicRead(g: BluetoothGatt, c: BluetoothGattCharacteristic, status: Int) {
            if (Build.VERSION.SDK_INT >= 33) return
            val v = c.value?.copyOf(); on { done(status == BluetoothGatt.GATT_SUCCESS, v) }
        }
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic, value: ByteArray) {
            val v = value.copyOf(); on { onValue(c, v) }
        }
        @Deprecated("Android 12 and older")
        override fun onCharacteristicChanged(g: BluetoothGatt, c: BluetoothGattCharacteristic) {
            if (Build.VERSION.SDK_INT >= 33) return
            val v = c.value?.copyOf() ?: return; on { onValue(c, v) }
        }
    }

    // ---------------- notification ----------------
    private fun build(): Notification {
        val text = when {
            linked -> String.format(Locale.ROOT, "Connected · %.1f km/h · %.1f V", speed, volts)
            mode == Mode.LINK -> "Connecting…"
            mode == Mode.REST_OFF -> "Waiting for the scooter to switch on"
            mode == Mode.REST_IDLE -> "Parked: let go so the scooter can switch off"
            else -> "Not connected"
        }
        val openApp = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, ScooterService::class.java).setAction(ACT_STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CH)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle(Prefs.name?.takeIf { it.isNotBlank() } ?: "W9 Custom")
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setContentIntent(openApp)
            .addAction(Notification.Action.Builder(null, "Disconnect", stop).build())
            .build()
    }

    private fun note() {
        noteAt = now()
        if (mode == Mode.OFF) return
        try { getSystemService(NotificationManager::class.java).notify(NOTE_ID, build()) } catch (_: Exception) {}
    }
}
