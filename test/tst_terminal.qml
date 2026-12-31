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
  Image { id: stripImage; visible: false }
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
      const png = "\x1b_Ga=T,U=1,q=2,f=100,i=7,c=2,r=2,p=1;iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFklEQVR42mP4z8CAFTFQUYKqhmGXAADpMD/BcEiM2AAAAABJRU5ErkJggg==\x1b\\";
      const output = "\x1b[2J\x1b[H" + png
        + "a\x1b[38;2;0;0;7m" + cell(0, 0) + cell(0, 1) + "\x1b[mb\r\n"
        + "c\x1b[38;2;0;0;7m" + cell(1, 0) + cell(1, 1) + "\x1b[md\r\n"
        + "e\x1b[38;2;0;0;9m" + cell(0, 0) + cell(0, 1) + "\x1b[mf";
      screen.feed(new Uint8Array(Array.from(unescape(encodeURIComponent(output)), c => c.charCodeAt(0))).buffer);
      const image = grabImage(screen), x = screen.cellWidth * 2, h = screen.cellHeight;
      compare(image.pixel(x, h * 0.8), "#ff0000");
      compare(image.pixel(x, h * 1.2), "#0000ff");
      for (let y = h * 2 + 1; y < h * 3; y++) compare(image.pixel(x, y), screen.background, "a missing picture is blank");
      mouseClick(screen, x, h * 1.2);
      compare(screen.pictureSamples([stripImage]).length, 0);
      stripImage.source = "data:image/png;base64," + png.split(";")[1].split("\x1b")[0];
      tryCompare(stripImage, "status", Image.Ready);
      const samples = screen.pictureSamples([stripImage]);
      compare(samples.length, 2);
      compare(samples[0][0].pixels.length, 1024);
      compare(samples[0][0].aspect, 1);
      compare(samples[0][0].pixels, samples[1][0].pixels);
      const tapped = screen.tappedPicture();
      compare(tapped.at, 0);
      compare(tapped.set.length, 1);
      compare(screen.pictureSamples([stripImage]).length, 2, "still compared while its original is looked for");
      verify(tapped.url.startsWith("data:image/png;base64,"));
      compare(screen.reports, "");
      mouseClick(screen, x, h * 2.5);
      verify(!screen.tappedPicture().set);
      verify(screen.reports.includes("<0;"));
      compare(screen.text().trim(), "a  b\nc  d\ne  f");

      // A second image alongside the first. Even if the TUI clears the row during the press, keep the hit.
      const beside = png.replace("i=7", "i=8") + [0, 1].map(r =>
        "\x1b[" + (r + 1) + ";6H\x1b[38;2;0;0;8m" + cell(r, 0) + cell(r, 1) + "\x1b[m").join("");
      screen.feed(new Uint8Array(Array.from(unescape(encodeURIComponent(beside)), c => c.charCodeAt(0))).buffer);
      compare(grabImage(screen).pixel(x * 3, h * 0.8), "#ff0000");
      screen.reports = "";
      screen.localSelection = false;
      mousePress(screen, x * 3, h);
      screen.feed(new Uint8Array([27, 91, 50, 74]).buffer);
      grabImage(screen);
      mouseRelease(screen, x * 3, h);
      const group = screen.tappedPicture();
      compare(group.at, 1);
      compare(group.set.length, 2);
      compare(group.terminalKey, group.set[1].terminalKey);
      verify(group.terminalKey !== group.set[0].terminalKey);
      compare(screen.reports, "");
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
