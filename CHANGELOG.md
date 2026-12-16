# Changelog

This file is the draft of the next release, written one line at a time as work lands, in the section layout of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). A stable release's version commit empties the section and its lines become the notes on the GitHub Release, so released versions are never listed here; see https://github.com/zoidsh/meru/releases for those.

## [Unreleased]

### Fixed

- On KDE Plasma under Wayland, switching away from the main window with Alt+Tab no longer brings it straight back to the front
- Waking the computer no longer plays the sounds of every notification that came while it slept at once; mail found during sleep and in the first moments after it now shows silently
