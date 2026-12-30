import type { BbPluginApi, PluginRpcHandlers } from "@get-bb/plugin-sdk";
import { expect, it, vi } from "vitest";
import type { contract } from "./contracts";
import register from "./server";

type Status = { branch?: string; dirty?: boolean; ahead?: number; head?: string; squashChecked?: boolean };

function setup(statuses: Record<string, Status | Error>) {
  let server!: PluginRpcHandlers<typeof contract>;
  const listeners: Record<string, (event: { changes: string[] }) => void> = {};
  const invalidate = vi.fn();
  const unsubscribe = vi.fn();
  let watch!: (read: { key: string }, signal: AbortSignal) => void;
  const invalidateAll = vi.fn();
  const find = (id: string) => {
    const status = statuses[id]!;
    if (status instanceof Error) throw status;
    return status;
  };
  const readBranch = vi.fn(async (id: string) => {
    const { dirty = false, head = "head" } = find(id);
    return { dirty, head, baseHead: "base" };
  });
  const hasOwnCommits = vi.fn(async (_: string) => true);
  const workspaceStatus = vi.fn(
    async ({ input }: { input: { environmentId: string; mergeBaseBranch: string } }) => {
      const { ahead = 0, squashChecked = true } = find(input.environmentId);
      return {
        outcome: "available",
        workspace: {
          branch: { currentBranch: "task" },
          workingTree: { hasUncommittedChanges: false },
          mergeBase: {
            mergeBaseBranch: input.mergeBaseBranch,
            aheadCount: ahead,
            squashMergeCheckComplete: squashChecked,
          },
        },
      };
    }
  );
  register({
    settings: { define: vi.fn() },
    log: { warn: vi.fn() },
    hosts: {
      experimental_client: () => ({
        call: (method: string, { path }: { path: string }) =>
          method === "readBranch" ? readBranch(path) : hasOwnCommits(path),
      }),
    },
    rpc: {
      register: (_: unknown, handlers: typeof server) => (server = handlers),
      experimental_invalidate: invalidate,
      experimental_whileWatched: (_: string, handler: typeof watch) => (watch = handler),
      experimental_invalidateAll: invalidateAll,
    },
    sdk: {
      environments: {
        get: async ({ environmentId }: { environmentId: string }) => {
          const status = statuses[environmentId]!;
          const branchName = status instanceof Error ? "task" : status.branch ?? "task";
          return { hostId: "host", path: environmentId, isGitRepo: true, branchName, defaultBranch: "main" };
        },
      },
      plugins: { callRpc: workspaceStatus },
      subscribe: (args: { event: string; environmentId?: string; callback: (typeof listeners)[string] }) => {
        listeners[args.environmentId ?? args.event] = args.callback;
        return unsubscribe;
      },
    },
    onDispose: vi.fn(),
  } as unknown as BbPluginApi);
  const read = () => server.mergeStates({ keys: Object.keys(statuses) });
  return {
    read,
    watch,
    unsubscribe,
    listeners,
    invalidate,
    invalidateAll,
    readBranch,
    hasOwnCommits,
    workspaceStatus,
  };
}

it("compares each branch with the local default branch", async () => {
  const { read, readBranch, hasOwnCommits, workspaceStatus } = setup({
    merged: {},
    ahead: { ahead: 3 },
    dirty: { dirty: true },
    main: { branch: "main" },
  });
  expect(await read()).toEqual({
    merged: { base: "main", dirty: false, ahead: 0, merged: true },
    ahead: { base: "main", dirty: false, ahead: 3, merged: false },
    dirty: { base: "main", dirty: true, ahead: 0, merged: false },
    main: null,
  });
  expect(workspaceStatus.mock.calls[0]![0].input.mergeBaseBranch).toBe("refs/heads/main");
  // The default branch itself never gets a badge, so its folder is not read.
  expect(readBranch.mock.calls).toEqual([["merged"], ["ahead"], ["dirty"]]);
  // Only a branch with nothing ahead needs its reflog.
  expect(hasOwnCommits.mock.calls).toEqual([["merged"], ["dirty"]]);
});

it("compares again only when a commit changes", async () => {
  const task: Status = { ahead: 1, head: "a" };
  const { read, workspaceStatus } = setup({ task });
  await read();
  task.dirty = true;
  expect(await read()).toMatchObject({ task: { dirty: true, ahead: 1, merged: false } });
  expect(workspaceStatus).toHaveBeenCalledTimes(1);
  Object.assign(task, { dirty: false, head: "b", ahead: 0 });
  expect(await read()).toMatchObject({ task: { dirty: false, ahead: 0, merged: true } });
  expect(workspaceStatus).toHaveBeenCalledTimes(2);
});

it("compares again for a new branch on the same commit", async () => {
  const task: Status = {};
  const { read, hasOwnCommits } = setup({ task });
  expect(await read()).toMatchObject({ task: { merged: true } });
  task.branch = "next-task";
  hasOwnCommits.mockResolvedValue(false);
  expect(await read()).toMatchObject({ task: { merged: false } });
});

it("does not keep a comparison that bb could not finish", async () => {
  const task: Status = { ahead: 2, squashChecked: false };
  const { read } = setup({ task });
  await read();
  Object.assign(task, { ahead: 0, squashChecked: true });
  expect(await read()).toMatchObject({ task: { ahead: 0, merged: true } });
});

it("keeps the other badges when one environment cannot be read", async () => {
  const { read } = setup({ broken: new Error("Host offline"), ahead: { ahead: 1 } });
  expect(await read()).toMatchObject({ broken: null, ahead: { ahead: 1 } });
});

it("shows a change at once but limits how often constant changes refresh", () => {
  vi.useFakeTimers();
  const { watch, unsubscribe, listeners, invalidate } = setup({});
  const watching = new AbortController();
  watch({ key: "env" }, watching.signal);
  const change = (kind = "work-status-changed") => listeners["env"]!({ changes: [kind] });
  change("git-branches-changed");
  vi.advanceTimersByTime(5000);
  expect(invalidate).not.toHaveBeenCalled();
  change();
  change();
  vi.advanceTimersByTime(100);
  expect(invalidate.mock.calls).toEqual([[["merge-state:env"]]]);
  change();
  vi.advanceTimersByTime(900);
  expect(invalidate).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(100);
  expect(invalidate).toHaveBeenCalledTimes(2);
  change();
  watching.abort();
  vi.runAllTimers();
  expect(invalidate).toHaveBeenCalledTimes(2);
  expect(unsubscribe).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});

it("reads everything again when a machine returns", () => {
  const { listeners, invalidateAll } = setup({});
  listeners["host:changed"]!({ changes: ["host-disconnected"] });
  expect(invalidateAll).not.toHaveBeenCalled();
  listeners["host:changed"]!({ changes: ["host-connected"] });
  expect(invalidateAll).toHaveBeenCalledTimes(1);
});
