# Packaging and releasing digest

The desktop app is digest's local server (src/app-server.ts) and its pages in an Electron window
(shell/electron/). Its code is packed into `dist/app/` with every dependency bundled in (`vp pack`): the main
process, and the commands it runs as their own processes with Electron's own Node (`sync`, `daily`,
`chat-tools`, src/place.ts). The package has no `node_modules`.

## What's in the package, and what isn't

- In it: Electron, `dist/app/` (acp-chat's chat panel comes inside its code), the prompt (`prompts/`), the
  icon.
- The agents: their ACP adapters are in it (`dist/app/claude-agent-acp.mjs`, `codex-acp.mjs`: 6 MB, packed by
  `vp pack`), run on Electron's own Node over the user's own Claude Code and Codex (`CLAUDE_CODE_EXECUTABLE`,
  `CODEX_PATH`), which are not (some 800 MB, and theirs anyway, signed in with their accounts and updating
  themselves). acp-chat (0.2.0: `claude({ adapter, node })`) finds those programs on PATH and where their
  installers put them (an app started from the menu may not have them on PATH); opencode speaks ACP itself. A
  program not found is shown as not installed in the chat, with where to get it, and so is the digest
  writer's error (src/agents.ts).
- The data: `~/.local/share/digest` when installed (`$DIGEST_DATA` moves it), `data/` in the checkout.
  Electron's own files (the window's place, `journal.log`, what the main process printed):
  `~/.config/digest` (`$DIGEST_USERDATA` moves them).
- The morning run (src/timer.ts) is a systemd user timer. Installed, it runs the app's own Electron as Node on
  the packed `daily.mjs`; for the AppImage, which is mounted anew at each start, it runs the AppImage file
  itself with `-e`, which finds the command in its mount (`$APPDIR`). Tried: the AppImage runs `daily.mjs` and
  `sync.mjs` that way (December 2026).

## Building

```bash
vp pack
npx electron-builder --config shell/electron/builder.yml --linux AppImage deb rpm --x64 --publish never
```

Windows and macOS packages are built on those systems (`--win nsis --x64`, `--mac dmg zip --arm64 --x64`): CI
does it for each release, one runner per system. Neither is signed: the Windows installer gets SmartScreen's
warning, and the macOS app is ad-hoc signed (Apple Silicon refuses an app with no signature at all), opened the
first time with right-click → Open. The morning run is a systemd timer, so on Windows and macOS the Daily
button says it isn't available (src/timer.ts); the data goes to `%LOCALAPPDATA%\digest` and
`~/Library/Application Support/digest` (src/place.ts).

Everything lands in `dist/packages/`: the AppImage, the .deb, the .rpm, and `latest-linux.yml` (what installed
copies read to find a new version: the files' names, sizes and sha512). `vp run appimage` builds the AppImage
alone; `vp run install-app` also installs it for the current user (`~/.local/share/digest-app/`, a menu entry
and `~/.local/bin/digest`). The .rpm needs `rpm-build` and `libxcrypt-compat` on Fedora (`tools/dist-check.ts`
says so first); CI builds it on Ubuntu.

The .rpm is built without `/usr/lib/.build-id` links (builder.yml): every Electron app ships the same binaries,
and two of them installed with dnf would conflict. The release workflow checks there are none.

Screenshots for the README and the notes: `tools/screenshots.ts` (its header says how: the app on a copy of a
few day pages, captured offscreen, light and dark).

## Releasing

1. Raise `version` in `package.json`. Write `docs/releases/v<version>.md` for the people who use digest, with
   screenshots (`docs/releases/images/<version>-<what>.webp`) when a change can be seen. `vp test` fails until
   the notes are there. Check `vp outdated` and `vp pm audit`. Commit, push, wait for Check.
2. `git tag v<version> && git push origin v<version>`: the Release workflow checks the tag matches `version`,
   builds the three packages, makes a draft release with the notes, uploads the packages **with**
   `latest-linux.yml` and the `.blockmap` files, then publishes it.

An update file without the packages it describes (or the other way round) breaks updates: its sizes and hashes
must match. A tag push rebuilds and replaces (`--clobber`) anything uploaded by hand under the same names.

## Updates, as the user sees them

- The AppImage downloads a new version in the background, checks its hash, and installs it when digest is
  closed; a notification offers to restart into it now.
- The .rpm and .deb: a notification says the new version is out, and opens its download page.
- A copy started from the checkout (`pnpm app`) never asks.

## Tried so far

0.1.5 (December 2026, Fedora 45): the command line (`digest status`, `show`, `days`, `skill`) through the
AppImage built locally, and through `electron .` with the app already running (no window, the running one not
brought forward). Not tried on Windows or macOS, where an app built as a GUI program may show no output in a
terminal.

0.1.2 (December 2026): the first Windows and macOS packages, built by CI, where the tests also pass on both;
not started by anyone on those systems yet.

0.1.1 (December 2026, Fedora 45): from the checkout with Electron, Claude and Codex answered through the
bundled adapters, and the chat's archive tools ran on Electron's Node.

0.1.0 (December 2026, Fedora 45): the AppImage built locally, started, synced from the first-run page, served
the chat panel, and ran its packed `daily` and `sync` commands the way the timer does. The release's .rpm
(built by CI on Ubuntu): its file list checked (no `/usr/lib/.build-id`), and its app started from the
unpacked files; not installed with dnf yet. The .deb: built, not tried. None of the packages is signed.
