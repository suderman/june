# The desktop's embedded terminal: libghostty-vt as a QML module (JuneTerminal) for Quickshell. nix/terminal.nix builds
# it against the Qt Quickshell runs on, and the june-desktop wrapper puts it on the QML import path.
cmake_minimum_required(VERSION 3.21)
project(juneterminal LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Qt6 6.5 REQUIRED COMPONENTS Core Gui Quick QuickPrivate WaylandClientPrivate)
find_package(ghostty-vt REQUIRED)
qt_standard_project_setup(REQUIRES 6.5)

qt_add_qml_module(juneterminal
  URI JuneTerminal
  VERSION 1.0
  PLUGIN_TARGET juneterminal
  OUTPUT_DIRECTORY ${CMAKE_CURRENT_BINARY_DIR}/JuneTerminal
  SOURCES terminal.h terminal.cpp
)
target_link_libraries(juneterminal PRIVATE Qt6::Core Qt6::Gui Qt6::Quick Qt6::QuickPrivate Qt6::WaylandClientPrivate ghostty-vt::ghostty-vt)
target_compile_options(juneterminal PRIVATE -Wall)

install(TARGETS juneterminal LIBRARY DESTINATION lib/qt-6/qml/JuneTerminal)
install(FILES ${CMAKE_CURRENT_BINARY_DIR}/JuneTerminal/qmldir DESTINATION lib/qt-6/qml/JuneTerminal)
install(FILES ${CMAKE_CURRENT_BINARY_DIR}/JuneTerminal/juneterminal.qmltypes DESTINATION lib/qt-6/qml/JuneTerminal OPTIONAL)
