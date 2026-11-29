!macro customUnInstall
  # electron-builder runs this on an update too, as the old version is removed,
  # and Meru writes the mail keys again only at its next launch: until then
  # Windows' choice of Meru would point at nothing.
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Meru"
    DeleteRegKey HKCU "Software\Clients\Mail\Meru"
    DeleteRegKey HKCU "Software\Clients\StartMenuInternet\Meru"
    DeleteRegKey HKCU "Software\Classes\Meru.mailto"
    DeleteRegKey HKCU "Software\Classes\Meru.url"
    DeleteRegKey HKCU "Software\Classes\meru"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Meru"
    DeleteRegValue HKCU "Software\RegisteredApplications" "Meru.url"

    # SHCNE_ASSOCCHANGED, so the shell drops Meru from its handlers. Without
    # SHCNF_FLUSH: that blocks until every shell window has handled the event,
    # which from an installer's UI thread deadlocked against Explorer.
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endIf}
!macroend
