# Windows icon cache reset (F-047)

The installer now refreshes existing shortcuts and tells Explorer to reload icons. If an already-installed copy still shows an old icon:

1. Run `ie4uinit.exe -show` (Windows 10/11), then check again.
2. If that fails: end Explorer (Task Manager > Windows Explorer > End task), run in a Command Prompt:
   `del /a "%LOCALAPPDATA%\IconCache.db"` and `del /a /q "%LOCALAPPDATA%\Microsoft\Windows\Explorer\iconcache_*.db"`, then start `explorer.exe` again.
3. Unpin the taskbar item, then pin the running app again.
