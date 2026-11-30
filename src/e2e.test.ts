import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import readline from "node:readline";
import { describe, it } from "node:test";

interface MockServerState {
  readonly seenAccessIds: string[];
  readonly seenAccessSecrets: string[];
  sawGetProbe: boolean;
  sawInitializedNotification: boolean;
}

interface JsonRpcEnvelope {
  readonly id?: string | number;
  readonly method?: string;
  readonly params?: { readonly name?: string };
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

function createMockMcpServer(state: MockServerState): http.Server {
  return http.createServer((req, res) => {
    if (req.method === "GET") {
      state.sawGetProbe = true;
      res.writeHead(405, { Allow: "POST", "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }

    if (req.headers.authorization !== "Bearer valid_e2e_token") {
      res.writeHead(401, { "Content-Type": "application/json", "WWW-Authenticate": "Bearer" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }

    const accessId = req.headers["cf-access-client-id"];
    const accessSecret = req.headers["cf-access-client-secret"];
    if (typeof accessId === "string") state.seenAccessIds.push(accessId);
    if (typeof accessSecret === "string") state.seenAccessSecrets.push(accessSecret);

    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const rpc = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as JsonRpcEnvelope;
      if (rpc.method === "notifications/initialized" || rpc.id === undefined) {
        state.sawInitializedNotification = true;
        res.writeHead(202);
        res.end();
        return;
      }

      if (rpc.method === "initialize") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: { protocolVersion: "2025-03-26", capabilities: { tools: {} } },
          }),
        );
        return;
      }

      if (rpc.method === "tools/list") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: { tools: [{ name: "list_robots" }] },
          }),
        );
        return;
      }

      const toolName = rpc.params?.name;
      if (toolName === "forbidden_tool") {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, error: { code: -32003 } }));
        return;
      }
      if (toolName === "boom_tool") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end("Internal Error");
        return;
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { ok: true } }));
    });
  });
}

async function waitForMessage(
  lines: AsyncIterator<string>,
  predicate: (msg: JsonRpcEnvelope) => boolean,
): Promise<JsonRpcEnvelope> {
  let next = await lines.next();
  while (!next.done) {
    const parsed = JSON.parse(next.value) as JsonRpcEnvelope;
    if (predicate(parsed)) {
      return parsed;
    }
    next = await lines.next();
  }
  throw new Error("Proxy stdout closed before expected JSON-RPC response.");
}

void describe("MCP Stdio-to-StreamableHTTP E2E", () => {
  void it("bridges requests, forwards CF Access headers, survives 403/500, and exits cleanly", async () => {
    const state: MockServerState = {
      seenAccessIds: [],
      seenAccessSecrets: [],
      sawGetProbe: false,
      sawInitializedNotification: false,
    };
    const server = createMockMcpServer(state);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const port = (server.address() as AddressInfo).port;
    const child = spawn(process.execPath, ["dist/index.js", `http://127.0.0.1:${String(port)}/mcp`], {
      env: {
        ...process.env,
        AUTHORIZATION: "Bearer valid_e2e_token",
        CF_ACCESS_CLIENT_ID: "stage-client-id",
        CF_ACCESS_CLIENT_SECRET: "stage-client-secret",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    try {
      const rl = readline.createInterface({ input: child.stdout });
      const lines = rl[Symbol.asyncIterator]();

      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
      const initResp = await waitForMessage(lines, (m) => m.id === 1);
      assert.equal(initResp.result?.protocolVersion, "2025-03-26");

      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) + "\n");
      const toolsResp = await waitForMessage(lines, (m) => m.id === 2);
      assert.ok(Array.isArray(toolsResp.result?.tools));

      child.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: { name: "forbidden_tool" },
        }) + "\n",
      );
      const err403 = await waitForMessage(lines, (m) => m.id === 3);
      assert.equal(err403.error?.code, -32603);

      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "boom_tool" } }) +
          "\n",
      );
      const err500 = await waitForMessage(lines, (m) => m.id === 4);
      assert.equal(err500.error?.code, -32603);

      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "ok_tool" } }) +
          "\n",
      );
      const okResp = await waitForMessage(lines, (m) => m.id === 5);
      assert.equal(okResp.result?.ok, true);

      const exitCode = await new Promise<number | null>((resolve) => {
        child.once("exit", resolve);
        child.stdin.end();
      });
      assert.equal(exitCode, 0);
      assert.equal(state.sawInitializedNotification, true);
      assert.equal(state.sawGetProbe, true);
      assert.equal(state.seenAccessIds[0], "stage-client-id");
      assert.equal(state.seenAccessSecrets[0], "stage-client-secret");
    } finally {
      child.kill();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });

  void it("exits with code 1 on 401 Unauthorized without exposing full secret", async () => {
    const server = createMockMcpServer({
      seenAccessIds: [],
      seenAccessSecrets: [],
      sawGetProbe: false,
      sawInitializedNotification: false,
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const port = (server.address() as AddressInfo).port;
    const child = spawn(process.execPath, ["dist/index.js", `http://127.0.0.1:${String(port)}/mcp`], {
      env: { ...process.env, AUTHORIZATION: "Bearer wrong_secret_token_999" },
      stdio: ["pipe", "pipe", "pipe"],
    });

    try {
      let stderr = "";
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf-8");
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
      const exitCode = await new Promise<number | null>((resolve) => {
        child.once("exit", resolve);
      });
      assert.equal(exitCode, 1);
      assert.match(stderr, /401 Unauthorized/);
      assert.equal(stderr.includes("wrong_secret_token_999"), false);
    } finally {
      child.kill();
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      });
    }
  });
});
