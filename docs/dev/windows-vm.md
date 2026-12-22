# Testing on Windows from a Mac

Use [winvm](https://github.com/stuffbucket/winvm) to run a local Windows 11
ARM64 VM. Its README covers installing it and building the Windows image. The
VM is for local iteration; CI tests the shell and installers on native Windows
runners (`windows-shell-dev.yml`, `windows-installer-dev.yml`).

## Build the app on the Mac

```sh
bun run app:windows:setup # one-time: LLVM + cargo-xwin + SDK/CRT cache
bun run app:windows:check # compile-check target_os="windows" code
bun run app:windows:build # shell + sidecar → dist-windows/
```

`dist-windows/` is a raw developer payload, not an installer. It uses a
development Tauri identifier, separate state, a dynamic local port, and no
updater.

`tools/windows-cross/mise.toml` pins cargo-xwin outside the root mise
toolchain, so ordinary root installs and CI never install it. Setup downloads
the Microsoft SDK/CRT into the ignored `.cargo-xwin/` directory and accepts
Microsoft's SDK license. Set `XWIN_CACHE_DIR` first to reuse an existing cache.

## Run it in the VM

```sh
winvm start
winvm save clean                             # a point to come back to
winvm put dist-windows 'C:\work\maximal'     # keep both .exe files together
winvm open                                   # then run maximal-shell.exe
winvm load clean                             # undo everything since the save
```

The binaries are x64 and run under Windows' emulation on ARM64. That is fine
for checking behavior, not for measuring performance.
