import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  createJsonRpcErrorResponse,
  formatTransportErrorMessage,
  isRequestWithMessageId,
  isUnauthorizedError,
} from "./proxy.js";

void describe("JSON-RPC and transport diagnostics", () => {
  void describe("createJsonRpcErrorResponse", () => {
    void it("formats standard JSON-RPC 2.0 error responses", () => {
      assert.deepEqual(createJsonRpcErrorResponse("req-1", "Internal failure"), {
        jsonrpc: "2.0",
        id: "req-1",
        error: { code: -32603, message: "Internal failure" },
      });
      assert.deepEqual(createJsonRpcErrorResponse(7, "Forbidden", -32003), {
        jsonrpc: "2.0",
        id: 7,
        error: { code: -32003, message: "Forbidden" },
      });
    });
  });

  void describe("isRequestWithMessageId", () => {
    void it("accepts requests with string or numeric ids and rejects notifications/primitives", () => {
      assert.equal(isRequestWithMessageId({ jsonrpc: "2.0", id: 1, method: "ping" }), true);
      assert.equal(
        isRequestWithMessageId({ jsonrpc: "2.0", id: "abc", method: "tools/list" }),
        true,
      );
      assert.equal(
        isRequestWithMessageId({ jsonrpc: "2.0", method: "notifications/initialized" }),
        false,
      );
      assert.equal(isRequestWithMessageId(null), false);
      assert.equal(isRequestWithMessageId(undefined), false);
      assert.equal(isRequestWithMessageId("raw-string"), false);
    });
  });

  void describe("isUnauthorizedError", () => {
    void it("returns true only for 401 errors and false for 403/network errors", () => {
      assert.equal(isUnauthorizedError(new StreamableHTTPError(401, "Unauthorized")), true);
      assert.equal(isUnauthorizedError(new Error("HTTP 401 Unauthorized")), true);
      assert.equal(isUnauthorizedError(new StreamableHTTPError(403, "Forbidden")), false);
      assert.equal(isUnauthorizedError(new Error("Connection timed out")), false);
    });
  });

  void describe("formatTransportErrorMessage", () => {
    const stageConfig = {
      environmentLabel: "stage" as const,
      targetUrl: "https://stage.blackout-machines.com/mcp",
    };
    const localConfig = {
      environmentLabel: "local" as const,
      targetUrl: "https://local.blackout-machines.com/mcp",
    };

    void it("formats 401 authentication errors", () => {
      const msg = formatTransportErrorMessage(
        new StreamableHTTPError(401, "Unauthorized"),
        stageConfig,
      );
      assert.match(msg, /401 Unauthorized/);
      assert.match(msg, /AUTHORIZATION/);
    });

    void it("diagnoses Cloudflare Zero Trust Access redirects and HTML responses", () => {
      const htmlMsg = formatTransportErrorMessage(
        new Error("Unexpected content type: text/html"),
        stageConfig,
      );
      assert.match(htmlMsg, /CF_ACCESS_CLIENT_ID/);
      assert.match(htmlMsg, /CF_ACCESS_CLIENT_SECRET/);

      const redirectMsg = formatTransportErrorMessage(
        new Error("Redirect loop to https://ariadna.cloudflareaccess.com/cdn-cgi/access/login"),
        stageConfig,
      );
      assert.match(redirectMsg, /Cloudflare Zero Trust Access/);
    });

    void it("diagnoses offline Cloudflare Tunnel (530/1033) on local", () => {
      const msg530 = formatTransportErrorMessage(
        new StreamableHTTPError(530, "Origin DNS error"),
        localConfig,
      );
      assert.match(msg530, /cloudflared/);
      assert.match(msg530, /http:\/\/127\.0\.0\.1:8010\/mcp/);

      const msg1033 = formatTransportErrorMessage(
        new Error("Error 1033 Argo Tunnel error"),
        localConfig,
      );
      assert.match(msg1033, /HTTP 530\/1033/);
    });

    void it("diagnoses unreachable backend origin (502/ECONNREFUSED)", () => {
      const msg502 = formatTransportErrorMessage(
        new StreamableHTTPError(502, "Bad Gateway"),
        localConfig,
      );
      assert.match(msg502, /bm_platform/);

      const msgRefused = formatTransportErrorMessage(
        new Error("connect ECONNREFUSED 127.0.0.1:8010"),
        localConfig,
      );
      assert.match(msgRefused, /ECONNREFUSED/);
    });

    void it("includes environmentLabel for generic errors", () => {
      const msg = formatTransportErrorMessage(new Error("Socket closed"), {
        environmentLabel: "prod",
        targetUrl: "https://blackout-machines.com/mcp",
      });
      assert.equal(msg, "Blackout Machines MCP error (prod): Socket closed");
    });
  });
});
