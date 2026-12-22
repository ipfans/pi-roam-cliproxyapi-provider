// npm version updates package.json and the lockfile. Include Roam's manifest in the same commit.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const manifest = readFileSync("plugin.json", "utf8");
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const updated = manifest.replace(/("version"\s*:\s*)"[^"]+"/, `$1"${version}"`);
if (JSON.parse(updated).version !== version) throw new Error("Cannot update plugin.json version");
writeFileSync("plugin.json", updated);
if (existsSync(".git") && (process.env.npm_config_git_tag_version ?? "true") === "true") {
	execFileSync("git", ["add", "--", "plugin.json"]);
}
