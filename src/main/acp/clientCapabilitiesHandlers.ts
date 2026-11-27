import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import type { AppLogger } from "../logging/logger.js";
import { checkWorkspacePath } from "./workspaceGuard.js";

interface ManagedTerminal {
  id: string;
  sessionId: string;
  child: ChildProcess;
  outputBuffer: Buffer;
  outputByteLimit: number;
  truncated: boolean;
  exitCode: number | null;
  signal: string | null;
  exited: boolean;
  exitPromise: Promise<{ exitCode: number | null; signal: string | null }>;
}

const DEFAULT_TERMINAL_BYTE_LIMIT = 256 * 1024;

export interface CapabilityApprovalHook {
  requestCapabilityApproval(params: {
    sessionId: string;
    title: string;
    toolName: string;
    kind: "edit" | "execute";
    locations: Array<{ path: string }>;
    diffs?: Array<{ path: string; oldText?: string | null; newText: string }>;
    rawInput: unknown;
  }): Promise<boolean>;
}

export class AcpClientCapabilitiesHost {
  private readonly terminals = new Map<string, ManagedTerminal>();

  constructor(
    private readonly getApprovedRoots: () => string[],
    private readonly logger: AppLogger,
    private readonly approvalHook: CapabilityApprovalHook
  ) {}

  async readTextFile(params: acp.ReadTextFileRequest): Promise<acp.ReadTextFileResponse> {
    const check = checkWorkspacePath(params.path, this.getApprovedRoots());
    if (!check.allowed) {
      this.logger.warn("acp:fs", `Denied fs/read_text_file: ${check.reason}`, {
        path: params.path
      });
      throw acp.RequestError.invalidParams(check.reason ?? "Path not permitted");
    }

    if (!fs.existsSync(check.resolvedPath)) {
      throw acp.RequestError.resourceNotFound(check.resolvedPath);
    }

    const raw = fs.readFileSync(check.resolvedPath, "utf8");
    const startLine = params.line && params.line > 0 ? params.line : 1;
    const limit = params.limit && params.limit > 0 ? params.limit : undefined;

    if (startLine === 1 && limit === undefined) {
      return { content: raw };
    }

    const lines = raw.split(/\r?\n/);
    const startIndex = startLine - 1;
    const sliced =
      limit !== undefined
        ? lines.slice(startIndex, startIndex + limit)
        : lines.slice(startIndex);

    return { content: sliced.join("\n") };
  }

  async writeTextFile(params: acp.WriteTextFileRequest): Promise<acp.WriteTextFileResponse> {
    const check = checkWorkspacePath(params.path, this.getApprovedRoots());
    if (!check.allowed) {
      this.logger.warn("acp:fs", `Denied fs/write_text_file: ${check.reason}`, {
        path: params.path
      });
      throw acp.RequestError.invalidParams(check.reason ?? "Write path not permitted");
    }

    const existingContent = fs.existsSync(check.resolvedPath)
      ? fs.readFileSync(check.resolvedPath, "utf8")
      : null;

    const approved = await this.approvalHook.requestCapabilityApproval({
      sessionId: params.sessionId,
      title: `Write file ${path.basename(check.resolvedPath)}`,
      toolName: "fs/write_text_file",
      kind: "edit",
      locations: [{ path: check.resolvedPath }],
      diffs: [
        {
          path: check.resolvedPath,
          oldText: existingContent,
          newText: params.content
        }
      ],
      rawInput: { path: check.resolvedPath, bytes: Buffer.byteLength(params.content, "utf8") }
    });

    if (!approved) {
      throw new Error("User rejected file write request.");
    }

    fs.mkdirSync(path.dirname(check.resolvedPath), { recursive: true });
    fs.writeFileSync(check.resolvedPath, params.content, "utf8");
    this.logger.info("acp:fs", `Wrote file ${check.resolvedPath}`);
    return {};
  }

  async createTerminal(params: acp.CreateTerminalRequest): Promise<acp.CreateTerminalResponse> {
    const roots = this.getApprovedRoots();
    const targetCwd = params.cwd || roots[0];
    if (!targetCwd) {
      throw acp.RequestError.invalidParams("No approved working directory available.");
    }

    const cwdCheck = checkWorkspacePath(targetCwd, roots);
    if (!cwdCheck.allowed) {
      this.logger.warn("acp:terminal", `Denied terminal cwd: ${cwdCheck.reason}`, {
        cwd: targetCwd
      });
      throw acp.RequestError.invalidParams(cwdCheck.reason ?? "Terminal cwd not permitted");
    }

    const approved = await this.approvalHook.requestCapabilityApproval({
      sessionId: params.sessionId,
      title: `Execute: ${params.command} ${(params.args ?? []).join(" ")}`.trim(),
      toolName: "terminal/create",
      kind: "execute",
      locations: [{ path: cwdCheck.resolvedPath }],
      rawInput: {
        command: params.command,
        args: params.args ?? [],
        cwd: cwdCheck.resolvedPath
      }
    });

    if (!approved) {
      throw new Error("User rejected terminal execution request.");
    }

    const terminalId = crypto.randomUUID();
    const byteLimit =
      params.outputByteLimit && params.outputByteLimit > 0
        ? params.outputByteLimit
        : DEFAULT_TERMINAL_BYTE_LIMIT;

    const cleanEnv: NodeJS.ProcessEnv = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (k !== "GEMINI_API_KEY" && v !== undefined) {
        cleanEnv[k] = v;
      }
    }
    for (const envVar of params.env ?? []) {
      if (envVar.name !== "GEMINI_API_KEY") {
        cleanEnv[envVar.name] = envVar.value;
      }
    }

    const child = spawn(params.command, params.args ?? [], {
      cwd: cwdCheck.resolvedPath,
      env: cleanEnv,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      windowsHide: true
    });

    let resolveExit!: (res: { exitCode: number | null; signal: string | null }) => void;
    const exitPromise = new Promise<{ exitCode: number | null; signal: string | null }>(
      (resolve) => {
        resolveExit = resolve;
      }
    );

    const terminal: ManagedTerminal = {
      id: terminalId,
      sessionId: params.sessionId,
      child,
      outputBuffer: Buffer.alloc(0),
      outputByteLimit: byteLimit,
      truncated: false,
      exitCode: null,
      signal: null,
      exited: false,
      exitPromise
    };

    const appendOutput = (chunk: Buffer) => {
      const combined = Buffer.concat([terminal.outputBuffer, chunk]);
      if (combined.length > terminal.outputByteLimit) {
        let sliced = combined.subarray(combined.length - terminal.outputByteLimit);
        // Trim leading UTF-8 continuation bytes (10xxxxxx) to preserve character boundary
        while (sliced.length > 0 && (sliced[0]! & 0xc0) === 0x80) {
          sliced = sliced.subarray(1);
        }
        terminal.outputBuffer = Buffer.from(sliced);
        terminal.truncated = true;
      } else {
        terminal.outputBuffer = combined;
      }
    };

    child.stdout?.on("data", appendOutput);
    child.stderr?.on("data", appendOutput);
    child.on("error", (err) => {
      appendOutput(Buffer.from(`\n[spawn error: ${err.message}]\n`, "utf8"));
      terminal.exited = true;
      terminal.exitCode = 1;
      resolveExit({ exitCode: 1, signal: null });
    });
    child.on("exit", (code, signal) => {
      terminal.exited = true;
      terminal.exitCode = code;
      terminal.signal = signal;
      resolveExit({ exitCode: code, signal });
    });

    this.terminals.set(terminalId, terminal);
    this.logger.info("acp:terminal", `Started terminal ${terminalId}: ${params.command}`);
    return { terminalId };
  }

  getTerminalOutput(params: acp.TerminalOutputRequest): acp.TerminalOutputResponse {
    const term = this.requireTerminal(params.terminalId);
    return {
      output: term.outputBuffer.toString("utf8"),
      truncated: term.truncated,
      exitStatus: term.exited
        ? { exitCode: term.exitCode, signal: term.signal }
        : null
    };
  }

  async waitForExit(
    params: acp.WaitForTerminalExitRequest
  ): Promise<acp.WaitForTerminalExitResponse> {
    const term = this.requireTerminal(params.terminalId);
    const result = await term.exitPromise;
    return {
      exitCode: result.exitCode,
      signal: result.signal
    };
  }

  killTerminal(params: acp.KillTerminalRequest): acp.KillTerminalResponse {
    const term = this.requireTerminal(params.terminalId);
    if (!term.exited) {
      if (process.platform === "win32") {
        term.child.kill();
      } else {
        term.child.kill("SIGTERM");
      }
    }
    return {};
  }

  releaseTerminal(params: acp.ReleaseTerminalRequest): acp.ReleaseTerminalResponse {
    const term = this.terminals.get(params.terminalId);
    if (!term) {
      return {};
    }
    if (!term.exited) {
      if (process.platform === "win32") {
        term.child.kill();
      } else {
        term.child.kill("SIGTERM");
      }
    }
    this.terminals.delete(params.terminalId);
    return {};
  }

  releaseAll(): void {
    for (const term of this.terminals.values()) {
      if (!term.exited) {
        try {
          if (process.platform === "win32") {
            term.child.kill();
          } else {
            term.child.kill("SIGTERM");
          }
        } catch {
          // ignore
        }
      }
    }
    this.terminals.clear();
  }

  private requireTerminal(terminalId: string): ManagedTerminal {
    const term = this.terminals.get(terminalId);
    if (!term) {
      throw acp.RequestError.resourceNotFound(terminalId);
    }
    return term;
  }
}
