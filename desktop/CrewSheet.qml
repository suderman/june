// The crew sheet, raised from the floor's header: each host with its state, load and the clankers that live there; each
// harness's accounts with the weekly quota left, the one a new session would spend ringed; and every clanker, with
// enlist. A host or a clanker opens its own page over this one (HostDetail, RosterDetail), as the old tabs did.
import QtQuick

Item {
  id: crew
  // agentsView's crew: { title, hosts, accounts, clankers }.
  property var view: ({ title: "", hosts: [], accounts: [], clankers: [] })
  signal close()
  signal host(string name)
  signal clanker(string slug)
  signal enlist()

  function scrollBy(dy) {
    const maxY = Math.max(0, flick.contentHeight - flick.height);
    flick.contentY = Math.max(0, Math.min(maxY, flick.contentY + dy));
  }

  // A level's fill: plenty, some, little; none drawn when unread.
  function levelTone(tone) {
    return tone === "high" ? Theme.keyTone("PROG") : tone === "mid" ? Theme.keyTone("HOLD") : tone === "low" ? Theme.keyTone("TODO") : Theme.muted;
  }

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
    signal clicked()
    height: inner.implicitHeight + 20
    Inked { anchors.fill: parent; edge: Theme.edge; lift: 2; lineWidth: 1.5 }
    Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: card.hot && cardHover.containsMouse; color: Qt.alpha(Theme.surfaceInk, 0.05) }
    MouseArea { id: cardHover; anchors.fill: parent; enabled: card.hot; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; onClicked: card.clicked() }
    Column { id: inner; x: 12; y: 10; width: parent.width - 24; spacing: 7 }
  }

  Item {
    id: head
    width: parent.width; height: 40
    // The sheet's own close button sits above, on its handle row.
    Words { anchors.verticalCenter: parent.verticalCenter; x: 4; role: "masthead"; text: (Theme.consoleLook ? "$ " : "") + "crew"; color: Theme.pageInk }
  }

  Flickable {
    id: flick
    anchors { left: parent.left; right: parent.right; top: head.bottom; bottom: parent.bottom; topMargin: 6 }
    contentHeight: column.implicitHeight + 16
    clip: true
    boundsBehavior: Flickable.StopAtBounds

    Column {
      id: column
      width: parent.width - 4
      spacing: 8

      SectionRule { text: crew.view.title }
      Repeater {
        model: crew.view.hosts ?? []
        delegate: Card {
          id: hostCard
          required property var modelData
          width: column.width
          hot: true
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

      SectionRule { text: "ACCOUNTS · WEEKLY QUOTA LEFT"; visible: (crew.view.accounts ?? []).length > 0 }
      Card {
        visible: (crew.view.accounts ?? []).length > 0
        width: column.width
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
            Row {
              id: bars
              width: parent.width
              spacing: 6
              readonly property real cell: (width - spacing * (harnessRow.modelData.accounts.length - 1)) / Math.max(1, harnessRow.modelData.accounts.length)
              Repeater {
                model: harnessRow.modelData.accounts
                delegate: Column {
                  id: acct
                  required property var modelData
                  width: bars.cell
                  spacing: 3
                  // The next account a session would spend is ringed.
                  Rectangle {
                    width: parent.width; height: 8
                    radius: Theme.consoleLook ? 0 : 2
                    color: Qt.alpha(Theme.surfaceInk, 0.12)
                    border.width: acct.modelData.next ? 1.5 : 0
                    border.color: Theme.pageInk
                    Rectangle {
                      x: parent.border.width; y: parent.border.width
                      width: Math.max(0, (parent.width - 2 * parent.border.width) * Math.max(0, acct.modelData.level) / 100)
                      height: parent.height - 2 * parent.border.width
                      radius: parent.radius
                      color: crew.levelTone(acct.modelData.tone)
                    }
                  }
                  Words {
                    width: parent.width
                    elide: Text.ElideRight
                    role: "number"
                    font.pixelSize: 10
                    text: acct.modelData.label + (acct.modelData.level >= 0 ? " " + acct.modelData.level + "%" : " ?")
                    color: acct.modelData.tone === "low" ? Theme.keyTone("TODO") : Theme.surfaceMuted
                  }
                }
              }
            }
          }
        }
      }
      Words {
        visible: (crew.view.accounts ?? []).length > 0
        width: parent.width
        wrapMode: Text.Wrap
        role: "meta"
        text: "Ringed: the account a new session would use."
        color: Theme.muted
      }

      SectionRule {
        text: "CLANKERS · " + (crew.view.clankers ?? []).length
        PressTab { text: "+ enlist"; small: true; onClicked: crew.enlist() }
      }
      Grid {
        id: grid
        width: parent.width
        columns: width >= 520 ? 6 : 4
        spacing: 6
        readonly property real cell: (width - spacing * (columns - 1)) / columns
        Repeater {
          model: crew.view.clankers ?? []
          delegate: Item {
            id: cell
            required property var modelData
            width: grid.cell; height: 84
            Inked { anchors.fill: parent; edge: cell.modelData.problem ? Theme.keyTone("TODO") : Theme.edge; lift: 1; lineWidth: 1.5 }
            Rectangle { anchors.fill: parent; anchors.margins: 2; radius: 4; visible: cellHover.containsMouse; color: Qt.alpha(Theme.surfaceInk, 0.05) }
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
  }
}
