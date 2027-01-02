// June's rail under the chat masthead, as the floor has its patrol rail: how many things she is doing now, what she has promised and how many of those
// wait on the user, the tasks she watches as their transport keys, and when she next checks in of
// her own accord (june-page.mjs rail). A click anywhere on it opens her page.
import QtQuick

Item {
  id: rail
  // june-page.mjs rail: { now, promised, you, watching: [{ key, state, mark }], following, more, nextCheck }.
  property var view: ({ now: 0, promised: 0, you: 0, watching: [], following: 0, more: 0, nextCheck: "", lastSaid: "" })
  // The living comic's June shows no time of her own, so it is told here when someone last spoke.
  property bool says: false
  readonly property var badges: ({})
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
    // The least room each way of drawing it needs, with WATCHING whole. Where both times do not fit side by side they
    // stand one over the other as LAST and NEXT, and if it is still tight how many need the user is the count's colour.
    readonly property real least: doing.width + promisedLabel.width + 1 + watchLabel.implicitWidth + spacing * 4
    readonly property real needs: youText.shown ? Math.max(0, youText.x + youText.width - promisedLabel.width) : 0
    readonly property bool stacked: said.wanted && width < least + needs + said.width + spacing + next.width
    readonly property bool tight: needs > 0 && width < least + needs + (stacked ? times.width : next.width + (said.wanted ? said.width + spacing : 0))

    Column {
      id: doing
      spacing: 2
      Label { id: doingLabel; text: "NOW" }
      Words { objectName: "railNow"; x: Math.round((doingLabel.width - width) / 2); role: "title"; text: String(rail.view.now ?? 0); color: (rail.view.now ?? 0) > 0 ? Theme.tone("WORK") : Theme.pageInk }
    }
    Column {
      id: promised
      spacing: 2
      Label { id: promisedLabel; text: "PROMISED" }
      // The count centred under its label; how many wait on the user runs on to its right.
      Item {
        width: Math.max(promisedLabel.width, youText.visible ? youText.x + youText.width : 0)
        height: promisedCount.height
        Words { id: promisedCount; x: Math.round((promisedLabel.width - width) / 2); role: "title"; text: String(rail.view.promised); color: cells.tight ? Theme.accent : Theme.pageInk }
        Words {
          id: youText
          objectName: "railYou"
          readonly property bool shown: rail.view.you > 0
          visible: shown && !cells.tight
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
      width: cells.width - doing.width - promised.width - (cells.stacked ? times.width : next.width) - 1 - cells.spacing * 4 - (said.visible ? said.width + cells.spacing : 0)
      Label { id: watchLabel; objectName: "railWatching"; width: Math.max(0, Math.min(implicitWidth, watch.width)); elide: Text.ElideRight; text: "WATCHING " + rail.view.following }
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
              memory: rail.badges
              slot: String(watched.modelData.key ?? "")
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
      readonly property bool wanted: rail.says && (rail.view.lastSaid ?? "") !== ""
      visible: wanted && !cells.stacked
      spacing: 2
      Label { anchors.right: parent.right; text: "LAST SAID" }
      Words { objectName: "railSaid"; anchors.right: parent.right; role: "number"; font.pixelSize: 13; text: rail.view.lastSaid ?? ""; color: Theme.pageInk }
    }
    Column {
      id: next
      visible: !cells.stacked
      spacing: 2
      Label { anchors.right: parent.right; text: "NEXT CHECK" }
      Words { objectName: "railNext"; anchors.right: parent.right; role: "number"; font.pixelSize: 13; text: rail.view.nextCheck !== "" ? rail.view.nextCheck : "–"; color: Theme.pageInk }
    }
    Grid {
      id: times
      objectName: "railTimes"
      visible: cells.stacked
      anchors.verticalCenter: parent.verticalCenter
      columns: 2
      columnSpacing: 6
      rowSpacing: 4
      verticalItemAlignment: Grid.AlignVCenter
      Label { text: "LAST" }
      Words { id: lastTime; width: Math.max(implicitWidth, nextTime.implicitWidth); horizontalAlignment: Text.AlignRight; role: "number"; font.pixelSize: 13; text: rail.view.lastSaid ?? ""; color: Theme.pageInk }
      Label { text: "NEXT" }
      Words { id: nextTime; width: Math.max(implicitWidth, lastTime.implicitWidth); horizontalAlignment: Text.AlignRight; role: "number"; font.pixelSize: 13; text: rail.view.nextCheck !== "" ? rail.view.nextCheck : "–"; color: Theme.pageInk }
    }
  }

  MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: rail.opened() }
}
