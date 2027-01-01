// Guards June's desktop Quickshell process against Qt 6.12's QSocketNotifier POLLNVAL spin without
// rebuilding Qt system-wide.
//
// Layer 1 interposes QSocketNotifier::setEnabled(bool) (Qt_6) so cross-thread calls log Qt's usual
// warning and return before Qt mutates d->snenabled. That leaves the notifier enabled until the
// owner thread unregisters it on close/POLLNVAL instead of making later setEnabled(false) a no-op.
//
// Layer 2 wraps QEventDispatcherGlib's "[Qt] GSocketNotifierSource" check callback via GLib's
// g_source_* hooks. If an internal libQt6Core caller ever bypasses PLT interposition and leaves a
// disabled QSocketNotifier registered in the GSource, Layer 2 verifies GPollSocketNotifier's layout
// at runtime, unregisters stale entries before destruction if ~QSocketNotifier() skipped them, and
// on POLLNVAL logs Qt's usual invalid-socket warning once and unregisters the notifier directly
// through QAbstractEventDispatcher::unregisterSocketNotifier().

#include <QAbstractEventDispatcher>
#include <QObject>
#include <QSocketNotifier>
#include <QThread>
#include <QtLogging>

#include <dlfcn.h>
#include <glib.h>
#include <sys/eventfd.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cstring>
#include <memory>
#include <mutex>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace {

using SetEnabledFn = void (*)(QSocketNotifier*, bool);
using SourceNewFn = GSource* (*)(GSourceFuncs*, guint);
using SourceSetNameFn = void (*)(GSource*, const char*);
using SourceAddPollFn = void (*)(GSource*, GPollFD*);
using SourceRemovePollFn = void (*)(GSource*, GPollFD*);

SetEnabledFn realSetEnabled() {
	static SetEnabledFn fn = []() {
		void* sym = dlvsym(RTLD_NEXT, "_ZN15QSocketNotifier10setEnabledEb", "Qt_6");
		if (!sym) sym = dlsym(RTLD_NEXT, "_ZN15QSocketNotifier10setEnabledEb");
		return reinterpret_cast<SetEnabledFn>(sym);
	}();
	return fn;
}

SourceNewFn realSourceNew() {
	static SourceNewFn fn = reinterpret_cast<SourceNewFn>(dlsym(RTLD_NEXT, "g_source_new"));
	return fn;
}

SourceSetNameFn realSourceSetName() {
	static SourceSetNameFn fn =
	    reinterpret_cast<SourceSetNameFn>(dlsym(RTLD_NEXT, "g_source_set_name"));
	return fn;
}

SourceAddPollFn realSourceAddPoll() {
	static SourceAddPollFn fn =
	    reinterpret_cast<SourceAddPollFn>(dlsym(RTLD_NEXT, "g_source_add_poll"));
	return fn;
}

SourceRemovePollFn realSourceRemovePoll() {
	static SourceRemovePollFn fn =
	    reinterpret_cast<SourceRemovePollFn>(dlsym(RTLD_NEXT, "g_source_remove_poll"));
	return fn;
}

struct TrackedSource {
	GSourceFuncs origFuncs {};
	GSourceFuncs wrappedFuncs {};
	std::vector<GPollFD*> pollfds;
};

std::mutex gSourcesMutex;
std::unordered_map<GSource*, std::unique_ptr<TrackedSource>> gTrackedSources;
std::unordered_set<QSocketNotifier*> gWatchedNotifiers;
std::atomic<size_t> gTrackedCount {0};

// 0 = unchecked, 1 = verified GPollSocketNotifier{GPollFD; QSocketNotifier*}, -1 = mismatch
std::atomic<int> gLayoutVerified {0};

thread_local GSource* tlLastSource = nullptr;
thread_local GSourceFuncs tlLastFuncs {};
thread_local bool tlInProbe = false;
thread_local GSource* tlProbeSource = nullptr;
thread_local int tlProbeFd = -1;
thread_local GPollFD* tlProbePollFd = nullptr;

const char* notifierTypeName(QSocketNotifier::Type type) {
	switch (type) {
	case QSocketNotifier::Read: return "Read";
	case QSocketNotifier::Write: return "Write";
	case QSocketNotifier::Exception: return "Exception";
	}
	return "Unknown";
}

QSocketNotifier* notifierFromPollFd(GPollFD* pfd) {
	const auto* objSlot =
	    reinterpret_cast<QSocketNotifier* const*>(reinterpret_cast<const char*>(pfd) + sizeof(GPollFD));
	return *objSlot;
}

bool verifyNotifierLayout(GSource* source) {
	int state = gLayoutVerified.load(std::memory_order_acquire);
	if (state != 0) return state > 0;
	if (tlInProbe) return false;

	if (!QAbstractEventDispatcher::instance()) return false;

	int efd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC);
	if (efd < 0) return false;

	tlInProbe = true;
	tlProbeSource = source;
	tlProbeFd = efd;
	tlProbePollFd = nullptr;

	bool matched = false;
	{
		QSocketNotifier probe(efd, QSocketNotifier::Read);
		if (tlProbePollFd && tlProbePollFd->fd == efd) {
			matched = (notifierFromPollFd(tlProbePollFd) == &probe);
		}
	}

	tlProbeSource = nullptr;
	tlProbeFd = -1;
	tlProbePollFd = nullptr;
	tlInProbe = false;
	close(efd);

	gLayoutVerified.store(matched ? 1 : -1, std::memory_order_release);
	return matched;
}

void ensureDestroyedGuard(GSource* source, GPollFD* pfd) {
	if (tlInProbe || !verifyNotifierLayout(source)) return;
	QSocketNotifier* sn = notifierFromPollFd(pfd);
	if (!sn) return;

	{
		std::lock_guard<std::mutex> lock(gSourcesMutex);
		if (!gWatchedNotifiers.insert(sn).second) return;
	}

	// If an internal libQt6Core cross-thread setEnabled(false) corrupted d->snenabled,
	// ~QSocketNotifier() skips unregisterSocketNotifier(this). Catch QObject::destroyed before sn is
	// freed and unregister it while still on its owner thread.
	QObject::connect(
	    sn,
	    &QObject::destroyed,
	    sn,
	    [sn]() {
		    bool stillRegistered = false;
		    {
			    std::lock_guard<std::mutex> lock(gSourcesMutex);
			    gWatchedNotifiers.erase(sn);
			    for (const auto& [src, entry]: gTrackedSources) {
				    (void)src;
				    for (GPollFD* tracked: entry->pollfds) {
					    if (tracked && notifierFromPollFd(tracked) == sn) {
						    stillRegistered = true;
						    break;
					    }
				    }
				    if (stillRegistered) break;
			    }
		    }
		    if (stillRegistered) {
			    if (auto* ed = QAbstractEventDispatcher::instance()) {
				    ed->unregisterSocketNotifier(sn);
			    }
		    }
	    },
	    Qt::DirectConnection
	);
}

gboolean guardedCheck(GSource* source) {
	gboolean (*origCheck)(GSource*) = nullptr;
	std::vector<GPollFD*> nvalPfds;

	{
		std::lock_guard<std::mutex> lock(gSourcesMutex);
		auto it = gTrackedSources.find(source);
		if (it == gTrackedSources.end()) return FALSE;
		origCheck = it->second->origFuncs.check;
		for (GPollFD* pfd: it->second->pollfds) {
			if (pfd && (pfd->revents & G_IO_NVAL)) {
				nvalPfds.push_back(pfd);
			}
		}
	}

	if (!nvalPfds.empty() && verifyNotifierLayout(source)) {
		if (auto* ed = QAbstractEventDispatcher::instance()) {
			for (GPollFD* pfd: nvalPfds) {
				bool stillTracked = false;
				{
					std::lock_guard<std::mutex> lock(gSourcesMutex);
					auto it = gTrackedSources.find(source);
					if (it != gTrackedSources.end()) {
						auto& pfds = it->second->pollfds;
						stillTracked = std::find(pfds.begin(), pfds.end(), pfd) != pfds.end();
					}
				}
				if (!stillTracked) continue;

				QSocketNotifier* sn = notifierFromPollFd(pfd);
				if (sn && !sn->isEnabled()) {
					qWarning(
					    "QSocketNotifier: Invalid socket %d and type '%s', disabling...",
					    pfd->fd,
					    notifierTypeName(sn->type())
					);
					ed->unregisterSocketNotifier(sn);
				}
			}
		}
	}

	return origCheck ? origCheck(source) : FALSE;
}

void guardedFinalize(GSource* source) {
	std::unique_ptr<TrackedSource> entry;
	{
		std::lock_guard<std::mutex> lock(gSourcesMutex);
		auto it = gTrackedSources.find(source);
		if (it != gTrackedSources.end()) {
			entry = std::move(it->second);
			gTrackedSources.erase(it);
			gTrackedCount.store(gTrackedSources.size(), std::memory_order_release);
		}
	}
	if (entry && entry->origFuncs.finalize) {
		entry->origFuncs.finalize(source);
	}
}

} // namespace

extern "C" {

void _ZN15QSocketNotifier10setEnabledEb(QSocketNotifier* self, bool enable) {
	if (!self) return;
	if (self->socket() < 0 || self->isEnabled() == enable) return;

	if (QThread* owner = self->thread(); owner && owner != QThread::currentThread()) {
		if (QAbstractEventDispatcher::instance(owner)) {
			qWarning("QSocketNotifier: Socket notifiers cannot be enabled or disabled from another thread");
			return;
		}
	}

	if (auto fn = realSetEnabled()) {
		fn(self, enable);
	}
}

GSource* g_source_new(GSourceFuncs* source_funcs, guint struct_size) {
	auto fn = realSourceNew();
	if (!fn) return nullptr;
	GSource* source = fn(source_funcs, struct_size);
	if (source && source_funcs) {
		tlLastSource = source;
		tlLastFuncs = *source_funcs;
	}
	return source;
}

void g_source_set_name(GSource* source, const char* name) {
	if (auto fn = realSourceSetName()) {
		fn(source, name);
	}

	if (source && name && source == tlLastSource
	    && std::strcmp(name, "[Qt] GSocketNotifierSource") == 0)
	{
		tlLastSource = nullptr;
		GSourceFuncs* wrapped = nullptr;
		{
			std::lock_guard<std::mutex> lock(gSourcesMutex);
			if (gTrackedSources.find(source) != gTrackedSources.end()) return;
			auto entry = std::make_unique<TrackedSource>();
			entry->origFuncs = tlLastFuncs;
			entry->wrappedFuncs = tlLastFuncs;
			entry->wrappedFuncs.check = &guardedCheck;
			entry->wrappedFuncs.finalize = &guardedFinalize;
			wrapped = &entry->wrappedFuncs;
			gTrackedSources[source] = std::move(entry);
			gTrackedCount.store(gTrackedSources.size(), std::memory_order_release);
		}
		g_source_set_funcs(source, wrapped);
	}
}

void g_source_add_poll(GSource* source, GPollFD* fd) {
	if (auto fn = realSourceAddPoll()) {
		fn(source, fd);
	}
	if (!source || !fd) return;

	if (tlProbeSource == source && fd->fd == tlProbeFd) {
		tlProbePollFd = fd;
	}

	bool tracked = false;
	if (gTrackedCount.load(std::memory_order_acquire) > 0) {
		std::lock_guard<std::mutex> lock(gSourcesMutex);
		auto it = gTrackedSources.find(source);
		if (it != gTrackedSources.end()) {
			tracked = true;
			auto& pfds = it->second->pollfds;
			if (std::find(pfds.begin(), pfds.end(), fd) == pfds.end()) {
				pfds.push_back(fd);
			}
		}
	}

	if (tracked && !tlInProbe) {
		ensureDestroyedGuard(source, fd);
	}
}

void g_source_remove_poll(GSource* source, GPollFD* fd) {
	if (source && fd && gTrackedCount.load(std::memory_order_acquire) > 0) {
		std::lock_guard<std::mutex> lock(gSourcesMutex);
		auto it = gTrackedSources.find(source);
		if (it != gTrackedSources.end()) {
			auto& pfds = it->second->pollfds;
			pfds.erase(std::remove(pfds.begin(), pfds.end(), fd), pfds.end());
		}
	}
	if (auto fn = realSourceRemovePoll()) {
		fn(source, fd);
	}
}

} // extern "C"
