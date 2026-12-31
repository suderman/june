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

/** Where a clip is and whether it plays, handed from one player of it to the next: the preview's, a sheet's, a window's. */
internal class Playing(@Volatile var at: Int = 0, @Volatile var on: Boolean = true) {
    /** The player that has it now, or null. */
    var view: PlayerView? = null
    /** Read from the player that has it, which stops: a clip plays in one place at a time. */
    fun take(): Playing { view?.let { it.note(); it.pause() }; return Playing(at, on) }
}

/**
 * A video or a recording at ADDRESS in the phone's own player, going on from where FROM says once it is READY, as large
 * as fits with its own proportions. It is drawn in its window as anything else is; a VideoView's picture lies behind the window, so zoomed it
 * would show wherever the window is see-through, as above the assistant sheet.
 */
internal class PlayerView(context: Context, address: String, private val from: Playing, ready: () -> Unit, failed: () -> Unit) :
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
    // Paused by going out of sight, not by hand: put away while playing, it plays when it is brought back.
    private var held = false

    init {
        surfaceTextureListener = this
        from.view = this
        player.setAudioAttributes(sounds)
        player.setOnPreparedListener {
            prepared = true
            // Paused, the frame it was paused on is what shows.
            if (from.at > 0 || !from.on) player.seekTo(from.at.toLong(), MediaPlayer.SEEK_CLOSEST)
            if (from.on) start()
            ready()
        }
        player.setOnVideoSizeChangedListener { _, w, h -> shape = w to h; requestLayout() }
        player.setOnBufferingUpdateListener { _, percent -> buffered = percent }
        player.setOnCompletionListener { keepScreenOn = false; audio.abandonAudioFocusRequest(focus) }
        player.setOnErrorListener { _, _, _ -> prepared = false; failed(); true }
        runCatching { player.setDataSource(context, Uri.parse(address)); player.prepareAsync() }.onFailure { failed() }
    }

    /** Keep where it is in FROM; not yet ready, that still says where it was to begin. */
    fun note() {
        if (!prepared || held) return
        from.at = player.currentPosition
        from.on = player.isPlaying
    }

    fun release() {
        note()
        if (from.view === this) from.view = null
        if (heard === this) heard = null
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
        if (visibility == View.VISIBLE) held = false else { note(); held = true; pause() }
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
        held = false
        heard?.takeIf { it !== this }?.pause()
        heard = this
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

    companion object {
        /** The one playing: the preview's clip quiets a sheet's under it. */
        private var heard: PlayerView? = null
    }
}
