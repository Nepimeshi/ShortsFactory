import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

const child = spawn("/home/misagh/.local/bin/agy", ["acp"], {
  cwd: process.cwd(),
  stdio: ["pipe", "pipe", "inherit"],
  env: Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => key !== "GEMINI_API_KEY"
    )
  )
});

const stream = acp.ndJsonStream(
  Writable.toWeb(child.stdin),
  Readable.toWeb(child.stdout)
);

const app = acp
  .client({ name: "shortsfactory" })

  .onNotification(
    acp.methods.client.session.update,
    ({ params }) => {
      const update = params.update;

      if (
        update.sessionUpdate === "agent_message_chunk" &&
        update.content.type === "text"
      ) {
        process.stdout.write(update.content.text);
      }

      if (update.sessionUpdate === "tool_call") {
        console.log("\nAgent tool:", update.title);
      }
    }
  )

  .onRequest(
    acp.methods.client.session.requestPermission,
    () => ({
      outcome: { outcome: "cancelled" }
    })
  );

try {
  await app.connectWith(stream, async (agent) => {
    const initialized = await agent.request(
      acp.methods.agent.initialize,
      {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {}
      }
    );

    console.log(
      "ACP connected. Protocol:",
      initialized.protocolVersion
    );

    const session = await agent.request(
      acp.methods.agent.session.new,
      {
        cwd: process.cwd(),
        mcpServers: []
      }
    );

    console.log("Session created:", session.sessionId);
    console.log("Asking Antigravity a test question...\n");

    const result = await agent.request(
      acp.methods.agent.session.prompt,
      {
        sessionId: session.sessionId,
        prompt: [{
          type: "text",
          text: "Reply exactly: SHORTSFACTORY ANTIGRAVITY CONNECTION SUCCESSFUL"
        }]
      }
    );

    console.log("\n\nAgent finished:", result.stopReason);
  });
} catch (error) {
  console.error("\nACP connection failed:", error);
  process.exitCode = 1;
} finally {
  child.kill();
}
