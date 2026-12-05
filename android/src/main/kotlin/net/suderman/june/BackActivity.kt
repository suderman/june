package net.suderman.june

import android.app.Activity
import android.app.ActivityManager
import android.os.Bundle

/**
 * june://back from another app brings June back as she was left: no view is chosen and nothing opens. Emacs sends it
 * from June's own frame (june-leave in org/links/june-links.el), so going back to June does not pass through Emacs's
 * first window, which Emacs puts between them each time it opens a link. June's own task is moved to the front, so
 * the page she showed stays; a launch intent would start her afresh on chat when that task began some other way,
 * such as from a reminder. Only when she has no task is she started. It shows nothing of its own, in a task of its own.
 */
class BackActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val june = getSystemService(ActivityManager::class.java).appTasks.firstOrNull { task ->
            task.taskInfo?.baseActivity?.className == ConversationActivity::class.java.name
        }
        if (june != null) june.moveToFront()
        else packageManager.getLaunchIntentForPackage(packageName)?.let(::startActivity)
        finish()
    }
}
