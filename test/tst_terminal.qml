// QT_QPA_PLATFORM=offscreen qmltestrunner -import <june-terminal>/lib/qt-6/qml -input test/tst_terminal.qml
import QtQuick
import QtTest
import JuneTerminal

Item {
  width: 600; height: 300
  TerminalScreen {
    id: screen
    anchors.fill: parent
    property string reports: ""
    onInput: (bytes, automatic) => { if (!automatic) reports += bytes.toString(); }
  }
  TextEdit { id: field; visible: false }

  TestCase {
    name: "TerminalSelection"
    when: windowShown

    function init() {
      screen.localSelection = true;
      screen.reset();
      // SGR mouse tracking with button motion, as a TUI handling its own selection requests.
      const output = "\x1b[?1002h\x1b[?1006hone two three";
      screen.feed(new Uint8Array(Array.from(output, c => c.charCodeAt(0))).buffer);
      screen.reports = "";
      field.text = "original-text";
      field.selectAll();
      field.copy();
      field.clear();
    }

    function drag(mods = Qt.NoModifier) {
      const x = screen.cellWidth * 3 + 1;
      mousePress(screen, 1, 4, Qt.LeftButton, mods);
      mouseMove(screen, x, 4, 20, Qt.LeftButton);
      mouseRelease(screen, x, 4, Qt.LeftButton, mods);
    }

    function test_drag() {
      drag();
      field.paste();
      compare(field.text, "one");
      compare(screen.reports, "");
    }

    function test_word() {
      mouseDoubleClickSequence(screen, screen.cellWidth * 5, 4);
      field.paste();
      compare(field.text, "two");
    }

    function test_click() {
      mouseClick(screen, 1, 4);
      compare(screen.reports, "\x1b[<0;1;1M\x1b[<0;1;1m");
      field.paste();
      compare(field.text, "original-text");
    }

    // A picture as Claude Code sends it: a PNG through the kitty graphics protocol, shown by two rows of placeholder
    // cells (red over blue; a square stays square, centred in them), with a later one that never arrived.
    function test_picture() {
      const cell = (row, col) => "\u{10EEEE}" + ["\u0305", "\u030D"][row] + ["\u0305", "\u030D"][col];
      const output = "\x1b[2J\x1b[H\x1b_Ga=T,U=1,q=2,f=100,i=7,c=2,r=2,p=1;iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFklEQVR42mP4z8CAFTFQUYKqhmGXAADpMD/BcEiM2AAAAABJRU5ErkJggg==\x1b\\"
        + "a\x1b[38;2;0;0;7m" + cell(0, 0) + cell(0, 1) + "\x1b[mb\r\n"
        + "c\x1b[38;2;0;0;7m" + cell(1, 0) + cell(1, 1) + "\x1b[md\r\n"
        + "e\x1b[38;2;0;0;9m" + cell(0, 0) + cell(0, 1) + "\x1b[mf";
      screen.feed(new Uint8Array(Array.from(unescape(encodeURIComponent(output)), c => c.charCodeAt(0))).buffer);
      const image = grabImage(screen), x = screen.cellWidth * 2, h = screen.cellHeight;
      compare(image.pixel(x, h * 0.8), "#ff0000");
      compare(image.pixel(x, h * 1.2), "#0000ff");
      for (let y = h * 2 + 1; y < h * 3; y++) compare(image.pixel(x, y), screen.background, "a missing picture is blank");
      compare(screen.text().trim(), "a  b\nc  d\ne  f");
    }

    function test_editor() {
      screen.localSelection = false;
      drag();
      verify(screen.reports.includes("<32;"));
      field.paste();
      compare(field.text, "original-text");
      field.clear();
      drag(Qt.ShiftModifier);
      field.paste();
      compare(field.text, "one");
    }
  }
}
