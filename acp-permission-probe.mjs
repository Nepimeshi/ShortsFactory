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
  .client({ name: "shortsfactory-permission-test" })

  .onNotification(
    acp.methods.client.session.update,
    ({ params }) => {
      const update = params.update;

      if (update.sessionUpdate === "agent_message_chunk") {
        if (update.content.type === "text") {
          process.stdout.write(update.content.text);
        }
      }

      if (update.sessionUpdate === "tool_call") {
        console.log("\nTOOL CALL:", update.title);
      }
    }
  )

  .onRequest(
    acp.methods.client.session.requestPermission,
    (params) => {
      console.log("\n===== PERMISSION REQUEST =====");
      console.log(JSON.stringify(params, null, 2));
      console.log("\nPermission intentionally denied.");

      return {
        outcome: { outcome: "cancelled" }
      };
    }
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

    console.log("Connected:", initialized.protocolVersion);

    const session = await agent.request(
      acp.methods.agent.session.new,
      {
        cwd: process.cwd(),
        mcpServers: []
      }
    );

    console.log("Session:", session.sessionId);

    await agent.request(
      acp.methods.agent.session.prompt,
      {
        sessionId: session.sessionId,
        prompt: [{
          type: "text",
          text: `
Create exactly one file in the current workspace root:
acp-write-test.txt

Its entire contents must be:
Shorts Factory ACP file creation test successful.

Do not create any other files.
Do not execute shell commands.
`
        }]
      }
    );
  });
} catch (error) {
  console.error("\nACP test failed:", error);
  process.exitCode = 1;
} finally {
  child.kill();
}
