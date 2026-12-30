// The things in June's room that a poke set moving (rooms.mjs), laid over its picture (Scenery.qml). With LIT, only the ones
// that shine, as strongly as the hour's grade has dulled them: the light alone, which follows their drawings in the sheet.
import QtQuick
import "rooms.mjs" as Rooms

Item {
  id: all
  required property var of
  property bool lit: false
  Repeater {
    model: all.of.place ? (all.lit ? all.of.things.filter(t => t.lit) : all.of.things) : []
    // One that has not been poked has no picture loaded.
    delegate: SceneSheet {
      required property var modelData
      readonly property var place: all.of.place
      readonly property var was: all.of.poked[modelData.id] ?? null
      objectName: "roomThing"
      source: was ? all.of.sheets + "rooms/" + modelData.file : ""
      readonly property int up: Rooms.drawingOf(modelData, was, all.of.time)
      columns: modelData.columns; frames: modelData.frames * (modelData.lit ? 2 : 1)
      frame: all.lit && up >= 0 ? up + modelData.frames : up
      opacity: all.lit ? Rooms.glowOf(modelData, all.of.light.gradeAmount) : 1
      mirror: place.mirror
      x: place.x + (mirror ? 1 - modelData.at[0] - modelData.at[2] : modelData.at[0]) * place.w
      y: place.y + modelData.at[1] * place.h
      width: modelData.at[2] * place.w; height: modelData.at[3] * place.h
    }
  }
}
