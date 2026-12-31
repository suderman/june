// See terminal.h. The emulator calls follow the phone's bridge (android/native/june_terminal_jni.cpp); the drawing and
// keyboard are the desktop's own.
#include "terminal.h"

#include <QClipboard>
#include <QFile>
#include <QBuffer>
#include <QDateTime>
#include <QFileInfo>
#include <QSet>
#include <QImage>
#include <QImageReader>
#include <QMimeData>
#include <QFontMetricsF>
#include <QGlyphRun>
#include <QGuiApplication>
#include <QKeyEvent>
#include <QMutexLocker>
#include <QPainter>
#include <QRegularExpression>
#include <QStyleHints>
#include <QWheelEvent>
#include <QtQuick/private/qquickimagebase_p.h>
#include <QtWaylandClient/private/qwaylandwindow_p.h>

#include <algorithm>
#include <cmath>
#include <cstring>

namespace {

constexpr uint32_t kPlaceholder = 0x10EEEE;
constexpr size_t kPictureLimit = 10'000'000;  // Decoded bytes: what libghostty-vt keeps for a whole screen by default.

GhosttyColorRgb Rgb(const QColor& c) { return {uint8_t(c.red()), uint8_t(c.green()), uint8_t(c.blue())}; }
QColor Qc(GhosttyColorRgb c) { return QColor(c.r, c.g, c.b); }
QColor Blend(const QColor& a, const QColor& b, qreal w) {
  return QColor::fromRgbF(a.redF() * w + b.redF() * (1 - w), a.greenF() * w + b.greenF() * (1 - w), a.blueF() * w + b.blueF() * (1 - w));
}

// Linux input event codes (the scancode Qt reports on Wayland and X11 is this plus 8) to Ghostty's physical keys, and
// the US layout's unshifted character for each, which the kitty protocol reports.
struct Physical {
  GhosttyKey key;
  char32_t unshifted;
};
Physical FromEvdev(quint32 code) {
  static const Physical row1[] = {{GHOSTTY_KEY_DIGIT_1, '1'}, {GHOSTTY_KEY_DIGIT_2, '2'}, {GHOSTTY_KEY_DIGIT_3, '3'}, {GHOSTTY_KEY_DIGIT_4, '4'},
                                  {GHOSTTY_KEY_DIGIT_5, '5'}, {GHOSTTY_KEY_DIGIT_6, '6'}, {GHOSTTY_KEY_DIGIT_7, '7'}, {GHOSTTY_KEY_DIGIT_8, '8'},
                                  {GHOSTTY_KEY_DIGIT_9, '9'}, {GHOSTTY_KEY_DIGIT_0, '0'}, {GHOSTTY_KEY_MINUS, '-'}, {GHOSTTY_KEY_EQUAL, '='},
                                  {GHOSTTY_KEY_BACKSPACE, 0}, {GHOSTTY_KEY_TAB, 0}};
  static const char qwerty[] = "qwertyuiop[]";
  static const char home[] = "asdfghjkl;'`";
  static const char bottom[] = "\\zxcvbnm,./";
  auto letter = [](char c) -> Physical {
    switch (c) {
      case '[': return {GHOSTTY_KEY_BRACKET_LEFT, '['};
      case ']': return {GHOSTTY_KEY_BRACKET_RIGHT, ']'};
      case ';': return {GHOSTTY_KEY_SEMICOLON, ';'};
      case '\'': return {GHOSTTY_KEY_QUOTE, '\''};
      case '`': return {GHOSTTY_KEY_BACKQUOTE, '`'};
      case '\\': return {GHOSTTY_KEY_BACKSLASH, '\\'};
      case ',': return {GHOSTTY_KEY_COMMA, ','};
      case '.': return {GHOSTTY_KEY_PERIOD, '.'};
      case '/': return {GHOSTTY_KEY_SLASH, '/'};
      default: return {GhosttyKey(GHOSTTY_KEY_A + (c - 'a')), char32_t(c)};
    }
  };
  if (code >= 2 && code <= 15) return row1[code - 2];
  if (code >= 16 && code <= 27) return letter(qwerty[code - 16]);
  if (code >= 30 && code <= 41) return letter(home[code - 30]);
  if (code >= 43 && code <= 53) return letter(bottom[code - 43]);
  switch (code) {
    case 1: return {GHOSTTY_KEY_ESCAPE, 0};
    case 28: return {GHOSTTY_KEY_ENTER, 0};
    case 57: return {GHOSTTY_KEY_SPACE, ' '};
    case 96: return {GHOSTTY_KEY_NUMPAD_ENTER, 0};
    case 102: return {GHOSTTY_KEY_HOME, 0};
    case 103: return {GHOSTTY_KEY_ARROW_UP, 0};
    case 104: return {GHOSTTY_KEY_PAGE_UP, 0};
    case 105: return {GHOSTTY_KEY_ARROW_LEFT, 0};
    case 106: return {GHOSTTY_KEY_ARROW_RIGHT, 0};
    case 107: return {GHOSTTY_KEY_END, 0};
    case 108: return {GHOSTTY_KEY_ARROW_DOWN, 0};
    case 109: return {GHOSTTY_KEY_PAGE_DOWN, 0};
    case 110: return {GHOSTTY_KEY_INSERT, 0};
    case 111: return {GHOSTTY_KEY_DELETE, 0};
    case 87: return {GHOSTTY_KEY_F11, 0};
    case 88: return {GHOSTTY_KEY_F12, 0};
    default: break;
  }
  if (code >= 59 && code <= 68) return {GhosttyKey(GHOSTTY_KEY_F1 + (code - 59)), 0};
  return {GHOSTTY_KEY_UNIDENTIFIED, 0};
}

// Without a scancode (synthetic events, as tests send): Qt's key.
Physical FromQt(int key) {
  if (key >= Qt::Key_A && key <= Qt::Key_Z) return {GhosttyKey(GHOSTTY_KEY_A + (key - Qt::Key_A)), char32_t('a' + (key - Qt::Key_A))};
  if (key >= Qt::Key_0 && key <= Qt::Key_9) return {GhosttyKey(GHOSTTY_KEY_DIGIT_0 + (key - Qt::Key_0)), char32_t('0' + (key - Qt::Key_0))};
  if (key >= Qt::Key_F1 && key <= Qt::Key_F12) return {GhosttyKey(GHOSTTY_KEY_F1 + (key - Qt::Key_F1)), 0};
  switch (key) {
    case Qt::Key_Escape: return {GHOSTTY_KEY_ESCAPE, 0};
    case Qt::Key_Tab: case Qt::Key_Backtab: return {GHOSTTY_KEY_TAB, 0};
    case Qt::Key_Backspace: return {GHOSTTY_KEY_BACKSPACE, 0};
    case Qt::Key_Return: return {GHOSTTY_KEY_ENTER, 0};
    case Qt::Key_Enter: return {GHOSTTY_KEY_NUMPAD_ENTER, 0};
    case Qt::Key_Insert: return {GHOSTTY_KEY_INSERT, 0};
    case Qt::Key_Delete: return {GHOSTTY_KEY_DELETE, 0};
    case Qt::Key_Home: return {GHOSTTY_KEY_HOME, 0};
    case Qt::Key_End: return {GHOSTTY_KEY_END, 0};
    case Qt::Key_Left: return {GHOSTTY_KEY_ARROW_LEFT, 0};
    case Qt::Key_Right: return {GHOSTTY_KEY_ARROW_RIGHT, 0};
    case Qt::Key_Up: return {GHOSTTY_KEY_ARROW_UP, 0};
    case Qt::Key_Down: return {GHOSTTY_KEY_ARROW_DOWN, 0};
    case Qt::Key_PageUp: return {GHOSTTY_KEY_PAGE_UP, 0};
    case Qt::Key_PageDown: return {GHOSTTY_KEY_PAGE_DOWN, 0};
    case Qt::Key_Space: return {GHOSTTY_KEY_SPACE, ' '};
    case Qt::Key_Minus: return {GHOSTTY_KEY_MINUS, '-'};
    case Qt::Key_Equal: return {GHOSTTY_KEY_EQUAL, '='};
    case Qt::Key_BracketLeft: return {GHOSTTY_KEY_BRACKET_LEFT, '['};
    case Qt::Key_BracketRight: return {GHOSTTY_KEY_BRACKET_RIGHT, ']'};
    case Qt::Key_Backslash: return {GHOSTTY_KEY_BACKSLASH, '\\'};
    case Qt::Key_Semicolon: return {GHOSTTY_KEY_SEMICOLON, ';'};
    case Qt::Key_Apostrophe: return {GHOSTTY_KEY_QUOTE, '\''};
    case Qt::Key_QuoteLeft: return {GHOSTTY_KEY_BACKQUOTE, '`'};
    case Qt::Key_Comma: return {GHOSTTY_KEY_COMMA, ','};
    case Qt::Key_Period: return {GHOSTTY_KEY_PERIOD, '.'};
    case Qt::Key_Slash: return {GHOSTTY_KEY_SLASH, '/'};
    default: return {GHOSTTY_KEY_UNIDENTIFIED, 0};
  }
}

bool IsModifier(int key) {
  return key == Qt::Key_Shift || key == Qt::Key_Control || key == Qt::Key_Alt || key == Qt::Key_Meta || key == Qt::Key_Super_L ||
         key == Qt::Key_Super_R || key == Qt::Key_AltGr || key == Qt::Key_CapsLock || key == Qt::Key_NumLock;
}

GhosttyMods Mods(Qt::KeyboardModifiers m) {
  GhosttyMods out = 0;
  if (m & Qt::ShiftModifier) out |= GHOSTTY_MODS_SHIFT;
  if (m & Qt::ControlModifier) out |= GHOSTTY_MODS_CTRL;
  if (m & Qt::AltModifier) out |= GHOSTTY_MODS_ALT;
  if (m & Qt::MetaModifier) out |= GHOSTTY_MODS_SUPER;
  return out;
}

}  // namespace

// Text the emulator formatted, with a space for each cell that stands for a piece of a picture.
static QString Plain(const uint8_t* data, size_t len) {
  static const QRegularExpression placeholder(QStringLiteral("\\x{10EEEE}\\p{M}*"), QRegularExpression::UseUnicodePropertiesOption);
  QString out = QString::fromUtf8(reinterpret_cast<const char*>(data), qsizetype(len));
  return out.contains(QChar(0xDBFB)) ? out.replace(placeholder, QStringLiteral(" ")) : out;
}

// libghostty-vt has no PNG decoder of its own; Qt's. An image too large to keep is not decoded.
static bool DecodePng(void*, const GhosttyAllocator* allocator, const uint8_t* data, size_t len, GhosttySysImage* out) {
  QByteArray bytes = QByteArray::fromRawData(reinterpret_cast<const char*>(data), qsizetype(len));
  QBuffer buffer(&bytes);
  QImageReader reader(&buffer, "png");
  const QSize size = reader.size();
  if (size.isEmpty() || size_t(size.width()) * size_t(size.height()) * 4 > kPictureLimit) return false;
  const QImage image = reader.read().convertToFormat(QImage::Format_RGBA8888);
  if (image.isNull()) return false;
  uint8_t* pixels = ghostty_alloc(allocator, size_t(image.sizeInBytes()));
  if (pixels == nullptr) return false;
  std::memcpy(pixels, image.constBits(), size_t(image.sizeInBytes()));
  *out = {uint32_t(image.width()), uint32_t(image.height()), pixels, size_t(image.sizeInBytes())};
  return true;
}

void OnTerminalWrite(GhosttyTerminal, void* userdata, const uint8_t* data, size_t len) {
  auto* self = static_cast<TerminalScreen*>(userdata);
  if (self != nullptr && data != nullptr) self->m_replies.append(reinterpret_cast<const char*>(data), qsizetype(len));
}

void OnTerminalTitle(GhosttyTerminal term, void* userdata) {
  auto* self = static_cast<TerminalScreen*>(userdata);
  GhosttyString title{};
  if (self == nullptr || ghostty_terminal_get(term, GHOSTTY_TERMINAL_DATA_TITLE, &title) != GHOSTTY_SUCCESS) return;
  self->m_title = QString::fromUtf8(reinterpret_cast<const char*>(title.ptr), qsizetype(title.len));
  QMetaObject::invokeMethod(self, &TerminalScreen::titleChanged, Qt::QueuedConnection);
}

TerminalScreen::TerminalScreen(QQuickItem* parent) : QQuickPaintedItem(parent) {
  // The decoder is the process's, not a terminal's: set once, before any terminal exists.
  static const auto decoder = ghostty_sys_set(GHOSTTY_SYS_OPT_DECODE_PNG, reinterpret_cast<const void*>(DecodePng));
  Q_UNUSED(decoder);
  setFlag(ItemAcceptsInputMethod, false);
  setFlag(ItemIsFocusScope, false);
  setAcceptedMouseButtons(Qt::LeftButton | Qt::MiddleButton | Qt::RightButton);
  // For a program that asks for every motion (Emacs highlighting what is under the pointer).
  setAcceptHoverEvents(true);
  setActiveFocusOnTab(true);
  setOpaquePainting(true);
  // A colour set while the grid is on show, such as a find's match colours, repaints it.
  connect(this, &TerminalScreen::colorsChanged, this, [this] { update(); });
  m_font.setFamily("monospace");
  m_font.setStyleHint(QFont::TypeWriter);
  m_font.setPixelSize(14);
  m_font.setKerning(false);
  measure();
}

TerminalScreen::~TerminalScreen() { destroy(); }

void TerminalScreen::setFontFamily(const QString& family) {
  if (family == m_font.family()) return;
  m_font.setFamily(family);
  measure();
  regrid();
  emit fontChanged();
}

void TerminalScreen::setFontSize(qreal size) {
  int px = std::max(6, int(std::lround(size)));
  if (px == m_font.pixelSize()) return;
  m_font.setPixelSize(px);
  measure();
  regrid();
  emit fontChanged();
}

int TerminalScreen::cellWidth() const { return std::max(1, int(std::lround(m_cw))); }
int TerminalScreen::cellHeight() const { return std::max(1, int(std::lround(m_ch))); }

void TerminalScreen::raw(int face, QRawFont* out) {
  QFont f = m_font;
  f.setBold(face & 1);
  f.setItalic(face & 2);
  *out = QRawFont::fromFont(f);
}

void TerminalScreen::measure() {
  QFontMetricsF fm(m_font);
  m_cw = fm.horizontalAdvance(QLatin1Char('M'));
  m_ch = std::ceil(fm.height());
  m_ascent = std::round(fm.ascent() + (m_ch - fm.height()) / 2);
  for (int face = 0; face < 4; face++) {
    raw(face, &m_faces[face]);
    QString ascii;
    for (int c = 32; c < 127; c++) ascii.append(QChar(c));
    int n = 95;
    m_faces[face].glyphIndexesForChars(ascii.constData(), ascii.size(), m_ascii[face].data(), &n);
  }
}

void TerminalScreen::regrid() {
  int cols = std::clamp(int(width() / m_cw), 1, 1000);
  int rows = std::clamp(int(height() / m_ch), 1, 1000);
  if (width() < m_cw || height() < m_ch) cols = rows = 0;
  if (cols == m_cols && rows == m_rows) return;
  m_cols = cols;
  m_rows = rows;
  {
    QMutexLocker lock(&m_lock);
    if (m_term != nullptr && cols > 0) {
      ghostty_terminal_resize(m_term, uint16_t(cols), uint16_t(rows), uint32_t(cellWidth()), uint32_t(cellHeight()));
      m_toldWidth = cellWidth();
      m_toldHeight = cellHeight();
    }
  }
  if (m_term == nullptr && cols > 0) create();
  emit gridChanged();
  update();
}

void TerminalScreen::geometryChange(const QRectF& now, const QRectF& before) {
  QQuickPaintedItem::geometryChange(now, before);
  if (now.size() != before.size()) regrid();
}

void TerminalScreen::create() {
  QMutexLocker lock(&m_lock);
  if (m_cols == 0) return;
  if (ghostty_terminal_new(nullptr, &m_term, uint16_t(m_cols), uint16_t(m_rows)) != GHOSTTY_SUCCESS ||
      ghostty_render_state_new(nullptr, &m_render) != GHOSTTY_SUCCESS ||
      ghostty_render_state_row_iterator_new(nullptr, &m_rowIt) != GHOSTTY_SUCCESS ||
      ghostty_render_state_row_cells_new(nullptr, &m_cells) != GHOSTTY_SUCCESS ||
      ghostty_render_state_image_iterator_new(nullptr, &m_images) != GHOSTTY_SUCCESS || ghostty_key_encoder_new(nullptr, &m_keys) != GHOSTTY_SUCCESS ||
      ghostty_key_event_new(nullptr, &m_key) != GHOSTTY_SUCCESS || ghostty_mouse_encoder_new(nullptr, &m_mouse) != GHOSTTY_SUCCESS ||
      ghostty_mouse_event_new(nullptr, &m_wheel) != GHOSTTY_SUCCESS) {
    lock.unlock();
    destroy();
    return;
  }
  ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_USERDATA, this);
  ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_WRITE_PTY, reinterpret_cast<const void*>(OnTerminalWrite));
  ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_TITLE_CHANGED, reinterpret_cast<const void*>(OnTerminalTitle));
  size_t lines = 10000;
  ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_SCROLLBACK_MAX_LINES, &lines);
  GhosttyColorRgb f = Rgb(m_fg), b = Rgb(m_bg), c = Rgb(m_cursor);
  ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_COLOR_FOREGROUND, &f);
  ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_COLOR_BACKGROUND, &b);
  ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_COLOR_CURSOR, &c);
  GhosttyColorRgb colors[256];
  if (!m_ansi.isEmpty() && ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_COLOR_PALETTE_DEFAULT, colors) == GHOSTTY_SUCCESS) {
    for (int i = 0; i < std::min<int>(m_ansi.size(), 256); i++) colors[i] = Rgb(m_ansi[i].value<QColor>());
    ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_COLOR_PALETTE, colors);
  }
  ghostty_terminal_resize(m_term, uint16_t(m_cols), uint16_t(m_rows), uint32_t(cellWidth()), uint32_t(cellHeight()));
  m_toldWidth = cellWidth();
  m_toldHeight = cellHeight();
}

void TerminalScreen::destroy() {
  QMutexLocker lock(&m_lock);
  ghostty_tracked_grid_ref_free(m_anchor);
  m_anchor = nullptr;
  m_pendingPress.clear();
  m_pressedPictures.clear();
  m_hasSelection = false;
  ghostty_search_free(m_search);
  m_search = nullptr;
  ghostty_mouse_event_free(m_wheel);
  ghostty_mouse_encoder_free(m_mouse);
  ghostty_key_event_free(m_key);
  ghostty_key_encoder_free(m_keys);
  ghostty_render_state_image_iterator_free(m_images);
  ghostty_render_state_row_cells_free(m_cells);
  ghostty_render_state_row_iterator_free(m_rowIt);
  ghostty_render_state_free(m_render);
  ghostty_terminal_free(m_term);
  m_wheel = nullptr;
  m_mouse = nullptr;
  m_key = nullptr;
  m_keys = nullptr;
  m_images = nullptr;
  m_pictures.clear();
  m_cells = nullptr;
  m_rowIt = nullptr;
  m_render = nullptr;
  m_painted.clear();
  m_term = nullptr;
  m_replies.clear();
}

void TerminalScreen::reset() {
  const bool had = m_hasSelection;
  destroy();
  create();
  if (had) emit selectionChanged();
  if (!m_title.isEmpty()) {
    m_title.clear();
    emit titleChanged();
  }
  noteScroll();
  update();
}

void TerminalScreen::feed(const QByteArray& data) {
  QByteArray replies;
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr) return;
    ghostty_terminal_vt_write(m_term, reinterpret_cast<const uint8_t*>(data.constData()), size_t(data.size()));
    replies.swap(m_replies);
  }
  if (!replies.isEmpty()) emit input(replies, true);
  noteScroll();
  update();
}

void TerminalScreen::noteScroll() {
  bool active = true;
  {
    QMutexLocker lock(&m_lock);
    if (m_term != nullptr) ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_VIEWPORT_ACTIVE, &active);
  }
  if (m_scrolledBack == !active) return;
  m_scrolledBack = !active;
  emit scrolled();
}

void TerminalScreen::scrollToBottom() {
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr) return;
    GhosttyTerminalScrollViewport sv{};
    sv.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_BOTTOM;
    ghostty_terminal_scroll_viewport(m_term, sv);
  }
  noteScroll();
  update();
}

void TerminalScreen::scrollToTop() {
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr) return;
    GhosttyTerminalScrollViewport sv{};
    sv.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_TOP;
    ghostty_terminal_scroll_viewport(m_term, sv);
  }
  noteScroll();
  update();
}

QVariantMap TerminalScreen::extent() {
  GhosttyTerminalScrollbar bar{};
  QMutexLocker lock(&m_lock);
  if (m_term != nullptr) ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_SCROLLBAR, &bar);
  return {{"total", qulonglong(bar.total)}, {"offset", qulonglong(bar.offset)}, {"len", qulonglong(bar.len)}};
}

void TerminalScreen::scrollTo(int row) {
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr) return;
    GhosttyTerminalScrollViewport sv{};
    sv.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_ROW;
    sv.value.row = size_t(std::max(0, row));
    ghostty_terminal_scroll_viewport(m_term, sv);
  }
  noteScroll();
  update();
}

void TerminalScreen::scroll(int rows) {
  QByteArray out = wheel(rows, std::max(0, m_cols / 2), std::max(0, m_rows / 2));
  if (!out.isEmpty()) emit input(out, false);
}

void TerminalScreen::paste(const QString& text) {
  QByteArray out;
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr || text.isEmpty()) return;
    QByteArray data = text.toUtf8();
    GhosttyTerminalModeConfig mode{GHOSTTY_MODE_BRACKETED_PASTE, false};
    ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_MODE, &mode);
    size_t needed = 0;
    ghostty_paste_encode(data.data(), size_t(data.size()), mode.value, nullptr, 0, &needed);
    out.resize(qsizetype(needed));
    size_t written = 0;
    if (ghostty_paste_encode(data.data(), size_t(data.size()), mode.value, reinterpret_cast<uint8_t*>(out.data()), size_t(out.size()), &written) !=
        GHOSTTY_SUCCESS)
      return;
    out.resize(qsizetype(written));
  }
  scrollToBottom();
  if (!out.isEmpty()) emit input(out, false);
}

QString TerminalScreen::text() {
  QMutexLocker lock(&m_lock);
  if (m_term == nullptr) return {};
  GhosttyFormatter f = nullptr;
  if (ghostty_formatter_terminal_new(nullptr, &f, m_term) != GHOSTTY_SUCCESS) return {};
  bool yes = true;
  ghostty_formatter_set(f, GHOSTTY_FORMATTER_OPT_UNWRAP, &yes);
  ghostty_formatter_set(f, GHOSTTY_FORMATTER_OPT_TRIM, &yes);
  uint8_t* buf = nullptr;
  size_t len = 0;
  QString out;
  if (ghostty_formatter_format_alloc(f, nullptr, &buf, &len) == GHOSTTY_SUCCESS && buf != nullptr) {
    out = Plain(buf, len);
    ghostty_free(nullptr, buf, len);
  }
  ghostty_formatter_free(f);
  return out;
}

static GhosttyPoint ViewportPoint(QPoint cell) {
  GhosttyPoint p{};
  p.tag = GHOSTTY_POINT_TAG_VIEWPORT;
  p.value.coordinate.x = uint16_t(cell.x());
  p.value.coordinate.y = uint32_t(cell.y());
  return p;
}

QPoint TerminalScreen::cellAt(QPointF at) const {
  return QPoint(std::clamp(int(at.x() / m_cw), 0, std::max(0, m_cols - 1)), std::clamp(int(at.y() / m_ch), 0, std::max(0, m_rows - 1)));
}

QVariantMap TerminalScreen::readFile(const QUrl& url) {
  const QFileInfo info(url.toLocalFile());
  QVariantMap out{{QStringLiteral("name"), info.fileName().isEmpty() ? url.fileName() : info.fileName()}};
  // The daemon takes 8 MB of base64 (src/terminal.ts MAX_PUT): 6 MB of file.
  constexpr qint64 most = 6 * 1024 * 1024;
  if (!url.isLocalFile() || !info.isFile()) out[QStringLiteral("error")] = QStringLiteral("not a file");
  else if (info.size() > most) out[QStringLiteral("error")] = QStringLiteral("files go up to 6 MB");
  else {
    QFile f(info.filePath());
    if (!f.open(QIODevice::ReadOnly)) out[QStringLiteral("error")] = f.errorString();
    else out[QStringLiteral("data")] = QString::fromLatin1(f.readAll().toBase64());
  }
  return out;
}

QVariantList TerminalScreen::clipboardFiles() {
  QVariantList out;
  const QMimeData* md = QGuiApplication::clipboard()->mimeData();
  if (md == nullptr) return out;
  if (md->hasUrls()) {
    for (const QUrl& url : md->urls())
      if (url.isLocalFile()) out.append(readFile(url));
    if (!out.isEmpty()) return out;
  }
  // A screenshot tool copies PNG bytes; any other image is made one. Past put's 6 MB it goes as a JPEG.
  QByteArray bytes;
  QString kind = QStringLiteral("png");
  if (md->hasFormat(QStringLiteral("image/png"))) bytes = md->data(QStringLiteral("image/png"));
  if (bytes.isEmpty()) {
    QImage image;
    if (md->hasImage()) image = qvariant_cast<QImage>(md->imageData());
    for (const QString& f : md->formats())
      if (image.isNull() && f.startsWith(QStringLiteral("image/"))) image = QImage::fromData(md->data(f));
    if (!image.isNull()) {
      QBuffer b(&bytes);
      b.open(QIODevice::WriteOnly);
      image.save(&b, "PNG");
    }
  }
  if (bytes.isEmpty()) return out;
  constexpr qsizetype most = 6 * 1024 * 1024;
  if (bytes.size() > most) {
    const QImage image = QImage::fromData(bytes);
    QByteArray jpeg;
    QBuffer b(&jpeg);
    b.open(QIODevice::WriteOnly);
    if (!image.isNull() && image.save(&b, "JPEG", 88)) {
      bytes = jpeg;
      kind = QStringLiteral("jpg");
    }
  }
  const QString name = QStringLiteral("clipboard-%1.%2").arg(QDateTime::currentDateTime().toString(QStringLiteral("yyyyMMdd-HHmmss")), kind);
  QVariantMap file{{QStringLiteral("name"), name}};
  if (bytes.size() > most) file[QStringLiteral("error")] = QStringLiteral("files go up to 6 MB");
  else file[QStringLiteral("data")] = QString::fromLatin1(bytes.toBase64());
  out.append(file);
  return out;
}

QVariantMap TerminalScreen::find(const QString& needle, int step) {
  QVariantMap out{{QStringLiteral("total"), 0}, {QStringLiteral("index"), -1}};
  bool chosen = false;
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr) return out;
    if (m_search == nullptr && ghostty_search_new(nullptr, &m_search, m_term) != GHOSTTY_SUCCESS) {
      m_search = nullptr;
      return out;
    }
    const QByteArray bytes = needle.toUtf8();
    const GhosttyString text{reinterpret_cast<const uint8_t*>(bytes.constData()), size_t(bytes.size())};
    // The same needle keeps its results and its place; a new one starts over.
    ghostty_search_set(m_search, GHOSTTY_SEARCH_OPT_NEEDLE, bytes.isEmpty() ? nullptr : &text);
    if (!bytes.isEmpty()) {
      ghostty_search_run(m_search);
      size_t index = 0;
      const bool placed = ghostty_search_get(m_search, GHOSTTY_SEARCH_DATA_SELECTED_INDEX, &index) == GHOSTTY_SUCCESS;
      GhosttyResult r = GHOSTTY_SUCCESS;
      if (step > 0 || !placed) r = ghostty_search_select_next(m_search);
      else if (step < 0) r = ghostty_search_select_prev(m_search);
      GhosttySelection match{};
      if (r == GHOSTTY_SUCCESS && ghostty_search_get(m_search, GHOSTTY_SEARCH_DATA_SELECTED_MATCH, &match) == GHOSTTY_SUCCESS)
        chosen = ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_SELECTION, &match) == GHOSTTY_SUCCESS;
      size_t total = 0;
      ghostty_search_get(m_search, GHOSTTY_SEARCH_DATA_TOTAL_MATCHES, &total);
      out[QStringLiteral("total")] = qulonglong(total);
      if (chosen && ghostty_search_get(m_search, GHOSTTY_SEARCH_DATA_SELECTED_INDEX, &index) == GHOSTTY_SUCCESS)
        out[QStringLiteral("index")] = qulonglong(index);
    }
    if (!chosen) ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_SELECTION, nullptr);
  }
  if (chosen != m_hasSelection) {
    m_hasSelection = chosen;
    emit selectionChanged();
  }
  noteScroll();
  update();
  return out;
}

QString TerminalScreen::linkAt(qreal x, qreal y) {
  QMutexLocker lock(&m_lock);
  GhosttyGridRef ref{};
  if (m_term == nullptr || ghostty_terminal_grid_ref(m_term, ViewportPoint(cellAt(QPointF(x, y))), &ref) != GHOSTTY_SUCCESS) return {};
  size_t len = 0;
  if (ghostty_grid_ref_hyperlink_uri(&ref, nullptr, 0, &len) == GHOSTTY_OUT_OF_SPACE && len > 0 && len <= 8192) {
    QByteArray uri(qsizetype(len), Qt::Uninitialized);
    if (ghostty_grid_ref_hyperlink_uri(&ref, reinterpret_cast<uint8_t*>(uri.data()), len, &len) == GHOSTTY_SUCCESS)
      return QString::fromUtf8(uri.constData(), qsizetype(len));
  }
  // Brackets stay inside the run, since links hold them; linkIn trims the ones that only close a sentence.
  static const uint32_t bounds[] = {' ', '\t', '"', '\'', '<', '>', '`', '|', 0x2502};
  GhosttyTerminalSelectWordOptions o = GHOSTTY_INIT_SIZED(GhosttyTerminalSelectWordOptions);
  o.ref = ref;
  o.boundary_codepoints = bounds;
  o.boundary_codepoints_len = sizeof(bounds) / sizeof(bounds[0]);
  GhosttySelection word{};
  if (ghostty_terminal_select_word(m_term, &o, &word) != GHOSTTY_SUCCESS) return {};
  GhosttyFormatter f = nullptr;
  if (ghostty_formatter_terminal_new(nullptr, &f, m_term) != GHOSTTY_SUCCESS) return {};
  bool yes = true;
  ghostty_formatter_set(f, GHOSTTY_FORMATTER_OPT_UNWRAP, &yes);
  ghostty_formatter_set(f, GHOSTTY_FORMATTER_OPT_TRIM, &yes);
  ghostty_formatter_set(f, GHOSTTY_FORMATTER_OPT_SELECTION, &word);
  uint8_t* buf = nullptr;
  QString out;
  if (ghostty_formatter_format_alloc(f, nullptr, &buf, &len) == GHOSTTY_SUCCESS && buf != nullptr) {
    out = QString::fromUtf8(reinterpret_cast<const char*>(buf), qsizetype(len)).remove(QLatin1Char('\n'));
    ghostty_free(nullptr, buf, len);
  }
  ghostty_formatter_free(f);
  return out;
}

// The selection, else the whole screen and its history.
void TerminalScreen::copy() {
  const QString chosen = m_hasSelection ? selectedText() : QString();
  QGuiApplication::clipboard()->setText(chosen.isEmpty() ? text() : chosen);
}

// Files on the clipboard go to the pane to send; false when it holds none.
bool TerminalScreen::pasteFiles() {
  const QVariantList files = clipboardFiles();
  if (files.isEmpty()) return false;
  emit filesPasted(files);
  return true;
}

QString TerminalScreen::selectedText() {
  QMutexLocker lock(&m_lock);
  if (m_term == nullptr) return {};
  GhosttySelection sel{};
  if (ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_SELECTION, &sel) != GHOSTTY_SUCCESS) return {};
  GhosttyFormatter f = nullptr;
  if (ghostty_formatter_terminal_new(nullptr, &f, m_term) != GHOSTTY_SUCCESS) return {};
  bool yes = true;
  ghostty_formatter_set(f, GHOSTTY_FORMATTER_OPT_UNWRAP, &yes);
  ghostty_formatter_set(f, GHOSTTY_FORMATTER_OPT_TRIM, &yes);
  ghostty_formatter_set(f, GHOSTTY_FORMATTER_OPT_SELECTION, &sel);
  uint8_t* buf = nullptr;
  size_t len = 0;
  QString out;
  if (ghostty_formatter_format_alloc(f, nullptr, &buf, &len) == GHOSTTY_SUCCESS && buf != nullptr) {
    out = Plain(buf, len);
    ghostty_free(nullptr, buf, len);
  }
  ghostty_formatter_free(f);
  return out;
}

void TerminalScreen::clearSelection() {
  {
    QMutexLocker lock(&m_lock);
    if (m_term != nullptr) ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_SELECTION, nullptr);
  }
  selected(false);
  update();
}

// ANY: whether there is a selection now. Only completed mouse selections are copied, never find matches.
void TerminalScreen::selected(bool any) {
  if (any) {
    const QString text = selectedText();
    if (!text.isEmpty()) {
      auto* clipboard = QGuiApplication::clipboard();
      clipboard->setText(text);
      if (clipboard->supportsSelection()) clipboard->setText(text, QClipboard::Selection);
    }
  }
  if (any == m_hasSelection) return;
  m_hasSelection = any;
  emit selectionChanged();
}

// The word (or with LINE, the line) under CELL, as Ghostty bounds them.
void TerminalScreen::selectAround(QPoint cell, bool line) {
  bool ok = false;
  {
    QMutexLocker lock(&m_lock);
    GhosttyGridRef ref{};
    if (m_term == nullptr || ghostty_terminal_grid_ref(m_term, ViewportPoint(cell), &ref) != GHOSTTY_SUCCESS) return;
    GhosttySelection sel{};
    GhosttyResult r;
    if (line) {
      GhosttyTerminalSelectLineOptions o = GHOSTTY_INIT_SIZED(GhosttyTerminalSelectLineOptions);
      o.ref = ref;
      r = ghostty_terminal_select_line(m_term, &o, &sel);
    } else {
      GhosttyTerminalSelectWordOptions o = GHOSTTY_INIT_SIZED(GhosttyTerminalSelectWordOptions);
      o.ref = ref;
      r = ghostty_terminal_select_word(m_term, &o, &sel);
    }
    ok = r == GHOSTTY_SUCCESS && ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_SELECTION, &sel) == GHOSTTY_SUCCESS;
    ghostty_tracked_grid_ref_free(m_anchor);
    m_anchor = nullptr;
  }
  if (ok) selected(true);
  update();
}

// June's own shortcuts (Alt+1 to 5 and the like) would take keys a program in the terminal needs; while the terminal
// has focus, every key goes to it, the clipboard's included.
bool TerminalScreen::event(QEvent* event) {
  if (event->type() == QEvent::ShortcutOverride) {
    event->accept();
    return true;
  }
  return QQuickPaintedItem::event(event);
}

void TerminalScreen::keyPressEvent(QKeyEvent* event) {
  const auto m = event->modifiers() & (Qt::ControlModifier | Qt::ShiftModifier | Qt::AltModifier | Qt::MetaModifier);
  const int k = event->key();
  // The clipboard as in Jon's Herdr app: Super+C and Ctrl+Insert copy, Super+V and Shift+Insert paste (an image or
  // copied files as files), and every other Ctrl key is the program's. Ctrl+V pastes only an image or files, and
  // otherwise reaches the program.
  if ((m == Qt::MetaModifier && k == Qt::Key_C) || (m == Qt::ControlModifier && k == Qt::Key_Insert)) {
    copy();
    event->accept();
    return;
  }
  if ((m == Qt::MetaModifier && k == Qt::Key_V) || (m == Qt::ShiftModifier && k == Qt::Key_Insert)) {
    if (!pasteFiles()) paste(QGuiApplication::clipboard()->text());
    event->accept();
    return;
  }
  if (m == Qt::ControlModifier && k == Qt::Key_V && pasteFiles()) {
    event->accept();
    return;
  }
  if (m == Qt::ShiftModifier && (event->key() == Qt::Key_PageUp || event->key() == Qt::Key_PageDown)) {
    QByteArray out = wheel(event->key() == Qt::Key_PageUp ? -std::max(1, m_rows - 1) : std::max(1, m_rows - 1), 0, 0);
    if (!out.isEmpty()) emit input(out, false);
    event->accept();
    return;
  }
  // Typing puts a selection away, as in Ghostty; a modifier alone does not.
  if (m_hasSelection && !IsModifier(event->key())) clearSelection();
  key(event, event->isAutoRepeat() ? GHOSTTY_KEY_ACTION_REPEAT : GHOSTTY_KEY_ACTION_PRESS);
}

void TerminalScreen::keyReleaseEvent(QKeyEvent* event) {
  if (event->isAutoRepeat()) return;
  key(event, GHOSTTY_KEY_ACTION_RELEASE);
}

void TerminalScreen::press(int k, int modifiers, const QString& text) {
  QKeyEvent e(QEvent::KeyPress, k, Qt::KeyboardModifiers(modifiers), text);
  key(&e, GHOSTTY_KEY_ACTION_PRESS);
}

void TerminalScreen::key(QKeyEvent* event, GhosttyKeyAction action) {
  event->accept();
  if (IsModifier(event->key())) return;
  quint32 scan = event->nativeScanCode();
  Physical p = scan > 8 ? FromEvdev(scan - 8) : Physical{GHOSTTY_KEY_UNIDENTIFIED, 0};
  if (p.key == GHOSTTY_KEY_UNIDENTIFIED) p = FromQt(event->key());
  const GhosttyMods mods = Mods(event->modifiers());
  // What the key types, without control characters: Ctrl and Alt combinations are the encoder's to spell.
  QString typed = event->text();
  if ((mods & (GHOSTTY_MODS_CTRL | GHOSTTY_MODS_ALT | GHOSTTY_MODS_SUPER)) != 0 || (!typed.isEmpty() && typed.at(0).unicode() < 0x20) ||
      typed == QStringLiteral("\x7f"))
    typed.clear();
  if (p.key == GHOSTTY_KEY_UNIDENTIFIED && typed.isEmpty()) return;
  QByteArray utf8 = typed.toUtf8();
  QByteArray out;
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr) return;
    if (action != GHOSTTY_KEY_ACTION_RELEASE) {
      GhosttyTerminalScrollViewport sv{};
      sv.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_BOTTOM;
      ghostty_terminal_scroll_viewport(m_term, sv);
    }
    ghostty_key_encoder_set_from_terminal(m_keys, m_term);
    ghostty_key_event_set_action(m_key, action);
    ghostty_key_event_set_key(m_key, p.key);
    ghostty_key_event_set_mods(m_key, mods);
    ghostty_key_event_set_consumed_mods(m_key, !utf8.isEmpty() ? (mods & GHOSTTY_MODS_SHIFT) : 0);
    ghostty_key_event_set_utf8(m_key, GhosttyString{reinterpret_cast<const uint8_t*>(utf8.constData()), size_t(utf8.size())});
    ghostty_key_event_set_unshifted_codepoint(m_key, p.unshifted);
    uint8_t buf[128];
    size_t written = 0;
    if (ghostty_key_encoder_encode(m_keys, m_key, buf, sizeof(buf), &written) == GHOSTTY_SUCCESS)
      out = QByteArray(reinterpret_cast<const char*>(buf), qsizetype(written));
    ghostty_key_event_set_utf8(m_key, GhosttyString{reinterpret_cast<const uint8_t*>(""), 0});
  }
  noteScroll();
  update();
  if (!out.isEmpty()) emit input(out, false);
}

// ROWS rows at cell (COL, ROW), negative toward older lines, as a terminal's scroll wheel: wheel events when the program
// asked for the mouse, arrow keys in the alternate screen (which has no history), else the local history.
QByteArray TerminalScreen::wheel(int rows, int col, int row) {
  QByteArray out;
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr || rows == 0) return out;
    uint8_t buf[64];
    size_t written = 0;
    const int count = std::min(std::abs(rows), 50);
    bool tracking = false;
    ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_MOUSE_TRACKING, &tracking);
    GhosttyTerminalScreen screen = GHOSTTY_TERMINAL_SCREEN_PRIMARY;
    ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_ACTIVE_SCREEN, &screen);
    if (tracking) {
      ghostty_mouse_encoder_set_from_terminal(m_mouse, m_term);
      GhosttyMouseEncoderSize size = GHOSTTY_INIT_SIZED(GhosttyMouseEncoderSize);
      size.screen_width = uint32_t(m_cols * cellWidth());
      size.screen_height = uint32_t(m_rows * cellHeight());
      size.cell_width = uint32_t(cellWidth());
      size.cell_height = uint32_t(cellHeight());
      ghostty_mouse_encoder_set(m_mouse, GHOSTTY_MOUSE_ENCODER_OPT_SIZE, &size);
      ghostty_mouse_event_set_action(m_wheel, GHOSTTY_MOUSE_ACTION_PRESS);
      ghostty_mouse_event_set_button(m_wheel, rows < 0 ? GHOSTTY_MOUSE_BUTTON_FOUR : GHOSTTY_MOUSE_BUTTON_FIVE);
      ghostty_mouse_event_set_mods(m_wheel, 0);
      ghostty_mouse_event_set_position(m_wheel, GhosttyMousePosition{float(col * cellWidth()) + 1.0f, float(row * cellHeight()) + 1.0f});
      for (int i = 0; i < count; i++)
        if (ghostty_mouse_encoder_encode(m_mouse, m_wheel, buf, sizeof(buf), &written) == GHOSTTY_SUCCESS)
          out.append(reinterpret_cast<const char*>(buf), qsizetype(written));
    } else if (screen == GHOSTTY_TERMINAL_SCREEN_ALTERNATE) {
      ghostty_key_encoder_set_from_terminal(m_keys, m_term);
      ghostty_key_event_set_action(m_key, GHOSTTY_KEY_ACTION_PRESS);
      ghostty_key_event_set_key(m_key, rows < 0 ? GHOSTTY_KEY_ARROW_UP : GHOSTTY_KEY_ARROW_DOWN);
      ghostty_key_event_set_mods(m_key, 0);
      ghostty_key_event_set_consumed_mods(m_key, 0);
      ghostty_key_event_set_utf8(m_key, GhosttyString{reinterpret_cast<const uint8_t*>(""), 0});
      ghostty_key_event_set_unshifted_codepoint(m_key, 0);
      for (int i = 0; i < count; i++)
        if (ghostty_key_encoder_encode(m_keys, m_key, buf, sizeof(buf), &written) == GHOSTTY_SUCCESS)
          out.append(reinterpret_cast<const char*>(buf), qsizetype(written));
    } else {
      GhosttyTerminalScrollViewport sv{};
      sv.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_DELTA;
      sv.value.delta = rows;
      ghostty_terminal_scroll_viewport(m_term, sv);
    }
  }
  noteScroll();
  update();
  return out;
}

// A button or drag at CELL for a program that asked for the mouse (Emacs's xterm-mouse-mode, vim's mouse=a), encoded
// as it asked; empty when it did not, or with Shift held, which keeps the click for selecting here, as in Ghostty.
QByteArray TerminalScreen::mouseReport(GhosttyMouseAction action, Qt::MouseButton button, Qt::KeyboardModifiers mods, QPoint cell, bool anyPressed) {
  QByteArray out;
  if (mods & Qt::ShiftModifier) return out;
  QMutexLocker lock(&m_lock);
  if (m_term == nullptr) return out;
  bool tracking = false;
  ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_MOUSE_TRACKING, &tracking);
  if (!tracking) return out;
  ghostty_mouse_encoder_set_from_terminal(m_mouse, m_term);
  GhosttyMouseEncoderSize size = GHOSTTY_INIT_SIZED(GhosttyMouseEncoderSize);
  size.screen_width = uint32_t(m_cols * cellWidth());
  size.screen_height = uint32_t(m_rows * cellHeight());
  size.cell_width = uint32_t(cellWidth());
  size.cell_height = uint32_t(cellHeight());
  ghostty_mouse_encoder_set(m_mouse, GHOSTTY_MOUSE_ENCODER_OPT_SIZE, &size);
  ghostty_mouse_encoder_set(m_mouse, GHOSTTY_MOUSE_ENCODER_OPT_ANY_BUTTON_PRESSED, &anyPressed);
  ghostty_mouse_event_set_action(m_wheel, action);
  const GhosttyMouseButton b = button == Qt::LeftButton ? GHOSTTY_MOUSE_BUTTON_LEFT : button == Qt::RightButton ? GHOSTTY_MOUSE_BUTTON_RIGHT
                             : button == Qt::MiddleButton ? GHOSTTY_MOUSE_BUTTON_MIDDLE : GHOSTTY_MOUSE_BUTTON_UNKNOWN;
  if (b == GHOSTTY_MOUSE_BUTTON_UNKNOWN) ghostty_mouse_event_clear_button(m_wheel);
  else ghostty_mouse_event_set_button(m_wheel, b);
  ghostty_mouse_event_set_mods(m_wheel, Mods(mods));
  ghostty_mouse_event_set_position(m_wheel, GhosttyMousePosition{float(cell.x() * cellWidth()) + 1.0f, float(cell.y() * cellHeight()) + 1.0f});
  uint8_t buf[64];
  size_t written = 0;
  if (ghostty_mouse_encoder_encode(m_mouse, m_wheel, buf, sizeof(buf), &written) == GHOSTTY_SUCCESS)
    out.append(reinterpret_cast<const char*>(buf), qsizetype(written));
  return out;
}

// A press for the program, when it asked for the mouse: true when it took it.
bool TerminalScreen::reportPress(QMouseEvent* event) {
  const QPoint cell = cellAt(event->position());
  const QByteArray out = mouseReport(GHOSTTY_MOUSE_ACTION_PRESS, event->button(), event->modifiers(), cell, true);
  if (out.isEmpty()) return false;
  m_reporting = true;
  m_reportCell = cell;
  m_doubleAt.invalidate();
  if (m_hasSelection) clearSelection();
  emit input(out, false);
  return true;
}

void TerminalScreen::wheelEvent(QWheelEvent* event) {
  event->accept();
  // A touchpad reports pixels; a wheel reports eighths of a degree, 120 to a notch, three lines to a notch.
  qreal lines = !event->pixelDelta().isNull() ? -event->pixelDelta().y() / m_ch : -event->angleDelta().y() / 120.0 * 3;
  m_wheelRest += lines;
  int whole = int(m_wheelRest);
  if (whole == 0) return;
  m_wheelRest -= whole;
  QPointF at = event->position();
  QByteArray out = wheel(whole, std::clamp(int(at.x() / m_cw), 0, std::max(0, m_cols - 1)), std::clamp(int(at.y() / m_ch), 0, std::max(0, m_rows - 1)));
  if (!out.isEmpty()) emit input(out, false);
}

// Take cheap references to the last painted pixels on press. A drag can still select, and only a tap encodes them.
void TerminalScreen::picturePress(QPointF at) {
  QMutexLocker lock(&m_lock);
  if (m_painted.empty() || at.x() < 0 || at.y() < 0 || at.x() >= m_cols * m_cw || at.y() >= m_rows * m_ch) return;
  const QPoint pixel(int(at.x() * m_toldWidth / m_cw), int(at.y() * m_toldHeight / m_ch));
  const auto hit = std::find_if(m_painted.crbegin(), m_painted.crend(), [&](const Picture& a) {
    return a.place.contains(pixel) && !m_pictures.value(a.id).second.isNull();
  });
  if (hit == m_painted.crend()) return;
  // Kitty has no album IDs. Group visible siblings on this line, once each even for split placeholder strips.
  std::vector<const Picture*> line;
  for (const Picture& a : m_painted)
    if (a.place.top() <= pixel.y() && pixel.y() <= a.place.bottom() && a.place.right() >= 0 && a.place.left() < m_cols * m_toldWidth)
      line.push_back(&a);
  std::stable_sort(line.begin(), line.end(), [](auto a, auto b) { return a->place.left() < b->place.left(); });
  QSet<uint32_t> seen;
  for (const Picture* a : line) {
    const auto image = m_pictures.value(a->id).second;
    if (image.isNull() || seen.contains(a->id)) continue;
    seen.insert(a->id);
    if (a->id == hit->id) m_pressedIndex = m_pressedPictures.size();
    m_pressedPictures.append(image);
  }
}

// Read the strip's decoded images before the Image item crops them to fit its tile. No file lookup or second download.
QVariantList TerminalScreen::pictureSamples(const QVariantList& strip) {
  const auto shown = m_pressedPictures.isEmpty() ? m_tappedPictures : m_pressedPictures;
  if (strip.isEmpty() || shown.isEmpty()) return {};
  auto sample = [](const QImage& image) {
    const auto small = image.scaled(32, 32, Qt::IgnoreAspectRatio, Qt::SmoothTransformation).convertToFormat(QImage::Format_ARGB32);
    QVariantList pixels;
    pixels.reserve(1024);
    for (int y = 0; y < small.height(); ++y)
      for (int x = 0; x < small.width(); ++x) pixels.append(int(small.pixel(x, y)));
    return QVariantMap{{"aspect", double(image.width()) / image.height()}, {"pixels", pixels}};
  };
  QVariantList samples;
  for (const auto& item : strip) {
    auto* shot = qobject_cast<QQuickImageBase*>(item.value<QObject*>());
    if (!shot || shot->status() != QQuickImageBase::Ready || shot->image().isNull()) return {};
    samples.append(sample(shot->image()));
  }
  QVariantList tiles;
  for (const auto& image : shown) tiles.append(sample(image));
  return {tiles, samples};
}

QVariantMap TerminalScreen::tappedPicture() {
  if (m_pressedPictures.isEmpty()) return {};
  QVariantList set;
  for (const auto& image : std::as_const(m_pressedPictures)) {
    QByteArray png;
    QBuffer buffer(&png);
    buffer.open(QIODevice::WriteOnly);
    image.save(&buffer, "PNG");
    set.append(QVariantMap{{"kind", "picture"}, {"name", "Terminal image"}, {"terminalKey", QString::number(image.cacheKey())},
                           {"url", QStringLiteral("data:image/png;base64,") + QString::fromLatin1(png.toBase64())}});
  }
  m_tappedPictures = std::exchange(m_pressedPictures, {});
  QVariantMap item = set.at(m_pressedIndex).toMap();
  item.insert("set", set);
  item.insert("at", m_pressedIndex);
  return item;
}

void TerminalScreen::mousePressEvent(QMouseEvent* event) {
  forceActiveFocus(Qt::MouseFocusReason);
  event->accept();
  if (event->button() == Qt::LeftButton) {
    m_pendingPress.clear();
    m_pressedPictures.clear();
    if (event->modifiers() == Qt::NoModifier || event->modifiers() == Qt::ControlModifier) picturePress(event->position());
  }
  const bool picture = event->button() == Qt::LeftButton && !m_pressedPictures.isEmpty();
  // Ctrl+click opens a link, as in Ghostty, rather than starting a selection.
  if (!picture && event->button() == Qt::LeftButton && (event->modifiers() & (Qt::ControlModifier | Qt::ShiftModifier | Qt::AltModifier | Qt::MetaModifier)) == Qt::ControlModifier) {
    const QString text = linkAt(event->position().x(), event->position().y());
    if (!text.isEmpty()) {
      emit linkClicked(text);
      return;
    }
  }
  // A program that asked for the mouse gets the click (Emacs toggling a fold); Shift keeps it for selecting here.
  const bool local = m_localSelection && event->button() == Qt::LeftButton;
  if (!picture && !local && reportPress(event)) return;
  if (event->modifiers() == Qt::ControlModifier && event->button() == Qt::LeftButton) return;
  if (event->button() == Qt::MiddleButton) {
    paste(QGuiApplication::clipboard()->text(QClipboard::Selection));
    return;
  }
  if (event->button() != Qt::LeftButton) return;
  const QPoint cell = cellAt(event->position());
  const bool third = m_doubleAt.isValid() && m_doubleAt.elapsed() < QGuiApplication::styleHints()->mouseDoubleClickInterval() && cell == m_pressCell;
  m_doubleAt.invalidate();
  if (third) {
    selectAround(cell, true);
    return;
  }
  if (m_hasSelection) clearSelection();
  // A TUI may highlight a drag without ever offering its text to the desktop.
  // Keep the press until release so a drag never starts a second selection there.
  if (!picture && local) m_pendingPress = mouseReport(GHOSTTY_MOUSE_ACTION_PRESS, Qt::LeftButton, event->modifiers(), cell, true);
  m_pressCell = cell;
  QMutexLocker lock(&m_lock);
  ghostty_tracked_grid_ref_free(m_anchor);
  m_anchor = nullptr;
  if (m_term != nullptr) ghostty_terminal_grid_ref_track(m_term, ViewportPoint(cell), &m_anchor);
}

// A drag selects from where it started; past the top or bottom it scrolls the history (not a full-screen program's).
// Alt makes it a block.
void TerminalScreen::mouseMoveEvent(QMouseEvent* event) {
  event->accept();
  if (m_reporting) {
    const QPoint cell = cellAt(event->position());
    if (cell == m_reportCell) return;
    m_reportCell = cell;
    const Qt::MouseButton held = (event->buttons() & Qt::LeftButton) ? Qt::LeftButton : (event->buttons() & Qt::MiddleButton) ? Qt::MiddleButton
                               : (event->buttons() & Qt::RightButton) ? Qt::RightButton : Qt::NoButton;
    const QByteArray out = mouseReport(GHOSTTY_MOUSE_ACTION_MOTION, held, event->modifiers() & ~Qt::ShiftModifier, cell, held != Qt::NoButton);
    if (!out.isEmpty()) emit input(out, false);
    return;
  }
  if (!(event->buttons() & Qt::LeftButton) || m_anchor == nullptr) return;
  const QPointF at = event->position();
  const QPoint cell = cellAt(at);
  bool ok = false;
  {
    QMutexLocker lock(&m_lock);
    if (m_term == nullptr) return;
    const int edge = at.y() < 0 ? -1 : at.y() >= m_rows * m_ch ? 1 : 0;
    GhosttyTerminalScreen screen = GHOSTTY_TERMINAL_SCREEN_PRIMARY;
    ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_ACTIVE_SCREEN, &screen);
    if (edge != 0 && screen == GHOSTTY_TERMINAL_SCREEN_PRIMARY) {
      GhosttyTerminalScrollViewport sv{};
      sv.tag = GHOSTTY_TERMINAL_SCROLL_VIEWPORT_DELTA;
      sv.value.delta = edge;
      ghostty_terminal_scroll_viewport(m_term, sv);
    }
    if (!m_hasSelection && edge == 0 && cell == m_pressCell) return;
    GhosttyGridRef start{}, end{};
    if (ghostty_tracked_grid_ref_snapshot(m_anchor, &start) == GHOSTTY_SUCCESS && ghostty_terminal_grid_ref(m_term, ViewportPoint(cell), &end) == GHOSTTY_SUCCESS) {
      GhosttySelection sel{};
      sel.start = start;
      sel.end = end;
      sel.rectangle = (event->modifiers() & Qt::AltModifier) != 0;
      ok = ghostty_terminal_set(m_term, GHOSTTY_TERMINAL_OPT_SELECTION, &sel) == GHOSTTY_SUCCESS;
    }
  }
  if (ok && !m_hasSelection) {
    m_hasSelection = true;
    emit selectionChanged();
  }
  noteScroll();
  update();
}

void TerminalScreen::mouseReleaseEvent(QMouseEvent* event) {
  event->accept();
  if (m_reporting) {
    if (event->buttons() == Qt::NoButton) m_reporting = false;
    const QByteArray out = mouseReport(GHOSTTY_MOUSE_ACTION_RELEASE, event->button(), event->modifiers() & ~Qt::ShiftModifier, cellAt(event->position()), event->buttons() != Qt::NoButton);
    if (!out.isEmpty()) emit input(out, false);
    return;
  }
  if (event->button() != Qt::LeftButton) return;
  if (m_anchor != nullptr && m_hasSelection) selected(true);
  else if (!m_pendingPress.isEmpty()) {
    const auto release = mouseReport(GHOSTTY_MOUSE_ACTION_RELEASE, Qt::LeftButton, event->modifiers() & ~Qt::ShiftModifier, m_pressCell, false);
    if (!release.isEmpty()) emit input(m_pendingPress + release, false);
  }
  m_pendingPress.clear();
}

void TerminalScreen::mouseDoubleClickEvent(QMouseEvent* event) {
  forceActiveFocus(Qt::MouseFocusReason);
  event->accept();
  // Qt follows a second press with this as well: the program has had that press.
  if (m_reporting || (event->button() == Qt::LeftButton && !m_pressedPictures.isEmpty())) return;
  if ((!m_localSelection || event->button() != Qt::LeftButton) && reportPress(event)) return;
  if (event->button() != Qt::LeftButton) return;
  m_pendingPress.clear();
  m_pressCell = cellAt(event->position());
  selectAround(m_pressCell, false);
  m_doubleAt.start();
}

// Motion with no button, once a cell, for a program that asked for every motion (xterm's 1003, as Emacs does to
// highlight a TODO under the pointer); the encoder sends nothing for one that asked only for clicks or drags.
void TerminalScreen::hoverMoveEvent(QHoverEvent* event) {
  event->ignore();
  if (m_reporting) return;
  const QPoint cell = cellAt(event->position());
  if (cell == m_hoverCell) return;
  m_hoverCell = cell;
  const QByteArray out = mouseReport(GHOSTTY_MOUSE_ACTION_MOTION, Qt::NoButton, event->modifiers(), cell, false);
  if (!out.isEmpty()) emit input(out, false);
}

void TerminalScreen::focusInEvent(QFocusEvent* event) {
  QQuickPaintedItem::focusInEvent(event);
  update();
}

void TerminalScreen::focusOutEvent(QFocusEvent* event) {
  QQuickPaintedItem::focusOutEvent(event);
  update();
}

// The pictures on the viewport, in drawing order. One shown through placeholder cells comes as a strip a row; strips that
// continue each other are joined, so scaling leaves no seams. The phone's Pictures (june_terminal_jni.cpp) does the same.
std::vector<TerminalScreen::Picture> TerminalScreen::pictures() {
  std::vector<Picture> out;
  if (ghostty_render_state_get(m_render, GHOSTTY_RENDER_STATE_DATA_IMAGE_ITERATOR, &m_images) != GHOSTTY_SUCCESS) return out;
  while (ghostty_render_state_image_iterator_next(m_images)) {
    Picture a{};
    GhosttyImageProtocol protocol{};
    int32_t col = 0, row = 0;
    uint32_t dx = 0, dy = 0, w = 0, h = 0, sx = 0, sy = 0, sw = 0, sh = 0;
    const GhosttyRenderStateImageData keys[] = {
        GHOSTTY_RENDER_STATE_IMAGE_DATA_PROTOCOL,      GHOSTTY_RENDER_STATE_IMAGE_DATA_IMAGE_ID,      GHOSTTY_RENDER_STATE_IMAGE_DATA_IMAGE_GENERATION,
        GHOSTTY_RENDER_STATE_IMAGE_DATA_LAYER,         GHOSTTY_RENDER_STATE_IMAGE_DATA_Z,             GHOSTTY_RENDER_STATE_IMAGE_DATA_VIEWPORT_COL,
        GHOSTTY_RENDER_STATE_IMAGE_DATA_VIEWPORT_ROW,  GHOSTTY_RENDER_STATE_IMAGE_DATA_CELL_OFFSET_X, GHOSTTY_RENDER_STATE_IMAGE_DATA_CELL_OFFSET_Y,
        GHOSTTY_RENDER_STATE_IMAGE_DATA_PIXEL_WIDTH,   GHOSTTY_RENDER_STATE_IMAGE_DATA_PIXEL_HEIGHT,  GHOSTTY_RENDER_STATE_IMAGE_DATA_SOURCE_X,
        GHOSTTY_RENDER_STATE_IMAGE_DATA_SOURCE_Y,      GHOSTTY_RENDER_STATE_IMAGE_DATA_SOURCE_WIDTH,  GHOSTTY_RENDER_STATE_IMAGE_DATA_SOURCE_HEIGHT};
    void* values[] = {&protocol, &a.id, &a.generation, &a.layer, &a.z, &col, &row, &dx, &dy, &w, &h, &sx, &sy, &sw, &sh};
    if (ghostty_render_state_image_get_multi(m_images, std::size(keys), keys, values, nullptr) != GHOSTTY_SUCCESS || protocol != GHOSTTY_IMAGE_PROTOCOL_KITTY) continue;
    a.place = QRect(col * m_toldWidth + int(dx), row * m_toldHeight + int(dy), int(w), int(h));
    a.source = QRect(int(sx), int(sy), int(sw), int(sh));
    auto above = std::find_if(out.rbegin(), out.rend(), [&a](const Picture& b) {
      return b.id == a.id && b.layer == a.layer && b.z == a.z && b.place.x() == a.place.x() && b.place.width() == a.place.width() &&
             b.source.x() == a.source.x() && b.source.width() == a.source.width() && b.place.y() + b.place.height() == a.place.y() &&
             b.source.y() + b.source.height() == a.source.y();
    });
    if (above != out.rend()) {
      above->place.setHeight(above->place.height() + a.place.height());
      above->source.setHeight(above->source.height() + a.source.height());
    } else {
      out.push_back(a);
    }
  }
  std::stable_sort(out.begin(), out.end(), [](const Picture& a, const Picture& b) { return a.layer != b.layer ? a.layer < b.layer : a.z < b.z; });
  // Keep the pixels of these and no others: a picture scrolled away is read again.
  QHash<uint32_t, std::pair<uint64_t, QImage>> shown;
  for (const Picture& a : out) {
    if (shown.contains(a.id)) continue;
    const auto had = m_pictures.constFind(a.id);
    shown.insert(a.id, had != m_pictures.constEnd() && had->first == a.generation ? *had : std::pair(a.generation, image(a.id)));
  }
  m_pictures.swap(shown);
  return out;
}

// Image ID's pixels; null when the terminal no longer has it.
QImage TerminalScreen::image(uint32_t id) {
  GhosttyKittyGraphics graphics = nullptr;
  if (ghostty_terminal_get(m_term, GHOSTTY_TERMINAL_DATA_KITTY_GRAPHICS, &graphics) != GHOSTTY_SUCCESS) return {};
  GhosttyKittyGraphicsImage from = ghostty_kitty_graphics_image(graphics, id);
  uint32_t width = 0, height = 0;
  GhosttyKittyImageFormat format{};
  GhosttyString pixels{};
  if (from == nullptr || ghostty_kitty_graphics_image_get(from, GHOSTTY_KITTY_GRAPHICS_IMAGE_DATA_WIDTH, &width) != GHOSTTY_SUCCESS ||
      ghostty_kitty_graphics_image_get(from, GHOSTTY_KITTY_GRAPHICS_IMAGE_DATA_HEIGHT, &height) != GHOSTTY_SUCCESS ||
      ghostty_kitty_graphics_image_get(from, GHOSTTY_KITTY_GRAPHICS_IMAGE_DATA_FORMAT, &format) != GHOSTTY_SUCCESS ||
      ghostty_kitty_graphics_image_get(from, GHOSTTY_KITTY_GRAPHICS_IMAGE_DATA_PIXELS, &pixels) != GHOSTTY_SUCCESS)
    return {};
  const bool grey = format == GHOSTTY_KITTY_IMAGE_FORMAT_GRAY || format == GHOSTTY_KITTY_IMAGE_FORMAT_GRAY_ALPHA;
  const bool alpha = format == GHOSTTY_KITTY_IMAGE_FORMAT_RGBA || format == GHOSTTY_KITTY_IMAGE_FORMAT_GRAY_ALPHA;
  const size_t step = (grey ? 1 : 3) + (alpha ? 1 : 0);
  if (pixels.len != size_t(width) * height * step) return {};
  QImage out(int(width), int(height), QImage::Format_ARGB32_Premultiplied);
  if (out.isNull()) return {};
  const uint8_t* at = pixels.ptr;
  for (uint32_t y = 0; y < height; y++) {
    auto* row = reinterpret_cast<QRgb*>(out.scanLine(int(y)));
    for (uint32_t x = 0; x < width; x++, at += step) row[x] = qPremultiply(qRgba(at[0], at[grey ? 0 : 1], at[grey ? 0 : 2], alpha ? at[step - 1] : 255));
  }
  return out;
}

void TerminalScreen::paint(QPainter* p) {
  p->fillRect(QRectF(0, 0, width(), height()), m_bg);
  QMutexLocker lock(&m_lock);
  if (m_term == nullptr || m_render == nullptr) return;
  if (ghostty_render_state_update(m_render, m_term) != GHOSTTY_SUCCESS) return;
  uint16_t cols = 0, rows = 0;
  ghostty_render_state_get(m_render, GHOSTTY_RENDER_STATE_DATA_COLS, &cols);
  ghostty_render_state_get(m_render, GHOSTTY_RENDER_STATE_DATA_ROWS, &rows);
  GhosttyRenderStateCursor cursor = GHOSTTY_INIT_SIZED(GhosttyRenderStateCursor);
  ghostty_render_state_get(m_render, GHOSTTY_RENDER_STATE_DATA_CURSOR, &cursor);
  GhosttyRenderStateColors colors = GHOSTTY_INIT_SIZED(GhosttyRenderStateColors);
  ghostty_render_state_get(m_render, GHOSTTY_RENDER_STATE_DATA_COLORS, &colors);
  const QColor defaultFg = Qc(colors.foreground), defaultBg = Qc(colors.background);
  if (defaultBg != m_bg) p->fillRect(QRectF(0, 0, width(), height()), defaultBg);
  ghostty_render_state_get(m_render, GHOSTTY_RENDER_STATE_DATA_ROW_ITERATOR, &m_rowIt);

  struct Cell {
    QColor fg, bg;
    int face = 0;
    bool underline = false, strike = false, invisible = false;
    QString text;
  };
  std::vector<Cell> grid(size_t(cols) * rows);
  std::vector<uint16_t> filled(rows);
  m_painted = pictures();
  const auto& shown = m_painted;
  // Kitty's order: pictures under the backgrounds, backgrounds, pictures under the text, text, pictures over it.
  const auto draw = [&](GhosttyImageLayer layer) {
    if (std::none_of(shown.begin(), shown.end(), [layer](const Picture& a) { return a.layer == layer; })) return;
    p->save();
    p->setClipRect(QRectF(0, 0, cols * m_cw, rows * m_ch));
    // Placed by the whole-pixel cells the emulator was told, on a grid whose cells may be a fraction wider.
    p->scale(m_cw / m_toldWidth, m_ch / m_toldHeight);
    p->setRenderHint(QPainter::SmoothPixmapTransform);
    for (const Picture& a : shown)
      if (const QImage& from = m_pictures[a.id].second; a.layer == layer && !from.isNull()) p->drawImage(a.place, from, a.source);
    p->restore();
  };
  draw(GHOSTTY_IMAGE_LAYER_BELOW_BACKGROUND);
  uint32_t cps[32];
  std::vector<quint32> glyphs;
  std::vector<QPointF> positions;
  glyphs.reserve(cols);
  positions.reserve(cols);
  uint16_t y = 0;
  while (y < rows && ghostty_render_state_row_iterator_next(m_rowIt)) {
    ghostty_render_state_row_get(m_rowIt, GHOSTTY_RENDER_STATE_ROW_DATA_CELLS, &m_cells);
    const qreal top = y * m_ch;
    Cell* line = &grid[size_t(y) * cols];
    uint16_t& n = filled[y];
    while (n < cols && ghostty_render_state_row_cells_next(m_cells)) {
      Cell& c = line[n];
      GhosttyStyle style{};
      ghostty_render_state_row_cells_get(m_cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_STYLE, &style);
      bool selected = false;
      ghostty_render_state_row_cells_get(m_cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_SELECTED, &selected);
      GhosttyColorRgb fg = colors.foreground, bg = colors.background;
      if (ghostty_render_state_row_cells_get(m_cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_FG_COLOR, &fg) != GHOSTTY_SUCCESS) fg = colors.foreground;
      if (ghostty_render_state_row_cells_get(m_cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_BG_COLOR, &bg) != GHOSTTY_SUCCESS) bg = colors.background;
      c.fg = Qc(fg);
      c.bg = Qc(bg);
      if (style.flags & GHOSTTY_STYLE_FLAG_INVERSE) std::swap(c.fg, c.bg);
      if (style.flags & GHOSTTY_STYLE_FLAG_FAINT) c.fg = Blend(c.fg, c.bg, 0.6);
      if (selected) {
        c.bg = m_selection;
        if (m_selectionText.alpha() > 0) c.fg = m_selectionText;
      }
      c.face = ((style.flags & GHOSTTY_STYLE_FLAG_BOLD) ? 1 : 0) | ((style.flags & GHOSTTY_STYLE_FLAG_ITALIC) ? 2 : 0);
      c.underline = GHOSTTY_STYLE_UNDERLINE(style) != 0;
      c.strike = style.flags & GHOSTTY_STYLE_FLAG_STRIKETHROUGH;
      c.invisible = style.flags & GHOSTTY_STYLE_FLAG_INVISIBLE;
      c.text.clear();
      uint32_t len = 0;
      ghostty_render_state_row_cells_get(m_cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_GRAPHEMES_LEN, &len);
      if (len > 0) {
        GhosttyCodepointBuffer buf{cps, 32, 0};
        if (ghostty_render_state_row_cells_get(m_cells, GHOSTTY_RENDER_STATE_ROW_CELLS_DATA_GRAPHEMES_BUF, &buf) == GHOSTTY_SUCCESS && cps[0] != kPlaceholder)
          c.text = QString::fromUcs4(reinterpret_cast<const char32_t*>(cps), qsizetype(std::min<size_t>(buf.len, 32)));
      }
      ++n;
    }
    // Backgrounds, joined where neighbours share one.
    for (uint16_t x = 0; x < n;) {
      uint16_t end = x + 1;
      while (end < n && line[end].bg == line[x].bg) ++end;
      if (line[x].bg != defaultBg) p->fillRect(QRectF(x * m_cw, top, (end - x) * m_cw, m_ch), line[x].bg);
      x = end;
    }
    ++y;
  }
  draw(GHOSTTY_IMAGE_LAYER_BELOW_TEXT);
  for (y = 0; y < rows; ++y) {
    const qreal top = y * m_ch;
    const Cell* line = &grid[size_t(y) * cols];
    const uint16_t n = filled[y];
    // ASCII as glyph runs placed at exact cells, so columns never drift; anything else drawn on its own with the
    // font's fallbacks (symbols, CJK, emoji).
    for (uint16_t x = 0; x < n;) {
      const Cell& c = line[x];
      const bool ascii = c.text.size() == 1 && c.text.at(0).unicode() > 32 && c.text.at(0).unicode() < 127;
      if (c.text.isEmpty() || c.invisible || c.text == QStringLiteral(" ")) {
        ++x;
        continue;
      }
      if (!ascii) {
        QFont f = m_font;
        f.setBold(c.face & 1);
        f.setItalic(c.face & 2);
        p->setFont(f);
        p->setPen(c.fg);
        p->drawText(QPointF(x * m_cw, top + m_ascent), c.text);
        ++x;
        continue;
      }
      glyphs.clear();
      positions.clear();
      uint16_t end = x;
      while (end < n) {
        const Cell& d = line[end];
        const bool more = d.text.size() == 1 && d.text.at(0).unicode() > 32 && d.text.at(0).unicode() < 127 && !d.invisible;
        if (!more || d.fg != c.fg || d.face != c.face) break;
        glyphs.push_back(m_ascii[c.face][d.text.at(0).unicode() - 32]);
        positions.emplace_back(end * m_cw, m_ascent);
        ++end;
      }
      QGlyphRun run;
      run.setRawFont(m_faces[c.face]);
      run.setGlyphIndexes(QList<quint32>(glyphs.begin(), glyphs.end()));
      run.setPositions(QList<QPointF>(positions.begin(), positions.end()));
      p->setPen(c.fg);
      p->drawGlyphRun(QPointF(0, top), run);
      x = end;
    }
    // Underline and strikethrough as lines across their cells.
    for (uint16_t x = 0; x < n; ++x) {
      const Cell& c = line[x];
      if (c.underline) p->fillRect(QRectF(x * m_cw, top + m_ascent + 2, m_cw, 1), c.fg);
      if (c.strike) p->fillRect(QRectF(x * m_cw, top + m_ch / 2, m_cw, 1), c.fg);
    }
  }
  draw(GHOSTTY_IMAGE_LAYER_ABOVE_TEXT);
  if (cursor.visible && cursor.viewport_has_value && cursor.viewport_x < cols && cursor.viewport_y < rows) {
    const QColor col = colors.cursor_has_value ? Qc(colors.cursor) : defaultFg;
    const QRectF cell(cursor.viewport_x * m_cw, cursor.viewport_y * m_ch, m_cw, m_ch);
    if (!hasActiveFocus()) {
      p->setPen(QPen(col, 1));
      p->setBrush(Qt::NoBrush);
      p->drawRect(cell.adjusted(0.5, 0.5, -0.5, -0.5));
    } else if (cursor.visual_style == GHOSTTY_CURSOR_STYLE_BAR) {
      p->fillRect(QRectF(cell.x(), cell.y(), 2, m_ch), col);
    } else if (cursor.visual_style == GHOSTTY_CURSOR_STYLE_UNDERLINE) {
      p->fillRect(QRectF(cell.x(), cell.bottom() - 2, m_cw, 2), col);
    } else if (cursor.visual_style == GHOSTTY_CURSOR_STYLE_BLOCK_HOLLOW) {
      p->setPen(QPen(col, 1));
      p->setBrush(Qt::NoBrush);
      p->drawRect(cell.adjusted(0.5, 0.5, -0.5, -0.5));
    } else {
      QColor c = col;
      c.setAlpha(150);
      p->fillRect(cell, c);
    }
  }
}

void FrameAppId::applyTo(QWindow* window) {
  if (!window) return;
  auto* wayland = dynamic_cast<QtWaylandClient::QWaylandWindow *>(window->handle());
  if (wayland && wayland->shellSurface())
    wayland->shellSurface()->setAppId(m_appId);
}
