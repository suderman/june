// m's letters (keys.mjs hintLabels) on everything a click works in view, so no part of June needs a mouse (Jon,
// 2026-12-14). Rather than each page listing its own, the page's items are walked as they are drawn: a MouseArea with the
// pointing hand, a link in words, and an item with hintPress (what its TapHandler does, which cannot be seen from
// outside). One that something drawn later would take the click from, a board under its sheet, has none.

const HAND = 13; // Qt.PointingHandCursor

function meet(a, b) {
	const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
	return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
}
const holds = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
const plain = (s) => String(s).replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, "").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim();

// The words nearest ITEM, for the legend: its own, else the first drawn in it or beside it. A tool drawn as a mark has
// its name in LABEL (TaskTool.qml), since what stands beside it is another tool.
function wordsIn(item, depth) {
	if (!item || item.visible === false) return "";
	if (typeof item.text === "string" && plain(item.text) !== "") return plain(item.text);
	const kids = depth > 0 ? item.children ?? [] : [];
	for (let i = 0; i < kids.length; i++) {
		const t = wordsIn(kids[i], depth - 1);
		if (t !== "") return t;
	}
	return "";
}

// An icon's name, as "deskTool_done" or "taskDetailWatch" has it.
const named = (name) => String(name ?? "").replace(/^(taskDetail|deskTool_|docTool_)/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

// The links drawn in ITEM's words inside VIEW, each once, where it starts: { link, x, y } in TARGET.
function linksOf(item, target, view) {
	const out = [], seen = {};
	const from = item.mapFromItem(target, view.x, view.y);
	for (let y = Math.max(2, from.y + 2); y < Math.min(item.height, from.y + view.h); y += 7)
		for (let x = Math.max(2, from.x + 2); x < Math.min(item.width, from.x + view.w); x += 8) {
			const link = item.linkAt(x, y);
			if (!link || seen[link]) continue;
			seen[link] = true;
			const at = item.mapToItem(target, x, y);
			out.push({ link, x: at.x, y: at.y });
		}
	return out;
}

/**
 * What a click works in ROOT as it shows now, as { kind: "press", label, x, y, press } in TARGET's coordinates, down the
 * page. SKIP is an item left out with all that is in it.
 */
export function clickables(root, target, skip) {
	const found = [], areas = [];
	const walk = (item, clip) => {
		if (!item || item === skip || item.visible === false || item.opacity === 0 || item.mapToItem === undefined) return;
		const at = item.mapToItem(target, 0, 0), to = item.mapToItem(target, item.width, item.height);
		const own = { x: Math.min(at.x, to.x), y: Math.min(at.y, to.y), w: Math.abs(to.x - at.x), h: Math.abs(to.y - at.y) };
		const inner = item.clip === true ? meet(clip, own) : clip;
		if (inner.w <= 0 || inner.h <= 0) return;
		const kids = [];
		for (let i = 0; i < (item.children ?? []).length; i++) kids.push({ item: item.children[i], i });
		kids.sort((a, b) => (a.item.z - b.item.z) || (a.i - b.i));
		for (const k of kids) if (k.item.z < 0) walk(k.item, inner);
		const seen = meet(clip, own);
		const shows = seen.w >= 6 && seen.h >= 6;
		const isArea = item.containsMouse !== undefined && item.pressedButtons !== undefined;
		if (shows && isArea && item.enabled && item.acceptedButtons !== 0) {
			areas.push({ rect: seen, n: areas.length });
			if (item.cursorShape === HAND) found.push({ rect: seen, over: areas.length, label: plain(item.label ?? "") || wordsIn(item.parent, 4) || named(item.parent?.objectName), press: () => item.clicked(null) });
		}
		if (shows && typeof item.hintPress === "function" && item.enabled) found.push({ rect: seen, over: areas.length, label: wordsIn(item, 4), press: () => item.hintPress() });
		if (shows && typeof item.linkAt === "function" && /<a\s/i.test(String(item.text ?? "")))
			for (const l of linksOf(item, target, seen)) found.push({ rect: { x: l.x, y: l.y - 4, w: 8, h: 8 }, over: areas.length, label: l.link, press: () => item.linkActivated(l.link) });
		for (const k of kids) if (k.item.z >= 0) walk(k.item, inner);
	};
	const at = root.mapToItem(target, 0, 0);
	walk(root, meet({ x: at.x, y: at.y, w: root.width, h: root.height }, { x: 0, y: 0, w: target.width, h: target.height }));
	const free = (f) => [0.5, 0.06, 0.94].some((share) => {
		const x = f.rect.x + f.rect.w * share, y = f.rect.y + f.rect.h / 2;
		return !areas.some((a) => a.n >= f.over && holds(a.rect, x, y));
	});
	return found.filter(free)
		.map((f) => ({ kind: "press", label: f.label, x: f.rect.x, y: f.rect.y, press: f.press }))
		.sort((a, b) => (Math.abs(a.y - b.y) > 6 ? a.y - b.y : a.x - b.x));
}
