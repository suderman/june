// June's rail under the chat masthead, as the floor has its patrol rail: what she has promised and how many of those
// wait on the user, the tasks she watches as their transport keys, and when she next looks of
// her own accord (june-page.mjs rail). A click anywhere on it opens her page.
import QtQuick

Item {
  id: rail
  // june-page.mjs rail: { promised, you, watching: [{ key, state, mark }], following, more, nextLook }.
  property var view: ({ promised: 0, you: 0, watching: [], following: 0, more: 0, nextLook: "" })
  signal opened()
  implicitHeight: 58

  Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 2; color: Theme.rule }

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
      Label { text: "PROMISED" }
      Row {
        spacing: 6
        Words { role: "title"; text: String(rail.view.promised); color: Theme.pageInk }
        Words {
          objectName: "railYou"
          visible: rail.view.you > 0
          anchors.baseline: parent.children[0].baseline
          role: "meta"
          text: rail.view.you + (rail.view.you === 1 ? " waits on you" : " wait on you")
          color: Theme.accent
        }
      }
    }
    Rectangle { width: 1; height: 34; anchors.verticalCenter: parent.verticalCenter; color: Theme.rule; opacity: 0.5 }
    Column {
      spacing: 2
      width: cells.width - promised.width - next.width - 1 - cells.spacing * 3
      Label { text: "WATCHING " + rail.view.following }
      Row {
        height: 30
        spacing: 3
        Words { visible: rail.view.following === 0; anchors.verticalCenter: parent.verticalCenter; role: "meta"; text: "nothing"; color: Theme.muted }
        Repeater {
          model: rail.view.watching
          // Each watched task by its transport key, as her page lists them; one waiting on the user carries a "?".
          delegate: Item {
            id: watched
            required property var modelData
            width: 26; height: 30
            StateKey {
              anchors.verticalCenter: parent.verticalCenter
              size: 22
              orgState: watched.modelData.state ?? ""
            }
            Rectangle {
              visible: (watched.modelData.mark ?? "") !== ""
              x: 13; y: -1
              width: 15; height: 15; radius: Theme.consoleLook ? 0 : 7.5
              color: Theme.accent
              border.width: Theme.consoleLook ? 0 : 1.5; border.color: Theme.paper
              Words { anchors.centerIn: parent; role: "number"; font.pixelSize: 9; font.weight: Font.Bold; text: watched.modelData.mark ?? ""; color: Theme.paper }
            }
          }
        }
        Words { visible: rail.view.more > 0; anchors.verticalCenter: parent.verticalCenter; leftPadding: 4; role: "number"; text: "+" + rail.view.more; color: Theme.muted }
      }
    }
    Column {
      id: next
      spacing: 2
      Label { anchors.right: parent.right; text: "NEXT LOOK" }
      Words { objectName: "railNext"; anchors.right: parent.right; role: "number"; font.pixelSize: 13; text: rail.view.nextLook !== "" ? rail.view.nextLook : "–"; color: Theme.pageInk }
    }
  }

  MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: rail.opened() }
}
