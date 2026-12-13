# Changelog

This file is the draft of the next release, written one line at a time as work lands, in the section layout of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). A stable release's version commit empties the section and its lines become the notes on the GitHub Release, so released versions are never listed here; see https://github.com/zoidsh/meru/releases for those.

## [Unreleased]

### Added

- **Refresh inbox automatically** in `Settings… → Gmail` can be turned off, to stop Meru refreshing Gmail's message list when it finds new mail or after the computer wakes or reconnects

### Fixed

- On KDE Plasma under Wayland, switching away from the main window with Alt+Tab no longer brings it straight back to the front
- Meru no longer checks for new mail, shows notifications or plays their sounds while the computer sleeps, and after waking notifies only mail that arrives from then on
- Gmail no longer gets stuck on "Loading..." when going back to the inbox from a label or a conversation, and new mail that arrived meanwhile shows in the inbox once you are back on it
