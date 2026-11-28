// Runs the Tauri CLI with a PATH that works on this machine.
//
// The desktop app builds with the GNU Rust toolchain (no MSVC build tools
// here). Rust's GNU linking, dlltool and windres all resolve helpers from PATH,
// and an old 32-bit C:\MinGW earlier on PATH breaks them. Putting the 64-bit
// MSYS2 MinGW first fixes all of them at once. Anywhere MSYS2 isn't installed
// this is a no-op and the CLI runs with the normal PATH.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const mingw64 = path.normalize("C:/msys64/mingw64/bin");
const env = { ...process.env };
if (process.platform === "win32" && existsSync(mingw64)) {
  // Under `pnpm run` the env can carry both "Path" and "PATH"; Windows then
  // uses whichever wins, so collapse them into a single prefixed "Path".
  const keys = Object.keys(env).filter((k) => k.toLowerCase() === "path");
  const current = keys.map((k) => env[k]).find(Boolean) ?? "";
  for (const k of keys) delete env[k];
  env.Path = mingw64 + path.delimiter + current;
}

const result = spawnSync("pnpm", ["exec", "tauri", ...process.argv.slice(2)], {
  stdio: "inherit",
  env,
  shell: true,
});
process.exit(result.status ?? 1);
