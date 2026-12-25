// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { cleanup, fireEvent, act } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ExperimentalEnvironment, ExperimentalThread } from "@get-bb/plugin-sdk/app";

afterEach(cleanup);

async function mount({
  provider = "codex",
  base = "main",
  branch = "task",
  status = "idle",
  skill = true,
  card = false,
} = {}) {
  const app = await loadPluginApp(() => import("./app"));
  const item = app.threadContextItems[0]!;
  expect(item).toMatchObject({ group: "3_git", order: 20 });
  const context = { projectId: "project", threadId: "thread", environment: { id: "repo" } };
  const thread = { providerId: provider, status } as ExperimentalThread;
  const environment = {
    id: "repo",
    branchName: branch,
    defaultBranch: base,
    isGitRepo: true,
    mergeBaseBranch: "compare-only",
  } as ExperimentalEnvironment;
  const send = vi.fn(() => new Promise<never>(() => {}));
  const commands = vi.fn(async () => ({
    commands: [
      {
        name: "merge",
        origin: skill ? ("project" as const) : ("user" as const),
        source: "skill" as const,
        argumentHint: null,
        description: null,
        submitOnSelect: false,
      },
    ],
  }));

  function Banner() {
    const Action = item.banner!.action!;
    if (!item.banner!.useVisible!(context)) return null;
    return (
      <Action
        {...context}
        segments={[]}
        isExpanded={false}
        onToggle={vi.fn()}
        toggleRef={vi.fn()}
        collapseRef={vi.fn()}
      />
    );
  }

  const slot = renderSlot({ component: card ? item.card!.component : Banner }, context, {
    threads: { thread: { status: "ready", thread } },
    environments: { repo: { status: "ready", environment } },
    sdk: { projects: { commands }, threads: { send } },
  });
  await act(async () => {});
  return { slot, send, commands };
}

it.each([
  ["codex", "$merge", "main"],
  ["claude-code", "/merge", "release"],
])("starts one %s turn with the project skill and the default branch", async (provider, command, base) => {
  const { slot, send, commands } = await mount({ provider, base });
  expect(commands).toHaveBeenCalledWith(
    expect.objectContaining({
      projectId: "project",
      environmentId: "repo",
      provider,
    })
  );
  const button = slot.getByRole("button", { name: "Merge → " + base });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({
    mode: "start",
    threadId: "thread",
    input: [
      {
        type: "text",
        text: expect.stringContaining(command + " Run"),
        mentions: [
          {
            start: 0,
            end: command.length,
            resource: expect.objectContaining({
              kind: "command",
              origin: "project",
              source: "skill",
              name: "merge",
              trigger: command[0],
            }),
          },
        ],
      },
    ],
  });
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      input: [
        expect.objectContaining({ text: expect.stringContaining(`Merge "task" into the local "${base}"`) }),
      ],
    })
  );
  expect(slot.inspection.sdkCalls.map((call) => call.method)).toEqual(["projects.commands", "threads.send"]);
});

it("reports a refused start and re-enables the action", async () => {
  const { slot, send } = await mount();
  const error = new Error("Busy");
  send.mockRejectedValueOnce(error);
  const button = slot.getByRole("button");
  await act(async () => {
    fireEvent.click(button);
  });
  expect(slot.inspection.experimental_errorToasts).toMatchObject([{ error }]);
  expect(button.hasAttribute("disabled")).toBe(false);
});

it("shows the same action in a wide pane", async () => {
  const { slot } = await mount({ card: true });
  expect(slot.getByText("Merge → main")).toBeTruthy();
});

it("does not interrupt a running thread", async () => {
  const { slot, send } = await mount({ status: "active" });
  fireEvent.click(slot.getByRole("button"));
  expect(send).not.toHaveBeenCalled();
});

it.each([{ branch: "main" }, { branch: "" }, { base: "" }, { skill: false }])(
  "hides in an ineligible context %o",
  async (options) => {
    const { slot } = await mount(options);
    expect(slot.queryByRole("button")).toBeNull();
  }
);
