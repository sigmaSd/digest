// Install the built app for the current user, on Linux (`vp run install-app` builds the AppImage, then runs
// this):
//   ~/.local/share/digest-app/digest.AppImage           the app (it updates itself in place)
//   ~/.local/bin/digest                                starts it; its commands (`digest show`) run on Node if it's
//                                                      there, without the app (src/command-copy.ts)
//   ~/.local/share/applications/digest.desktop         the menu entry (its windows belong to it)
//   ~/.local/share/icons/hicolor/scalable/apps/digest.svg
// The app's own files are elsewhere (data: ~/.local/share/digest, src/place.ts; the window's place:
// ~/.config/digest) and are not touched.

import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLI_COMMANDS } from "../src/place.ts";

/** Does this program run? (false when it is missing) */
const works = (cmd: string, args: string[]) =>
  new Promise<boolean>((resolve) => {
    const child = spawn(cmd, args, { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });

const home = process.env.HOME!;
const packages = fileURLToPath(new URL("../dist/packages/", import.meta.url));
// not in ~/.local/share/digest: that is the data folder
const dest = `${process.env.XDG_DATA_HOME ?? `${home}/.local/share`}/digest-app`;
const appImage = `${dest}/digest.AppImage`;
const bin = `${home}/.local/bin/digest`;
const desktop = `${home}/.local/share/applications/digest.desktop`;
const iconDir = `${home}/.local/share/icons/hicolor/scalable/apps`;

const built = (await readdir(packages).catch(() => [])).filter((f) => /^digest-.+\.AppImage$/.test(f)).sort();
if (!built.length) {
  console.error("No AppImage in dist/packages: run `vp run install-app`, which builds it first.");
  process.exit(1);
}
const source = join(packages, built.at(-1)!);

await rm(dest, { recursive: true }).catch(() => {}); // the previous build
await mkdir(dest, { recursive: true });
await copyFile(source, appImage);
await chmod(appImage, 0o755);

await mkdir(`${home}/.local/bin`, { recursive: true });
await rm(bin).catch(() => {}); // the previous symlink, or the checkout's launcher (dev-launch.sh below)
await writeFile(
  bin,
  `#!/bin/sh
# Written by digest's tools/install.ts. A command (digest show, digest status…) runs on Node, from the copy digest
# keeps in its data folder; anything else, or without Node 24, is the app's.
cli="\${DIGEST_DATA:-\${XDG_DATA_HOME:-$HOME/.local/share}/digest}/command/cli.mjs"
command="$1"
[ "$command" = --data ] && command="$3"
case "$command" in
  ${CLI_COMMANDS.join("|")})
    if [ -f "$cli" ] && node -e 'process.exit(parseInt(process.versions.node) >= 24 ? 0 : 1)' 2>/dev/null; then
      exec node "$cli" "$@"
    fi ;;
esac
exec "${appImage}" "$@"
`,
  { mode: 0o755 },
);

await mkdir(iconDir, { recursive: true });
await copyFile(fileURLToPath(new URL("../app/icon.svg", import.meta.url)), `${iconDir}/digest.svg`);
// only refresh an existing cache: creating one could hide icons other apps install later
const hicolor = `${home}/.local/share/icons/hicolor`;
if (
  await stat(`${hicolor}/icon-theme.cache`).then(
    () => true,
    () => false,
  )
) {
  await works("gtk-update-icon-cache", ["-f", "-t", hicolor]);
}

await mkdir(`${home}/.local/share/applications`, { recursive: true });
await writeFile(
  desktop,
  `[Desktop Entry]
Type=Application
Name=digest
Comment=A daily digest of Hacker News and r/LocalLLaMA
Exec=${appImage} %U
Icon=digest
Terminal=false
StartupWMClass=digest
Categories=Network;News;
`,
);
console.log(`Installed (${built.at(-1)}):\n  ${appImage}\n  ${bin}\n  ${desktop}\n  ${iconDir}/digest.svg`);
// the AppImage mounts itself with FUSE (its runtime has libfuse 3 inside, but needs the system's fusermount3);
// without it, it quits at once — from the menu, without a word
if (!(await works("fusermount3", ["-V"])))
  console.warn(
    "digest will not open yet: the AppImage needs fusermount3, missing here.\n  sudo dnf install fuse3",
  );
