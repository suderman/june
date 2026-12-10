// The floor's hosts and clankers lenses (AgentsBoard), switched from its head as the desk switches its lenses (Jon,
// 2026-12-10: as a sheet over the floor, each of its buttons showed the same thing). PART "hosts": each host with its
// state, load and the clankers that live there, then each harness's accounts with the weekly quota left, the one a new
// session would spend ringed. PART "clankers": every clanker, with enlist. A host or a clanker opens its own sheet
// (HostDetail, RosterDetail). SELECTED is the keyboard's place ("host:NAME", "clanker:SLUG"); REACHED asks the board
// to bring it into view.
import QtQuick

Column {
  id: crew
  // agentsView's crew: { title, hosts, accounts, clankers }.
  property var view: ({ title: "", hosts: [], accounts: [], clankers: [] })
  property string part: "hosts"
  property string selected: ""
  signal host(string name)
  signal clanker(string slug)
  signal enlist()
  signal reached(var item)
  spacing: 8

  component Meter: Rectangle {
    property real level: 0
    property color fill: Theme.accent
    height: 6; radius: Theme.consoleLook ? 0 : 3
    color: Qt.alpha(Theme.surfaceInk, 0.12)
    Rectangle { width: parent.width * Math.max(0, Math.min(100, parent.level)) / 100; height: parent.height; radius: parent.radius; color: parent.fill }
  }

  component Card: Item {
    id: card
    default property alias body: inner.data
    property bool hot: false
    property bool picked: false
    signal clicked()
    height: inner.implicitHeight + 20
    Inked { anchors.fill: parent; edge: card.picked ? Theme.accent : Theme.edge; lift: 2; lineWidth: card.picked ? 2.5 : 1.5 }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: card.picked || (card.hot && cardHover.containsMouse); color: card.picked ? Qt.alpha(Theme.accent, 0.1) : Qt.alpha(Theme.surfaceInk, 0.05) }
    MouseArea { id: cardHover; anchors.fill: parent; enabled: card.hot; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: card.clicked() }
    Column { id: inner; x: 12; y: 10; width: parent.width - 24; spacing: 7 }
  }

  SectionRule { visible: crew.part === "hosts"; text: crew.view.title }
  Repeater {
    model: crew.part === "hosts" ? crew.view.hosts ?? [] : []
    delegate: Card {
      id: hostCard
      required property var modelData
      width: crew.width
      hot: true
      picked: crew.selected === "host:" + modelData.host
      onPickedChanged: if (picked) crew.reached(hostCard)
      onClicked: crew.host(modelData.host)
      Item {
        width: parent.width; height: hostName.implicitHeight
        Row {
          id: hostHead
          spacing: 8
          Rectangle { anchors.verticalCenter: parent.verticalCenter; width: 8; height: 8; radius: 4; color: hostCard.modelData.ok ? Theme.keyTone("PROG") : Theme.keyTone("HOLD") }
          Words { id: hostName; role: "row"; font.bold: true; text: hostCard.modelData.host }
          Words { anchors.verticalCenter: parent.verticalCenter; role: "number"; text: hostCard.modelData.state; color: Theme.surfaceMuted }
        }
        Words { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; width: Math.min(implicitWidth, parent.width - hostHead.width - 10); horizontalAlignment: Text.AlignRight; elide: Text.ElideRight; role: "number"; text: hostCard.modelData.sessions; color: Theme.surfaceMuted }
      }
      Grid {
        visible: hostCard.modelData.ok && hostCard.modelData.cpu >= 0
        columns: 3; columnSpacing: 8; rowSpacing: 5
        verticalItemAlignment: Grid.AlignVCenter
        Words { width: 30; role: "number"; text: "cpu"; color: Theme.surfaceMuted }
        Meter { width: hostCard.width - 24 - 30 - 92 - 16; level: hostCard.modelData.cpu; fill: Theme.accent }
        Words { width: 92; role: "number"; text: hostCard.modelData.cpu + "%"; color: Theme.surfaceMuted }
        Words { width: 30; role: "number"; text: "mem"; color: Theme.surfaceMuted; visible: hostCard.modelData.memLevel >= 0 }
        Meter { width: hostCard.width - 24 - 30 - 92 - 16; level: hostCard.modelData.memLevel; fill: Theme.accent; visible: hostCard.modelData.memLevel >= 0 }
        Words { width: 92; role: "number"; text: hostCard.modelData.memText; color: Theme.surfaceMuted; visible: hostCard.modelData.memLevel >= 0 }
      }
      Flow {
        visible: hostCard.modelData.crew.length > 0
        width: parent.width; spacing: 6
        Repeater {
          model: hostCard.modelData.crew
          delegate: Rectangle {
            required property var modelData
            height: chip.implicitHeight + 4; width: chip.implicitWidth + 14
            radius: Theme.consoleLook ? 0 : height / 2
            color: "transparent"; border.width: 1; border.color: Theme.rule
            Words { id: chip; anchors.centerIn: parent; role: "number"; text: parent.modelData.name; color: Theme.harnessTone(parent.modelData.harness) }
          }
        }
      }
    }
  }

  SectionRule { text: "ACCOUNTS · WEEKLY QUOTA LEFT"; visible: crew.part === "hosts" && (crew.view.accounts ?? []).length > 0 }
  Card {
    visible: crew.part === "hosts" && (crew.view.accounts ?? []).length > 0
    width: crew.width
    Repeater {
      model: crew.view.accounts ?? []
      delegate: Column {
        id: harnessRow
        required property var modelData
        required property int index
        width: parent.width
        spacing: 5
        Rectangle { visible: harnessRow.index > 0; width: parent.width; height: 1; color: Theme.rule }
        Item {
          width: parent.width; height: harnessName.implicitHeight
          Words { id: harnessName; role: "number"; font.bold: true; text: harnessRow.modelData.harness; color: Theme.harnessTone(harnessRow.modelData.clanker) }
          Words { anchors.right: parent.right; role: "number"; text: harnessRow.modelData.note; color: Theme.surfaceMuted }
        }
        AccountBars { width: parent.width; accounts: harnessRow.modelData.accounts }
      }
    }
  }
  Words {
    visible: crew.part === "hosts" && (crew.view.accounts ?? []).length > 0
    width: parent.width
    wrapMode: Text.Wrap
    role: "meta"
    text: "Ringed: the account a new session would use. The strip under each: its five-hour window used; full, it cools until that resets."
    color: Theme.muted
  }

  SectionRule {
    visible: crew.part === "clankers"
    text: "CLANKERS · " + (crew.view.clankers ?? []).length
    PressTab { text: "+ enlist"; small: true; onClicked: crew.enlist() }
  }
  Grid {
    id: grid
    visible: crew.part === "clankers"
    width: parent.width
    columns: width >= 520 ? 6 : 4
    spacing: 6
    readonly property real cell: (width - spacing * (columns - 1)) / columns
    Repeater {
      model: crew.part === "clankers" ? crew.view.clankers ?? [] : []
      delegate: Item {
        id: cell
        required property var modelData
        readonly property bool picked: crew.selected === "clanker:" + modelData.slug
        onPickedChanged: if (picked) crew.reached(cell)
        width: grid.cell; height: 84
        Inked { anchors.fill: parent; edge: cell.picked ? Theme.accent : cell.modelData.problem ? Theme.keyTone("TODO") : Theme.edge; lift: 1; lineWidth: cell.picked ? 2.5 : 1.5 }
        Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: cell.picked || cellHover.containsMouse; color: cell.picked ? Qt.alpha(Theme.accent, 0.1) : Qt.alpha(Theme.surfaceInk, 0.05) }
        Column {
          anchors.centerIn: parent
          width: parent.width - 6
          spacing: 1
          Clanker { anchors.horizontalCenter: parent.horizontalCenter; size: 34; harness: cell.modelData.harness; mood: cell.modelData.mood; mark: cell.modelData.mood === "alert" ? "!" : ""; markColor: Theme.tone("TODO") }
          Words { width: parent.width; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight; role: "label"; text: cell.modelData.name; color: Theme.pageInk }
          Words { width: parent.width; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight; role: "number"; font.pixelSize: 9; text: cell.modelData.where; color: Theme.surfaceMuted }
        }
        MouseArea { id: cellHover; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: crew.clanker(cell.modelData.slug) }
      }
    }
  }
}
