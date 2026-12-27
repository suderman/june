package net.suderman.june

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.Context
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream

/** Bluetooth, as far as Buds.kt needs it. The permission is asked for where hands-free is turned on (MainActivity.kt). */
@SuppressLint("MissingPermission")
internal object Radio {
    private class Socket(private val socket: BluetoothSocket) : Channel {
        override val input: InputStream get() = socket.inputStream
        override val output: OutputStream get() = socket.outputStream
        override fun close() = socket.close()
    }

    private fun device(context: Context, address: String) = context.getSystemService(BluetoothManager::class.java)?.adapter?.getRemoteDevice(address)

    /** The headphones at ADDRESS have the assistant's channels, as far as this phone remembers; null while it does not know. */
    fun offers(context: Context, address: String): Boolean? =
        runCatching { device(context, address)?.uuids?.any { it.uuid == Assistant.CONTROL } }.getOrNull()

    fun open(context: Context, address: String): List<Channel> {
        val device = device(context, address) ?: throw IOException("no Bluetooth")
        val open = ArrayList<Channel>()
        try {
            for (channel in listOf(Assistant.CONTROL, Assistant.VOICE)) {
                val socket = device.createRfcommSocketToServiceRecord(channel)
                open += Socket(socket)
                socket.connect()
            }
            return open
        } catch (e: IOException) {
            open.forEach { runCatching { it.close() } }
            throw e
        }
    }
}
