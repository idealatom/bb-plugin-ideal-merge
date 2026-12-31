import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { experimental_createHostEntryHarness as createHarness } from "@get-bb/plugin-sdk/testing/host";
import { afterEach, beforeEach, expect, it } from "vitest";
import host from "./host";

let path: string;
let files = 0;
const git = (...args: string[]) =>
  execFileSync("git", ["-C", path, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "pipe" });
const commit = () => {
  writeFileSync(join(path, `file-${files++}`), "x");
  git("add", ".");
  git("commit", "-qm", "work");
};
const hasOwnCommits = () => createHarness(host).experimental_call("hasOwnCommits", { path });
const readBranch = (base = "main") => createHarness(host).experimental_call("readBranch", { path, base });
const tip = (branch: string) => git("rev-parse", branch).toString().trim();

beforeEach(() => {
  path = mkdtempSync(join(tmpdir(), "ideal-merge-"));
  git("init", "-q", "-b", "main");
  commit();
  git("checkout", "-q", "-b", "task");
});
afterEach(() => rmSync(path, { recursive: true, force: true }));

const advanceMain = () => {
  git("checkout", "-q", "main");
  commit();
  git("checkout", "-q", "task");
};

it("ignores a branch without its own commits, even after it catches up with main", async () => {
  expect(await hasOwnCommits()).toBe(false);
  advanceMain();
  git("merge", "-q", "--ff-only", "main");
  expect(await hasOwnCommits()).toBe(false);
  advanceMain();
  git("rebase", "-q", "main");
  expect(await hasOwnCommits()).toBe(false);
});

it("recognizes work through a rebase, a merge and a stash", async () => {
  commit();
  expect(await hasOwnCommits()).toBe(true);
  advanceMain();
  git("rebase", "-q", "main");
  expect(await hasOwnCommits()).toBe(true);
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "--no-edit", "task");
  git("checkout", "-q", "task");
  writeFileSync(join(path, "file-0"), "changed");
  git("stash", "-q");
  expect(await hasOwnCommits()).toBe(true);
});

it("reads both commits and whether anything is uncommitted", async () => {
  commit();
  const clean = { dirty: false, head: tip("task"), baseHead: tip("main") };
  expect(clean.head).not.toBe(clean.baseHead);
  expect(await readBranch()).toEqual(clean);
  writeFileSync(join(path, "untracked"), "x");
  expect(await readBranch()).toEqual({ ...clean, dirty: true });
  rmSync(join(path, "untracked"));
  writeFileSync(join(path, "file-0"), "changed");
  expect(await readBranch()).toEqual({ ...clean, dirty: true });
  expect(await readBranch("missing")).toBeNull();
});

it.each([
  ["reset", "-q", "--hard", "main"],
  ["rebase", "-q", "--onto", "main", "HEAD", "task"],
  ["-c", "sequence.editor=sed -i.bak s/^pick/drop/", "rebase", "-q", "-i", "main"],
])("does not call work thrown away with git %s %s %s merged", async (...args) => {
  commit();
  git(...args);
  expect(tip("task")).toBe(tip("main"));
  expect(await hasOwnCommits()).toBe(false);
  commit();
  expect(await hasOwnCommits()).toBe(true);
});
