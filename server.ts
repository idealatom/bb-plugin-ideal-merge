import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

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
}
