// This device's toggles, under THIS DEVICE on the settings page (JuneSheet.qml), in the window and the overlay alike:
// do not disturb, live June, the light previewed at one hour, and the living comic in the comic's place. All but the last
// are gone when the desktop client restarts. The colour scheme is the page's appearance switch.
import QtQuick
import QtQuick.Controls
import "sounds.mjs" as Sounds

Flow {
  id: device
  // The shell (shell.qml): quiet, liveEnabled and lightHour.
  property var shell: null
  spacing: 8

  /** An hour as a clock reading, 16.5 as 16:30. */
  function clock(hour) {
    const h = Math.floor(hour);
    const m = Math.round((hour - h) * 60);
    return String(h % 24).padStart(2, "0") + ":" + String(m).padStart(2, "0");
  }

  component Pill: Rectangle {
    id: pill
    property string text: ""
    property bool on: false
    signal clicked()
    width: label.implicitWidth + 24
    height: 30
    radius: Theme.consoleStyle ? 0 : 15
    // Outlined when off, filled when on, so either reads on any page.
    color: on ? Theme.pageInk : "transparent"
    border.color: Theme.pageInk
    border.width: 2
    Text {
      id: label
      anchors.centerIn: parent
      text: pill.text
      font.family: Theme.caption; font.weight: Font.Bold; font.pixelSize: Theme.type.button.size
      color: pill.on ? Theme.paper : Theme.pageInk
    }
    MouseArea { anchors.fill: parent; cursorShape: Qt.PointingHandCursor; onClicked: pill.clicked() }
    Accessible.role: Accessible.CheckBox
    Accessible.checked: pill.on
    Accessible.name: pill.text
  }

  Pill {
    text: "do not disturb"
    on: device.shell?.quiet ?? false
    onClicked: device.shell.setQuiet(!device.shell.quiet)
  }
  Pill {
    text: "live June"
    on: device.shell?.liveEnabled ?? false
    onClicked: device.shell.liveEnabled = !device.shell.liveEnabled
  }
  Pill {
    visible: !Theme.consoleStyle
    text: "living comic (trial)"
    on: device.shell?.livingComic ?? false
    onClicked: device.shell.setLivingComic(!device.shell.livingComic)
  }
  // Pressed through: off, what comes of something you do, and June's idling and the clankers too.
  Pill {
    visible: device.shell?.livingShown ?? false
    text: "sounds: " + (device.shell?.livingSounds ?? "off")
    on: (device.shell?.livingSounds ?? "off") !== "off"
    onClicked: device.shell.setLivingSounds(Sounds.nextLevel(device.shell.livingSounds))
  }
  // The console has no light to preview.
  Pill {
    visible: !Theme.consoleStyle
    text: (device.shell?.lightHour ?? -1) < 0 ? "light: each panel's hour" : "light: " + device.clock(device.shell.lightHour)
    on: (device.shell?.lightHour ?? -1) >= 0
    onClicked: device.shell.lightHour = device.shell.lightHour < 0 ? Math.round(new Date().getHours() + new Date().getMinutes() / 60) % 24 : -1
  }
  Slider {
    id: hour
    visible: (device.shell?.lightHour ?? -1) >= 0 && !Theme.consoleStyle
    width: 220
    height: 30
    from: 0
    to: 24
    stepSize: 0.25
    value: Math.max(0, device.shell?.lightHour ?? 0)
    onMoved: device.shell.lightHour = value
    background: Rectangle {
      x: hour.leftPadding
      y: hour.topPadding + hour.availableHeight / 2 - height / 2
      width: hour.availableWidth
      height: 4
      radius: 2
      color: Theme.muted
      Rectangle { width: hour.visualPosition * parent.width; height: parent.height; radius: 2; color: Theme.pageInk }
    }
    handle: Rectangle {
      x: hour.leftPadding + hour.visualPosition * (hour.availableWidth - width)
      y: hour.topPadding + hour.availableHeight / 2 - height / 2
      width: 18
      height: 18
      radius: 9
      color: Theme.balloon
      border.color: Theme.balloonLine
      border.width: 2
    }
  }
}
