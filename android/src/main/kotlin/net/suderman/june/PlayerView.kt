package net.suderman.june

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.widget.MediaController
import kotlin.math.roundToInt

/**
 * A video or a recording at ADDRESS in the phone's own player, starting once it is READY, as large as fits with its own
 * proportions. It is drawn in its window as anything else is; a VideoView's picture lies behind the window, so zoomed it
 * would show wherever the window is see-through, as above the assistant sheet.
 */
internal class PlayerView(context: Context, address: String, ready: () -> Unit, failed: () -> Unit) :
    TextureView(context), TextureView.SurfaceTextureListener, MediaController.MediaPlayerControl {
    private val player = MediaPlayer()
    private var prepared = false
    private var released = false
    private var buffered = 0
    private var surface: Surface? = null
    private val sounds = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build()
    private val audio = context.getSystemService(AudioManager::class.java)
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(sounds).build()
    private var shape = 0 to 0

    init {
        surfaceTextureListener = this
        player.setAudioAttributes(sounds)
        player.setOnPreparedListener { prepared = true; start(); ready() }
        player.setOnVideoSizeChangedListener { _, w, h -> shape = w to h; requestLayout() }
        player.setOnBufferingUpdateListener { _, percent -> buffered = percent }
        player.setOnCompletionListener { keepScreenOn = false; audio.abandonAudioFocusRequest(focus) }
        player.setOnErrorListener { _, _, _ -> prepared = false; failed(); true }
        runCatching { player.setDataSource(context, Uri.parse(address)); player.prepareAsync() }.onFailure { failed() }
    }

    fun release() {
        prepared = false
        released = true
        keepScreenOn = false
        player.release()
        audio.abandonAudioFocusRequest(focus)
    }

    override fun onMeasure(width: Int, height: Int) {
        val w = MeasureSpec.getSize(width)
        val h = MeasureSpec.getSize(height)
        val fit = if (shape.first > 0 && shape.second > 0) minOf(w / shape.first.toFloat(), h / shape.second.toFloat()) else 0f
        if (fit > 0f) setMeasuredDimension((shape.first * fit).roundToInt(), (shape.second * fit).roundToInt()) else setMeasuredDimension(w, h)
    }

    /** Out of sight, as behind another app, it waits where it was. */
    override fun onWindowVisibilityChanged(visibility: Int) {
        super.onWindowVisibilityChanged(visibility)
        if (visibility != View.VISIBLE) pause()
    }

    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
        surface = Surface(texture)
        if (!released) player.setSurface(surface)
    }

    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
        if (!released) player.setSurface(null)
        surface?.release()
        surface = null
        return true
    }

    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = Unit
    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit

    override fun start() {
        if (!prepared) return
        audio.requestAudioFocus(focus)
        player.start()
        keepScreenOn = true
    }

    override fun pause() {
        if (!isPlaying) return
        player.pause()
        keepScreenOn = false
    }

    override fun isPlaying() = prepared && player.isPlaying
    override fun getDuration() = if (prepared) player.duration else -1
    override fun getCurrentPosition() = if (prepared) player.currentPosition else 0
    override fun seekTo(at: Int) { if (prepared) player.seekTo(at) }
    override fun getBufferPercentage() = buffered
    override fun canPause() = true
    override fun canSeekBackward() = true
    override fun canSeekForward() = true
    override fun getAudioSessionId() = 0
}
