import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

/** Emit one fresh create payload. This generator never performs remote writes. */
export async function buildDeployment() {
  const prompt = await readFile(new URL("./AGENT.md", import.meta.url), "utf8");
  return {
    external_ref: "blockrank-" + randomUUID(),
    agent: {
      name: "BlockRank",
      harness: "flue",
      model: "google/gemini-3.8-flash",
      max_steps: 50,
      history_limit: 40,
      turn_deadline_ms: 900000,
      features: { sandbox: true, mcp: true, loops: true, subagents: false, auto: false },
      system_prompt: prompt
    },
    mcp_connections: [{
      name: "Monid",
      endpoint: "https://mcp.monid.ai/v1",
      auth_mode: "oauth",
      default_permission: "deny"
    }]
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || process.argv[2] !== "plan") {
    console.error("Usage: node keiki.mjs plan");
    process.exitCode = 2;
  } else {
    try {
      console.log(JSON.stringify(await buildDeployment(), null, 2));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
