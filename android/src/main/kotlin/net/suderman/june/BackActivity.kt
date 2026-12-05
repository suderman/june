package net.suderman.june

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * june://back from another app brings June back as she was left, as her launcher icon does: no view is chosen and
 * nothing opens. Emacs sends it from June's own frame (june-leave in org/links/june-links.el), so going back to June
 * does not pass through Emacs's first window, which Emacs puts between them each time it opens a link. It shows
 * nothing of its own.
 */
class BackActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        packageManager.getLaunchIntentForPackage(packageName)
            ?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
            ?.let(::startActivity)
        finish()
    }
}
