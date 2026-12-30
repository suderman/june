// One graphic of Workshop Radio, held up in a picture's place (src/radio-desk.ts Show): a clock with the time that is coming, a running order,
// a letter, a fuel gauge, the sky, one large number, or a note pinned up. It draws what the words say, and fills in as it comes up.
import QtQuick
import QtQuick.Shapes

Rectangle {
  id: board
  required property var card
  property var clankers: null
  property real time: 0
  property bool moves: true
  // It has the stage, and fills in.
  property bool up: true
  readonly property var art: card.show ?? ({ look: "" })
  readonly property var tone: card.tone ?? ({ ground: "#53b1e6", deep: "#1d4f91", pop: "#ffc93c" })
  property real grown: 0
  readonly property bool lit: up && art.look !== ""
  function fill() { if (!lit) return; if (moves) grow.restart(); else grown = 1; }
  onLitChanged: fill()
  Component.onCompleted: fill()
  NumberAnimation { id: grow; target: board; property: "grown"; from: 0; to: 1; duration: 1100 }
  /** How far something has come that sets off at FROM of the whole and takes FOR of it, with a little spring. */
  function part(from, takes) { const x = Math.max(0, Math.min(1, (grown - from) / takes)); return x >= 1 ? 1 : 1 + 2.4 * Math.pow(x - 1, 3) + 1.4 * Math.pow(x - 1, 2); }
  readonly property color ink: Theme.surfaceInk
  implicitWidth: 620
  implicitHeight: (face.item?.implicitHeight ?? 244) + 56
  radius: 6
  color: Theme.surface
  border.color: Theme.neon ? Theme.edge : Theme.ink; border.width: 4

  // Made smaller where it would not fit its width.
  component Big: Text { textFormat: Text.PlainText; font.family: Theme.display; color: board.ink; fontSizeMode: Text.HorizontalFit; minimumPixelSize: 30; verticalAlignment: Text.AlignVCenter }
  component Words: Text { textFormat: Text.PlainText; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 30; color: board.ink; wrapMode: Text.Wrap; elide: Text.ElideRight; maximumLineCount: 3; lineHeight: 0.96 }
  component Ring: Shape {
    id: ring
    property real from: 0
    property real sweep: 360
    property color line
    property real thick: 20
    anchors.fill: parent
    preferredRendererType: Shape.CurveRenderer
    ShapePath { strokeColor: ring.line; strokeWidth: ring.thick; fillColor: "transparent"; capStyle: ShapePath.FlatCap; PathAngleArc { centerX: ring.width / 2; centerY: ring.height / 2; radiusX: ring.width / 2 - ring.thick / 2; radiusY: radiusX; startAngle: ring.from; sweepAngle: ring.sweep } }
  }
  // A rubber stamp, struck as the last thing.
  component Stamp: Rectangle {
    property string says: ""
    property color of: "#c2281d"
    width: stamped.implicitWidth + 24; height: stamped.implicitHeight + 10
    color: "transparent"; border.color: of; border.width: 4; radius: 4
    rotation: -8
    readonly property real struck: board.part(0.62, 0.2)
    scale: 2 - struck; opacity: Math.max(0, Math.min(0.92, struck * 1.2))
    Text { id: stamped; anchors.centerIn: parent; text: parent.says; font.family: Theme.display; font.pixelSize: 24; color: parent.of }
  }

  Loader {
    id: face
    x: 32; y: 28; width: parent.width - 64
    sourceComponent: ({ clock: clock, list: list, letter: letter, gauge: gauge, sky: sky, count: count, note: note })[board.art.look] ?? null
  }

  Component {
    id: clock
    Row {
      id: hours
      spacing: 30
      // As it is said, which where this screen is may be another hour.
      readonly property string time: board.art.time ?? Qt.formatTime(new Date(board.art.at ?? 0), "h:mm")
      readonly property var then: time.split(":").map(Number)
      // Minutes from now, as it stands while it is up.
      property real minutes: 0
      function tick() { minutes = Math.round(((board.art.at ?? 0) - Date.now()) / 60000); }
      Component.onCompleted: tick()
      Timer { interval: 5000; repeat: true; running: board.up; onTriggered: hours.tick() }
      Item {
        id: dial
        width: 236; height: 236
        Rectangle { anchors.fill: parent; radius: width / 2; color: "#fffcf5"; border.color: "#1b1a1f"; border.width: 7 }
        // From now until then, where that is less than an hour.
        Shape {
          visible: hours.minutes > 0 && hours.minutes < 60
          anchors.fill: parent; preferredRendererType: Shape.CurveRenderer
          ShapePath {
            strokeWidth: -1; fillColor: board.tone.ground; startX: 118; startY: 118
            PathAngleArc { moveToStart: false; centerX: 118; centerY: 118; radiusX: 100; radiusY: 100; startAngle: hours.then[1] * 6 - 90 - hours.minutes * 6; sweepAngle: hours.minutes * 6 * Math.max(0.01, board.part(0.1, 0.6)) }
            PathLine { x: 118; y: 118 }
          }
        }
        Repeater { model: 12; delegate: Item { required property int index; anchors.fill: parent; rotation: index * 30; Rectangle { anchors.horizontalCenter: parent.horizontalCenter; y: 15; width: index % 3 ? 5 : 9; height: index % 3 ? 13 : 23; color: "#1b1a1f" } } }
        Item { anchors.fill: parent; rotation: (hours.then[0] % 12 + hours.then[1] / 60) * 30 * board.part(0, 0.7); Rectangle { anchors.horizontalCenter: parent.horizontalCenter; y: 62; width: 13; height: 66; radius: 5; color: "#1b1a1f" } }
        Item { anchors.fill: parent; rotation: hours.then[1] * 6 * board.part(0, 0.7); Rectangle { anchors.horizontalCenter: parent.horizontalCenter; y: 30; width: 9; height: 98; radius: 4; color: "#1b1a1f" } }
        Rectangle { anchors.centerIn: parent; width: 25; height: 25; radius: 13; color: board.tone.pop; border.color: "#1b1a1f"; border.width: 4 }
      }
      Column {
        width: parent.width - 266; spacing: 8
        anchors.verticalCenter: parent.verticalCenter
        Big { width: parent.width; text: hours.time; font.pixelSize: 88; height: 100 }
        Rectangle {
          visible: soon.text !== ""
          width: soon.implicitWidth + 22; height: soon.implicitHeight + 8; color: board.tone.ground; border.color: "#1b1a1f"; border.width: 3
          scale: board.part(0.4, 0.3); transformOrigin: Item.Left
          Text { id: soon; anchors.centerIn: parent; text: hours.minutes > 0 && hours.minutes < 90 ? "in " + hours.minutes + " min" : hours.minutes < 0 ? "since then" : ""; font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: 24; color: "#1b1a1f" }
        }
        Words { width: parent.width; text: board.art.what ?? ""; font.pixelSize: 32 }
      }
    }
  }
  Component {
    id: list
    Column {
      spacing: 10
      readonly property var rows: board.art.rows ?? []
      readonly property bool timed: rows.some(r => r.when !== "")
      Repeater {
        model: parent.rows
        delegate: Row {
          id: entry
          required property var modelData
          required property int index
          spacing: 16
          readonly property real come: board.part(0.06 + index * 0.13, 0.34)
          opacity: Math.min(1, come * 1.6)
          transform: Translate { x: (1 - entry.come) * -90 }
          Rectangle {
            visible: parent.parent.timed
            width: 122; height: Math.max(56, what.height)
            color: entry.index === 0 ? board.tone.deep : board.tone.ground; border.color: "#1b1a1f"; border.width: 3
            Text { anchors.centerIn: parent; width: parent.width - 10; horizontalAlignment: Text.AlignHCenter; elide: Text.ElideRight; text: entry.modelData.when !== "" ? entry.modelData.when : "all day"; textFormat: Text.PlainText; font.family: Theme.display; font.pixelSize: text.length > 5 ? 19 : 25; color: entry.index === 0 ? "#fffcf5" : "#1b1a1f" }
          }
          Words { id: what; anchors.verticalCenter: parent.verticalCenter; width: 556 - (entry.parent.timed ? 138 : 0); text: entry.modelData.what; maximumLineCount: 2; font.pixelSize: 27 }
        }
      }
      Words { visible: (board.art.more ?? 0) > 0; x: parent.timed ? 138 : 0; text: "and " + (board.art.more ?? 0) + " more"; font.pixelSize: 22; color: Theme.surfaceMuted }
    }
  }
  Component {
    id: letter
    Item {
      implicitHeight: 278
      Rectangle {
        id: envelope
        width: parent.width; height: 274
        color: "#fff6df"; border.color: "#1b1a1f"; border.width: 4; radius: 4
        // Airmail's stripes, along its foot.
        Row { x: 4; anchors { bottom: parent.bottom; bottomMargin: 4 } clip: true; width: parent.width - 8; height: 17; Repeater { model: 16; delegate: Rectangle { required property int index; width: 36; height: 17; color: index % 2 ? "#fff6df" : index % 4 ? board.tone.deep : board.tone.ground; transform: Matrix4x4 { matrix: Qt.matrix4x4(1, -0.6, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1) } } } }
        // Its flap, folding down as it lands.
        Shape {
          x: 4; y: 4; width: parent.width - 8; height: 120; preferredRendererType: Shape.CurveRenderer
          ShapePath { fillColor: "transparent"; strokeColor: "#661b1a1f"; strokeWidth: 3; startX: 0; startY: 0; PathLine { x: 274; y: 104 * board.part(0, 0.4) } PathLine { x: 548; y: 0 } }
        }
        Rectangle {
          id: seal
          anchors { right: parent.right; rightMargin: 26; top: parent.top; topMargin: 24 }
          width: 104; height: 116; rotation: 4; color: board.tone.ground; border.color: "#fffcf5"; border.width: 7
          scale: board.part(0.3, 0.25)
          StageDots { anchors { fill: parent; margins: 7 } ink: board.tone.deep; pitch: 11; opacity: 0.8 }
          Rectangle { anchors { fill: parent; margins: -2 } color: "transparent"; border.color: "#1b1a1f"; border.width: 2 }
          Text { anchors.centerIn: parent; text: (board.art.by ?? "").replace(/^(on|by) /, "").replace(/^in a message$/, "post"); font.family: Theme.display; font.pixelSize: text.length > 6 ? 16 : 21; color: "#1b1a1f"; rotation: -8 }
        }
        Column {
          x: 34; y: 92; width: parent.width - 190; spacing: 2
          Text { text: "From"; font.family: Theme.lettering; font.pixelSize: 23; color: "#5b5560" }
          Text { width: parent.width; text: board.art.from ?? ""; textFormat: Text.PlainText; wrapMode: Text.Wrap; maximumLineCount: 2; elide: Text.ElideRight; font.family: Theme.lettering; font.weight: Font.Bold; font.pixelSize: text.length > 18 ? 34 : 48; color: "#1b1a1f" }
        }
        Stamp { anchors { right: parent.right; rightMargin: 30; bottom: parent.bottom; bottomMargin: 40 } says: board.art.late ? "Still waiting" : board.since(board.art.at) }
      }
    }
  }
  function since(at) { const m = Math.max(1, Math.round((Date.now() - (at ?? Date.now())) / 60000)); return m < 90 ? "Waiting " + m + " min" : m < 36 * 60 ? "Waiting " + Math.round(m / 60) + " h" : "Waiting " + Math.round(m / 1440) + " days"; }
  Component {
    id: gauge
    Item {
      implicitHeight: 216
      readonly property real value: Math.max(0, Math.min(100, board.art.value ?? 0))
      // What there is too little of is red when low, what there is too much of when high.
      readonly property bool lasts: board.art.left === true
      Item {
        id: meter
        width: 340; height: 340
        Ring { from: 180; sweep: 180; line: "#1b1a1f"; thick: 58 }
        Item { anchors { fill: parent; margins: 6 } Ring { from: 181; sweep: 53; line: parent.parent.parent.lasts ? "#e5352b" : "#5dbb63"; thick: 46 } Ring { from: 235; sweep: 70; line: "#ffc93c"; thick: 46 } Ring { from: 306; sweep: 53; line: parent.parent.parent.lasts ? "#5dbb63" : "#e5352b"; thick: 46 } }
        Item {
          anchors.centerIn: parent; width: 2; height: 2
          // It overshoots, and trembles where it stops.
          rotation: -90 + 180 * parent.parent.value / 100 * board.part(0.05, 0.75) + (board.moves && board.grown >= 1 ? Math.sin(board.time * 23) * 0.9 : 0)
          Rectangle { x: -6; y: -148; width: 12; height: 158; radius: 6; color: board.ink; border.color: Theme.surface; border.width: 2 }
        }
        Rectangle { anchors.centerIn: parent; width: 44; height: 44; radius: 22; color: board.tone.pop; border.color: "#1b1a1f"; border.width: 5 }
      }
      Column {
        x: 366; width: parent.width - x; y: 14; spacing: 4
        Big { text: Math.round(parent.parent.value * Math.min(1, board.grown * 1.3)) + "%"; width: parent.width; font.pixelSize: 76; height: 88 }
        Words { width: parent.width; text: board.art.what ?? ""; font.pixelSize: 27; maximumLineCount: 2 }
        Words { width: parent.width; text: board.art.under ?? ""; font.pixelSize: 21; font.weight: Font.Medium; color: Theme.surfaceMuted; maximumLineCount: 2 }
      }
      Text { x: 8; y: 188; text: parent.lasts ? "empty" : "idle"; font.family: Theme.lettering; font.weight: Font.Bold; font.pixelSize: 20; color: board.ink }
      Text { x: 338 - width; y: 188; text: parent.lasts ? "full" : "flat out"; font.family: Theme.lettering; font.weight: Font.Bold; font.pixelSize: 20; color: board.ink }
    }
  }
  Component {
    id: sky
    Item {
      implicitHeight: 262
      readonly property string sort: board.art.sky ?? ""
      readonly property bool night: sort === "clear-night"
      readonly property bool snow: /snow|hail/.test(sort)
      readonly property bool rain: /rain|pour|lightning/.test(sort)
      readonly property bool clouds: snow || rain || /cloud|fog|wind/.test(sort)
      Rectangle {
        id: pane
        width: 300; height: 258; color: parent.night ? "#26305c" : parent.clouds && parent.sort !== "partlycloudy" ? "#9db7c9" : "#7ecbf0"; border.color: "#1b1a1f"; border.width: 6; clip: true
        StageDots { anchors { fill: parent; margins: 6 } ink: "#ffffff"; opacity: 0.35; pitch: 15 }
        Rectangle { visible: !parent.parent.clouds || parent.parent.sort === "partlycloudy"; x: 100 - (parent.parent.clouds ? 60 : 0); y: 74 + 90 * (1 - board.part(0, 0.6)); width: 106; height: 106; radius: 53; color: parent.parent.night ? "#f4ecd0" : "#ffc93c"; border.color: "#1b1a1f"; border.width: 5 }
        Item {
          visible: parent.parent.clouds
          x: 58 + (1 - board.part(0, 0.5)) * -220 + (board.moves ? Math.sin(board.time * 0.8) * 7 : 0); y: 66
          Repeater { model: [[0, 36, 80], [46, 6, 104], [112, 30, 84]]; delegate: Rectangle { required property var modelData; x: modelData[0] - 5; y: modelData[1] - 5; width: modelData[2] + 10; height: width; radius: width / 2; color: "#1b1a1f" } }
          Rectangle { x: 25; y: 75; width: 146; height: 46; radius: 20; color: "#1b1a1f" }
          Repeater { model: [[0, 36, 80], [46, 6, 104], [112, 30, 84]]; delegate: Rectangle { required property var modelData; x: modelData[0]; y: modelData[1]; width: modelData[2]; height: width; radius: width / 2; color: "#fffcf5" } }
          Rectangle { x: 30; y: 70; width: 136; height: 46; radius: 20; color: "#fffcf5" }
        }
        Repeater {
          model: parent.parent.snow || parent.parent.rain ? 16 : 0
          delegate: Rectangle {
            required property int index
            readonly property bool flake: pane.parent.snow
            readonly property real fall: ((board.moves ? board.time * (flake ? 0.35 : 1.5) : 0) + index * 0.317) % 1
            x: 24 + (index * 67) % 246 + (flake ? Math.sin(board.time * 2 + index) * 6 : -fall * 14); y: 150 + fall * 92; opacity: Math.min(1, (1 - fall) * 5)
            width: flake ? 9 : 4; height: flake ? 9 : 19; radius: width / 2; rotation: flake ? 0 : 10
            color: flake ? "#ffffff" : board.tone.deep
          }
        }
      }
      Column {
        x: 326; anchors.verticalCenter: parent.verticalCenter; width: parent.width - x; spacing: 6
        Big { visible: board.art.degrees !== undefined; text: Math.round((board.art.degrees ?? 0) * Math.min(1, board.grown * 1.4)).toString().replace("-", "\u2212") + "°"; width: parent.width; font.pixelSize: 100; height: 116 }
        Words { width: parent.width; text: ({ "clear-night": "Clear night", cloudy: "Cloudy", fog: "Fog", hail: "Hail", lightning: "Storm", "lightning-rainy": "Storm", partlycloudy: "Partly cloudy", pouring: "Pouring", rainy: "Rain", snowy: "Snow", "snowy-rainy": "Sleet", sunny: "Sunny", windy: "Windy", "windy-variant": "Windy" })[board.art.sky] ?? "" }
      }
    }
  }
  Component {
    id: count
    Item {
      implicitHeight: 244
      Rectangle {
        id: plate
        width: Math.max(230, figure.implicitWidth + 60); height: 240; color: board.tone.ground; border.color: "#1b1a1f"; border.width: 6; rotation: -2
        StageDots { anchors { fill: parent; margins: 6 } ink: board.tone.deep; opacity: 0.55; pitch: 15 }
        Text { id: figure; anchors.centerIn: parent; text: Math.round((board.art.count ?? 0) * Math.min(1, board.grown * 1.5)); font.family: Theme.display; font.pixelSize: 150; color: "#fffcf5"; style: Text.Outline; styleColor: "#1b1a1f"; scale: 0.6 + 0.4 * board.part(0, 0.5) }
      }
      Words { anchors { left: plate.right; leftMargin: 30; right: parent.right; verticalCenter: parent.verticalCenter } text: board.art.what ?? ""; font.pixelSize: 42 }
    }
  }
  Component {
    id: note
    Item {
      implicitHeight: 262
      Rectangle {
        anchors.horizontalCenter: parent.horizontalCenter; y: 6
        width: 470; height: 250; color: "#ffe27a"; border.color: "#1b1a1f"; border.width: 4
        transformOrigin: Item.Top; rotation: 2.5 + (1 - board.part(0, 0.8)) * 24
        Text { anchors { fill: parent; margins: 30; topMargin: 40; bottomMargin: 62 } text: board.art.what ?? ""; textFormat: Text.PlainText; wrapMode: Text.Wrap; elide: Text.ElideRight; maximumLineCount: 3; verticalAlignment: Text.AlignVCenter; horizontalAlignment: Text.AlignHCenter; font.family: Theme.lettering; font.weight: Font.Bold; font.pixelSize: text.length > 44 ? 32 : 42; color: "#1b1a1f" }
        Rectangle { anchors { horizontalCenter: parent.horizontalCenter; top: parent.top; topMargin: -12 } width: 36; height: 36; radius: 18; color: board.tone.pop; border.color: "#1b1a1f"; border.width: 4 }
        Stamp { anchors { right: parent.right; rightMargin: 18; bottom: parent.bottom; bottomMargin: 14 } says: board.art.when ? board.art.when[0].toUpperCase() + board.art.when.slice(1) : ""; of: board.art.late ? "#b3201a" : "#1c4f8f" }
      }
    }
  }
}
