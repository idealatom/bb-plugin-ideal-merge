import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { hostContract } from "./contracts";

const run = promisify(execFile);

async function git(path: string, args: string[], signal: AbortSignal) {
  return (await run("git", ["-C", path, "--no-optional-locks", ...args], { signal, maxBuffer: Infinity })).stdout;
}

export default experimental_defineHostEntry({
  contract: hostContract,
  handlers: {
    // Runs on every file change, so it reads only what the change can affect.
    async readBranch({ path, base }, { signal }) {
      const [status, baseHead] = await Promise.all([
        git(path, ["status", "--porcelain=v2", "--branch", "--untracked-files=normal"], signal),
        git(path, ["for-each-ref", "--format=%(objectname)", "refs/heads/" + base], signal),
      ]);
      if (!baseHead) return null;
      return {
        dirty: /^[^#]/m.test(status),
        head: /^# branch\.oid (.*)$/m.exec(status)![1]!,
        baseHead: baseHead.trim(),
      };
    },
    // A merged branch and one that never had a commit look the same to Git status. The branch's
    // reflog (@{0} is the current branch's own) tells them apart: its latest entry that adds or
    // drops commits is a commit, not the branch's creation or a reset that threw the work away.
    async hasOwnCommits({ path }, { signal }) {
      const entries = "^(commit|cherry-pick|revert|am|reset|branch)";
      const latest = await git(
        path,
        ["log", "-g", "-1", "--format=%gs", "-E", "--grep-reflog=" + entries, "@{0}"],
        signal
      );
      return /^(commit|cherry-pick|revert|am)/.test(latest);
    },
  },
});
