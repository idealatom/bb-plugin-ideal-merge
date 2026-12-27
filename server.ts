import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { contract } from "./contracts";

export default function register(bb: BbPluginApi) {
  bb.settings.define({
    skillName: {
      type: "string",
      label: "Merge skill",
      description: "Project skill name without the / or $ prefix. Applies to all projects.",
      default: "merge",
      experimental_schema: z.string().regex(/^[^\s/$]+$/, "Enter a skill name without spaces, / or $."),
    },
  });

  bb.rpc.register(contract, {
    async hasProjectSkill({ projectId, environmentId, provider, name }) {
      const { commands } = await bb.sdk.projects.commands({ projectId, environmentId, provider });
      return commands.some((c) => c.name === name && c.source === "skill" && c.origin === "project");
    },
  });
}
