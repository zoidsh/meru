# Changelog

This file is the draft of the next release, written one line at a time as work lands, in the section layout of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). A stable release's version commit empties the section and its lines become the notes on the GitHub Release, so released versions are never listed here; see https://github.com/zoidsh/meru/releases for those.

## [Unreleased]

### Fixed

- On KDE Plasma under Wayland, switching away from the main window with Alt+Tab no longer brings it straight back to the front
- Meru no longer checks for new mail or plays notification sounds while the computer sleeps, so waking it no longer plays every notification sound at once; mail that came meanwhile is notified at wake
