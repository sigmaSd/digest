// Where digest keeps its data (src/place.ts): the checkout's data/, else each system's place for an app's data.

import { homedir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { APP_DIR, dataDir } from "../src/place.ts";

test("place: data/ in the checkout, the system's own folder when installed, DIGEST_DATA above both", () => {
  expect(dataDir({}, "linux", false)).toBe(join(APP_DIR, "data"));
  expect(dataDir({ DIGEST_DATA: "/x" }, "linux", true)).toBe("/x");
  expect(dataDir({}, "linux", true)).toBe(join(homedir(), ".local/share", "digest"));
  expect(dataDir({ XDG_DATA_HOME: "/xdg" }, "linux", true)).toBe(join("/xdg", "digest"));
  expect(dataDir({ LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" }, "win32", true)).toBe(
    join("C:\\Users\\a\\AppData\\Local", "digest"),
  );
  expect(dataDir({}, "darwin", true)).toBe(join(homedir(), "Library", "Application Support", "digest"));
});
