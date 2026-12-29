// What + offers, as on the phone (Jon, 2026-12-29): the newest screenshot, which holding + takes at once, or files.
HistoryMenu {
  id: menu
  signal screenshot()
  signal files()
  objectName: "attachMenu"
  menuWidth: 200
  startAt: 0
  entries: [{ index: 0, title: "screenshot", detail: "the newest, or hold +" }, { index: 1, title: "files", detail: "pick them" }]
  onChosen: index => { if (index === 0) menu.screenshot(); else menu.files(); }
}
