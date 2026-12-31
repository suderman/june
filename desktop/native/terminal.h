// June's desktop terminal screen: one libghostty-vt emulator (Ghostty's terminal emulation library, MIT) drawn as a
// QML item. QML feeds it what herdr-core sends and hears `input` for what to send back: keys encoded for the program's
// current modes (kitty or legacy), pastes, wheel scrolls, and the emulator's own replies. The phone's equivalent is
// android/native/june_terminal_jni.cpp with TerminalView.kt; the stream itself lives in QML (desktop/TerminalStream.qml).
#pragma once

#include <QByteArray>
#include <QColor>
#include <QElapsedTimer>
#include <QFont>
#include <QWindow>
#include <QHash>
#include <QImage>
#include <QMutex>
#include <QQuickPaintedItem>
#include <QRawFont>
#include <QUrl>
#include <QVariantMap>
#include <QVariantList>
#include <QtQml/qqmlregistration.h>

#include <array>
#include <vector>

#include <ghostty/vt.h>

// Quickshell only exposes a process-wide app ID. Set the individual Wayland
// toplevel's ID before its first buffer reaches the compositor.
class FrameAppId : public QObject {
  Q_OBJECT
  QML_ELEMENT
  Q_PROPERTY(QString appId MEMBER m_appId)

public:
  using QObject::QObject;
  Q_INVOKABLE void applyTo(QWindow* window);

private:
  QString m_appId = QStringLiteral("june-frame");
};

class TerminalScreen : public QQuickPaintedItem {
  Q_OBJECT
  QML_ELEMENT
  Q_PROPERTY(QString fontFamily READ fontFamily WRITE setFontFamily NOTIFY fontChanged)
  Q_PROPERTY(qreal fontSize READ fontSize WRITE setFontSize NOTIFY fontChanged)
  Q_PROPERTY(QColor foreground MEMBER m_fg NOTIFY colorsChanged)
  Q_PROPERTY(QColor background MEMBER m_bg NOTIFY colorsChanged)
  Q_PROPERTY(QColor cursorColor MEMBER m_cursor NOTIFY colorsChanged)
  Q_PROPERTY(QColor selectionColor MEMBER m_selection NOTIFY colorsChanged)
  // Text in selected cells, for a find's match on a bright selection; transparent (the default) keeps each cell's own.
  Q_PROPERTY(QColor selectionText MEMBER m_selectionText NOTIFY colorsChanged)
  // The first of the 256 colours (the 16 ANSI ones); the rest stay Ghostty's.
  Q_PROPERTY(QVariantList ansi MEMBER m_ansi NOTIFY colorsChanged)
  Q_PROPERTY(int cols READ cols NOTIFY gridChanged)
  Q_PROPERTY(int rows READ rows NOTIFY gridChanged)
  Q_PROPERTY(int cellWidth READ cellWidth NOTIFY gridChanged)
  Q_PROPERTY(int cellHeight READ cellHeight NOTIFY gridChanged)
  // Lines of history above the screen, and how far the view is scrolled back into them (0 at the bottom).
  Q_PROPERTY(bool scrolledBack READ scrolledBack NOTIFY scrolled)
  Q_PROPERTY(QString title READ title NOTIFY titleChanged)
  // Agent TUIs get clicks on release so drags and multi-clicks can select locally.
  Q_PROPERTY(bool localSelection MEMBER m_localSelection)
  // Text selected on the grid: drag, double-click for a word, triple for a line. It goes to both clipboards.
  Q_PROPERTY(bool hasSelection READ hasSelection NOTIFY selectionChanged)

 public:
  explicit TerminalScreen(QQuickItem* parent = nullptr);
  ~TerminalScreen() override;

  QString fontFamily() const { return m_font.family(); }
  void setFontFamily(const QString& family);
  qreal fontSize() const { return m_font.pixelSize(); }
  void setFontSize(qreal size);
  int cols() const { return m_cols; }
  int rows() const { return m_rows; }
  int cellWidth() const;
  int cellHeight() const;
  bool scrolledBack() const { return m_scrolledBack; }
  QString title() const { return m_title; }
  bool hasSelection() const { return m_hasSelection; }

  // A fresh emulator at the current size and colours, as each new attach needs: herdr-core sends a full first paint.
  Q_INVOKABLE void reset();
  // Program output. The emulator's own replies come back through `input` with `automatic` set.
  Q_INVOKABLE void feed(const QByteArray& data);
  // TEXT as a paste: control bytes made safe, bracketed when the program asked for it.
  Q_INVOKABLE void paste(const QString& text);
  // The screen and its history as plain text, soft-wrapped lines joined.
  Q_INVOKABLE QString text();
  // The selected text, soft-wrapped lines joined; "" with none.
  Q_INVOKABLE QString selectedText();
  Q_INVOKABLE void clearSelection();
  // A dropped local file for the stream's put: {name, data (base64)}, or {name, error}. Up to 6 MB, put's limit.
  Q_INVOKABLE QVariantMap readFile(const QUrl& url);
  // What the clipboard holds as files: a copied image (a screenshot) or copied local files, each as readFile gives
  // them; empty when it holds only text.
  Q_INVOKABLE QVariantList clipboardFiles();
  // Find NEEDLE in the screen and its history (case-insensitive for ASCII letters): STEP 1 moves to the next older
  // match, -1 to the next newer, 0 keeps the one selected (the newest for a new needle). The match becomes the
  // selection, scrolled into view. Returns {total, index} (index 0 is the newest, -1 none); an empty needle ends it.
  Q_INVOKABLE QVariantMap find(const QString& needle, int step);
  // The pressed picture and its row as a gallery item. Called only once the pane knows this was a tap.
  Q_INVOKABLE QVariantMap tappedPicture();
  Q_INVOKABLE QVariantList pictureSamples(const QVariantList& strip);
  // What a Ctrl+click at the cell under (X, Y) would open: the cell's OSC 8 hyperlink, else the run of text around it
  // up to spaces and quotes (terminal.mjs linkIn finds the link in it).
  Q_INVOKABLE QString linkAt(qreal x, qreal y);
  // Back to the bottom of the history.
  Q_INVOKABLE void scrollToBottom();
  // {total, offset, len} in rows: the history with the screen, where the view starts in it, and how much it shows.
  Q_INVOKABLE QVariantMap extent();
  // The view to start at ROW of it.
  Q_INVOKABLE void scrollTo(int row);
  // Up to the top of the history.
  Q_INVOKABLE void scrollToTop();
  // ROWS lines through the history (older when negative), as the wheel scrolls: a program that asked for the mouse,
  // or one on the alternate screen, gets them as its own input (June's NORMAL j and k).
  Q_INVOKABLE void scroll(int rows);
  // Press a key as the keyboard would: Qt's key and modifiers, with the text it types.
  Q_INVOKABLE void press(int key, int modifiers, const QString& text);

  void paint(QPainter* painter) override;

 signals:
  void input(const QByteArray& bytes, bool automatic);
  void gridChanged();
  void fontChanged();
  void colorsChanged();
  void scrolled();
  void titleChanged();
  void selectionChanged();
  // A paste whose clipboard held files: the pane sends them with put and pastes their paths.
  void filesPasted(const QVariantList& files);
  // A Ctrl+click: what linkAt found there, for QML to open.
  void linkClicked(const QString& text);

 protected:
  void geometryChange(const QRectF& now, const QRectF& before) override;
  void keyPressEvent(QKeyEvent* event) override;
  void keyReleaseEvent(QKeyEvent* event) override;
  void wheelEvent(QWheelEvent* event) override;
  void mousePressEvent(QMouseEvent* event) override;
  void mouseMoveEvent(QMouseEvent* event) override;
  void mouseReleaseEvent(QMouseEvent* event) override;
  void mouseDoubleClickEvent(QMouseEvent* event) override;
  void hoverMoveEvent(QHoverEvent* event) override;
  void focusInEvent(QFocusEvent* event) override;
  void focusOutEvent(QFocusEvent* event) override;
  bool event(QEvent* event) override;

 private:
  void measure();
  void regrid();
  void create();
  void destroy();
  void key(QKeyEvent* event, GhosttyKeyAction action);
  QByteArray wheel(int rows, int col, int row);
  QByteArray mouseReport(GhosttyMouseAction action, Qt::MouseButton button, Qt::KeyboardModifiers mods, QPoint cell, bool anyPressed);
  bool reportPress(QMouseEvent* event);
  void noteScroll();
  void raw(int face, QRawFont* out);
  QPoint cellAt(QPointF at) const;
  void selectAround(QPoint cell, bool line);
  void selected(bool any);
  void copy();
  bool pasteFiles();
  // A picture on the viewport (kitty graphics): its image, layer, place in the emulator's pixels, and the part shown.
  struct Picture {
    uint32_t id;
    uint64_t generation;
    GhosttyImageLayer layer;
    int32_t z;
    QRect place, source;
  };
  std::vector<Picture> pictures();
  std::vector<Picture> m_painted;
  void picturePress(QPointF at);
  QList<QImage> m_pressedPictures;
  // The set last tapped, still compared while its originals are being found.
  QList<QImage> m_tappedPictures;
  int m_pressedIndex = 0;
  QImage image(uint32_t id);

  QMutex m_lock;
  GhosttyTerminal m_term = nullptr;
  GhosttyRenderState m_render = nullptr;
  GhosttyRenderStateRowIterator m_rowIt = nullptr;
  GhosttyRenderStateRowCells m_cells = nullptr;
  GhosttyRenderStateImageIterator m_images = nullptr;
  // The pictures on show, by image: its generation, which changes with its pixels, and the pixels.
  QHash<uint32_t, std::pair<uint64_t, QImage>> m_pictures;
  // The cell size the emulator has, which places the pictures.
  int m_toldWidth = 1, m_toldHeight = 1;
  GhosttyKeyEncoder m_keys = nullptr;
  GhosttyKeyEvent m_key = nullptr;
  GhosttyMouseEncoder m_mouse = nullptr;
  GhosttyMouseEvent m_wheel = nullptr;
  QByteArray m_replies;
  // Where a drag started, kept by the emulator through output and scrolling.
  GhosttyTrackedGridRef m_anchor = nullptr;
  // The find bar's search, made on its first use.
  GhosttySearch m_search = nullptr;
  QPoint m_pressCell;
  // An agent's left press waits for release. A drag keeps it local.
  bool m_localSelection = false;
  QByteArray m_pendingPress;
  // A press already sent to the program (mouse tracking). Send the drag and release too.
  bool m_reporting = false;
  QPoint m_reportCell;
  QPoint m_hoverCell{-1, -1};
  bool m_hasSelection = false;
  // Since the last double-click, for a third click to take the line.
  QElapsedTimer m_doubleAt;

  QFont m_font;
  // Regular, bold, italic, bold italic: for placing ASCII glyphs at exact cells.
  std::array<QRawFont, 4> m_faces;
  std::array<std::array<quint32, 95>, 4> m_ascii{};
  qreal m_cw = 8, m_ch = 16, m_ascent = 12;
  int m_cols = 0, m_rows = 0;
  qreal m_wheelRest = 0;
  bool m_scrolledBack = false;
  QString m_title;

  QColor m_fg{0xE4, 0xE8, 0xF2}, m_bg{0x1B, 0x1E, 0x2B}, m_cursor{0x89, 0xB4, 0xFA}, m_selection{0x3B, 0x4F, 0x7A};
  QColor m_selectionText{Qt::transparent};
  QVariantList m_ansi;

  friend void OnTerminalWrite(GhosttyTerminal, void*, const uint8_t*, size_t);
  friend void OnTerminalTitle(GhosttyTerminal, void*);
};
