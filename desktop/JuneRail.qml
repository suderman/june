// June's rail under the chat masthead, as the floor has its patrol rail: what she has promised and how many of those
// wait on the user, the tasks she watches as their transport keys, and when she next checks in of
// her own accord (june-page.mjs rail). A click anywhere on it opens her page.
import QtQuick

Item {
  id: rail
  // june-page.mjs rail: { promised, you, watching: [{ key, state, mark }], following, more, nextCheck }.
  property var view: ({ promised: 0, you: 0, watching: [], following: 0, more: 0, nextCheck: "", lastSaid: "" })
  // The living comic's June shows no time of her own, so it is told here when someone last spoke.
  property bool says: false
  signal opened()
  implicitHeight: Theme.railHeight

  Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: Theme.consoleStyle ? 1 : 2; color: Theme.consoleStyle ? Theme.edge : Theme.rule }

  component Label: Words { role: "label"; color: Theme.muted }

  Row {
    id: cells
    anchors.left: parent.left
    anchors.right: parent.right
    anchors.verticalCenter: parent.verticalCenter
    anchors.verticalCenterOffset: -1
    spacing: 12

    Column {
      id: promised
      spacing: 2
      Label { id: promisedLabel; text: "PROMISED" }
      // The count centred under its label; how many wait on the user runs on to its right.
      Item {
        width: Math.max(promisedLabel.width, youText.visible ? youText.x + youText.width : 0)
        height: promisedCount.height
        Words { id: promisedCount; x: Math.round((promisedLabel.width - width) / 2); role: "title"; text: String(rail.view.promised); color: Theme.pageInk }
        Words {
          id: youText
          objectName: "railYou"
          visible: rail.view.you > 0
          x: promisedCount.x + promisedCount.width + 6
          anchors.baseline: promisedCount.baseline
          role: "meta"
          text: rail.view.you + (rail.view.you === 1 ? " needs you" : " need you")
          color: Theme.accent
        }
      }
    }
    Rectangle { width: 1; height: 34; anchors.verticalCenter: parent.verticalCenter; color: Theme.rule; opacity: 0.5 }
    Column {
      id: watch
      spacing: 2
      // As many keys as there is room for, and the rest counted: her column is narrow on a portrait screen.
      readonly property int fits: {
        const all = rail.view.watching.length;
        const most = room => Math.max(0, Math.floor((room + 3) / 29));
        return rail.view.more === 0 && most(width) >= all ? all : Math.min(all, most(width - 30));
      }
      width: cells.width - promised.width - next.width - 1 - cells.spacing * 3 - (said.visible ? said.width + cells.spacing : 0)
      Label { text: "WATCHING " + rail.view.following }
      Row {
        height: 30
        spacing: 3
        Words { visible: rail.view.following === 0; anchors.verticalCenter: parent.verticalCenter; role: "meta"; text: "nothing"; color: Theme.muted }
        Repeater {
          model: rail.view.watching.slice(0, watch.fits)
          // Each watched task by its transport key, as her page lists them; one waiting on the user carries a "?".
          delegate: Item {
            id: watched
            required property var modelData
            width: 26; height: 30
            StateKey {
              anchors.verticalCenter: parent.verticalCenter
              size: 22
              orgState: watched.modelData.state ?? ""
              working: watched.modelData.mood === "work"
            }
            Badge {
              visible: (watched.modelData.mark ?? "") !== ""
              x: 13; y: -1
              size: 15
              fill: Theme.accent
              text: watched.modelData.mark ?? ""
            }
          }
        }
        Words { readonly property int more: rail.view.more + rail.view.watching.length - watch.fits; visible: more > 0; anchors.verticalCenter: parent.verticalCenter; leftPadding: 4; role: "number"; text: "+" + more; color: Theme.muted }
      }
    }
    Column {
      id: said
      visible: rail.says && (rail.view.lastSaid ?? "") !== ""
      spacing: 2
      Label { anchors.right: parent.right; text: "LAST SAID" }
      Words { objectName: "railSaid"; anchors.right: parent.right; role: "number"; font.pixelSize: 13; text: rail.view.lastSaid ?? ""; color: Theme.pageInk }
    }
    Column {
      id: next
      spacing: 2
      Label { anchors.right: parent.right; text: "NEXT CHECK" }
      Words { objectName: "railNext"; anchors.right: parent.right; role: "number"; font.pixelSize: 13; text: rail.view.nextCheck !== "" ? rail.view.nextCheck : "–"; color: Theme.pageInk }
    }
  }

  MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: rail.opened() }
}
