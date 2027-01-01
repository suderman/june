// The floor's crew (clankers) and capacity (accounts, weekly quotas, hosts) lenses (AgentsBoard), beside activity in its
// head. A host or a clanker opens its own sheet (HostDetail, ClankerDetail). SELECTED is the keyboard's place
// ("host:NAME", "clanker:SLUG"); REACHED asks the board to bring it into view.
import QtQuick

Column {
  id: crew
  // A host's cpu, memory, gpu and vram meters by how full they are (board.mjs loadTone): green, then yellow, red near full.
  function loadColor(tone) { return tone === "full" ? Theme.keyTone("TODO") : tone === "busy" ? Theme.keyTone("HOLD") : Theme.keyTone("WORK"); }
  // Which floor lens to render: "crew" (clankers) or "capacity" (accounts and hosts).
  property string lens: "crew"
  // agentsView's crew: { title, hosts, accounts, clankers }.
  property var view: ({ title: "", hosts: [], accounts: [], clankers: [] })
  property string selected: ""
  signal host(string name)
  signal clanker(string slug)
  signal build()
  signal clone(string slug)
  // An account's bar clicked: a session of HARNESS on that ACCOUNT, its host and folder asked next (AgentsBoard).
  signal account(string harness, var account)
  signal reached(var item)
  spacing: 8

  component Meter: Rectangle {
    property real level: 0
    property color fill: Theme.accent
    height: 6; radius: Theme.consoleStyle ? 0 : 3
    color: Qt.alpha(Theme.surfaceInk, 0.12)
    Rectangle { width: parent.width * Math.max(0, Math.min(100, parent.level)) / 100; height: parent.height; radius: parent.radius; color: parent.fill }
  }

  component MeterRow: Row {
    id: meterRow
    property string label: ""
    property real level: -1
    property string valueText: ""
    property string tone: ""
    visible: level >= 0
    spacing: 8
    Words { objectName: "meterLabel"; width: 36; anchors.verticalCenter: parent.verticalCenter; role: "number"; text: meterRow.label; color: Theme.surfaceMuted }
    Meter { width: Math.max(0, meterRow.width - 36 - 96 - 16); anchors.verticalCenter: parent.verticalCenter; level: meterRow.level; fill: crew.loadColor(meterRow.tone) }
    Words { objectName: "meterValue"; width: 96; anchors.verticalCenter: parent.verticalCenter; horizontalAlignment: Text.AlignRight; role: "number"; text: meterRow.valueText; color: Theme.surfaceMuted }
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

  SectionRule {
    visible: crew.lens === "crew"
    text: "CLANKERS · " + (crew.view.clankers ?? []).length
    PressTab { text: "+ new"; small: true; onClicked: crew.build() }
  }
  Words {
    visible: crew.lens === "crew" && (crew.view.clankers ?? []).length === 0
    width: parent.width
    role: "lettering"
    text: "No clankers yet."
    color: Theme.muted
  }
  Grid {
    id: grid
    visible: crew.lens === "crew" && (crew.view.clankers ?? []).length > 0
    width: parent.width
    columns: width >= 520 ? 6 : 4
    spacing: 6
    readonly property real cell: (width - spacing * (columns - 1)) / columns
    Repeater {
      model: crew.lens === "crew" ? (crew.view.clankers ?? []) : []
      delegate: ClankerTile {
        id: tileCell
        required property var modelData
        clanker: modelData
        width: grid.cell
        picked: crew.selected === "clanker:" + modelData.slug
        onPickedChanged: if (picked) crew.reached(tileCell)
        onClicked: crew.clanker(modelData.slug)
        onClone: crew.clone(modelData.slug)
      }
    }
  }

  SectionRule { text: "ACCOUNTS · WEEKLY QUOTA LEFT"; visible: crew.lens === "capacity" && (crew.view.accounts ?? []).length > 0 }
  Card {
    visible: crew.lens === "capacity" && (crew.view.accounts ?? []).length > 0
    width: crew.width
    Repeater {
      // A harness that spends another's accounts (board.mjs crewView repeats) is that one's row again: left out.
      model: crew.lens === "capacity" ? (crew.view.accounts ?? []).filter(r => !r.repeats) : []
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
          Words { objectName: "accountsNote"; anchors.right: parent.right; width: Math.min(implicitWidth, parent.width - harnessName.width - 10); horizontalAlignment: Text.AlignRight; elide: Text.ElideRight; role: "number"; text: harnessRow.modelData.note; color: Theme.surfaceMuted }
        }
        AccountBars { width: parent.width; accounts: harnessRow.modelData.accounts; pickable: true; onPicked: a => crew.account(harnessRow.modelData.harness, a) }
      }
    }
  }
  Words {
    visible: crew.lens === "capacity" && (crew.view.accounts ?? []).length > 0
    width: parent.width
    wrapMode: Text.Wrap
    role: "meta"
    text: "Ringed: the account a new session would use. The strip under each: its five-hour window used; full, it cools until that resets. Click an account to start a session on it."
    color: Theme.muted
  }

  SectionRule { visible: crew.lens === "capacity" && (crew.view.hosts ?? []).length > 0; text: crew.view.title }
  Repeater {
    model: crew.lens === "capacity" ? (crew.view.hosts ?? []) : []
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
          Rectangle { anchors.verticalCenter: parent.verticalCenter; width: 8; height: 8; radius: 4; color: hostCard.modelData.ok ? Theme.keyTone("WORK") : Theme.keyTone("HOLD") }
          Words { id: hostName; role: "row"; font.bold: true; text: hostCard.modelData.host }
          Words { anchors.verticalCenter: parent.verticalCenter; role: "number"; text: hostCard.modelData.state; color: Theme.surfaceMuted }
        }
        Words { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; width: Math.min(implicitWidth, parent.width - hostHead.width - 10); horizontalAlignment: Text.AlignRight; elide: Text.ElideRight; role: "number"; text: hostCard.modelData.sessions; color: Theme.surfaceMuted }
      }
      Column {
        id: hostMeters
        width: parent.width
        spacing: 5
        readonly property real cpuVal: typeof hostCard.modelData.cpu === "number" ? hostCard.modelData.cpu : -1
        readonly property real memVal: typeof hostCard.modelData.memLevel === "number" ? hostCard.modelData.memLevel : -1
        readonly property real gpuVal: typeof hostCard.modelData.gpu === "number" ? hostCard.modelData.gpu : -1
        readonly property real vramVal: typeof hostCard.modelData.vramLevel === "number" ? hostCard.modelData.vramLevel : -1
        visible: hostCard.modelData.ok && (cpuVal >= 0 || memVal >= 0 || gpuVal >= 0 || vramVal >= 0)
        MeterRow { width: hostMeters.width; label: "cpu"; level: hostMeters.cpuVal; valueText: hostMeters.cpuVal + "%"; tone: hostCard.modelData.cpuTone ?? "" }
        MeterRow { width: hostMeters.width; label: "mem"; level: hostMeters.memVal; valueText: hostCard.modelData.memText ?? ""; tone: hostCard.modelData.memTone ?? "" }
        MeterRow { width: hostMeters.width; label: "gpu"; level: hostMeters.gpuVal; valueText: hostMeters.gpuVal + "%"; tone: hostCard.modelData.gpuTone ?? "" }
        MeterRow { width: hostMeters.width; label: "vram"; level: hostMeters.vramVal; valueText: hostCard.modelData.vramText ?? ""; tone: hostCard.modelData.vramTone ?? "" }
      }
      Flow {
        visible: hostCard.modelData.crew.length > 0
        width: parent.width; spacing: 6
        Repeater {
          model: hostCard.modelData.crew
          delegate: Rectangle {
            required property var modelData
            height: chip.implicitHeight + 4; width: chip.implicitWidth + 14
            radius: Theme.consoleStyle ? 0 : height / 2
            color: "transparent"; border.width: 1; border.color: Theme.rule
            Words { id: chip; anchors.centerIn: parent; role: "number"; text: parent.modelData.name; color: Theme.harnessTone(parent.modelData.harness) }
          }
        }
      }
    }
  }

  readonly property var fleet: lens === "capacity" ? view.fleet : null
  SectionRule { visible: !!crew.fleet; text: crew.fleet?.title ?? "" }
  Card {
    visible: !!crew.fleet
    width: crew.width
    Row {
      width: parent.width
      Words { width: parent.width * 0.23; role: "meta"; color: Theme.surfaceMuted; text: "Host" }
      Words { width: parent.width * 0.77 - uptimeHeader.width; role: "meta"; color: Theme.surfaceMuted; text: "Tailnet" }
      Words { id: uptimeHeader; role: "meta"; color: Theme.surfaceMuted; text: "Uptime" }
    }
    Repeater {
      model: crew.fleet?.rows ?? []
      delegate: Row {
        id: machine
        required property var modelData
        width: parent.width
        Words { objectName: "fleetHost"; width: parent.width * 0.23 - 4; role: "row"; font.bold: true; wrapMode: Text.Wrap; text: machine.modelData.host }
        Item { width: 4; height: 1 }
        Rectangle { anchors.verticalCenter: parent.verticalCenter; width: 8; height: 8; radius: 4; color: machine.modelData.online ? Theme.keyTone("WORK") : Theme.surfaceMuted }
        Item { width: 6; height: 1 }
        Words { objectName: "presence"; width: parent.width * 0.77 - 20 - duration.width; role: "number"; wrapMode: Text.Wrap; text: machine.modelData.presence }
        Item { width: 6; height: 1 }
        Words { id: duration; role: "number"; text: machine.modelData.uptime }
      }
    }
  }

  readonly property var services: lens === "capacity" ? (view.services ?? []) : []
  SectionRule { visible: crew.services.length > 0; text: "SERVICES" }
  Card {
    visible: crew.services.length > 0
    width: crew.width
    Repeater {
      model: crew.services
      delegate: Column {
        id: service
        required property int index
        required property var modelData
        width: parent.width
        Rectangle { visible: service.index > 0; width: parent.width; height: 1; color: Theme.rule }
        Item { visible: service.index > 0; width: 1; height: 6 }
        Row {
          width: parent.width
          spacing: 8
          Rectangle {
            anchors.verticalCenter: parent.verticalCenter
            width: 8; height: 8; radius: 4
            color: ({ healthy: Theme.keyTone("WORK"), down: Theme.keyTone("TODO"), degraded: Theme.keyTone("HOLD") })[service.modelData.status] ?? Theme.surfaceMuted
          }
          Words { objectName: "serviceName"; width: parent.width - 32 - stateLabel.width - ageLabel.width; role: "row"; font.bold: true; wrapMode: Text.Wrap; text: service.modelData.name }
          Words { id: stateLabel; anchors.verticalCenter: parent.verticalCenter; role: "number"; font.bold: true; text: service.modelData.status }
          Words { id: ageLabel; anchors.verticalCenter: parent.verticalCenter; role: "number"; color: Theme.surfaceMuted; text: service.modelData.age }
        }
        Words { objectName: "serviceDetail"; x: 16; width: parent.width - 16; role: "meta"; wrapMode: Text.Wrap; color: Theme.surfaceMuted; text: service.modelData.detail }
      }
    }
  }
}
