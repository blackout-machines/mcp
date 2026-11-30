/**
 * Streamable HTTP to Stdio JSON-RPC proxy implementation for Blackout Machines MCP.
 *
 * Diagnostics are written exclusively to stderr so stdout remains clean for
 * newline-delimited JSON-RPC 2.0 traffic with the host IDE.
 */

import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { buildRequestHeaders, maskSecret, type RunConfig } from "./config.js";

/**
 * Builds a standard JSON-RPC 2.0 error response envelope.
 */
export function createJsonRpcErrorResponse(
  id: string | number,
  message: string,
  code = -32603,
): JSONRPCMessage {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message,
    },
  };
}

/**
 * Checks whether an incoming payload is a JSON-RPC request awaiting a response.
 */
export function isRequestWithMessageId(
  message: unknown,
): message is JSONRPCMessage & { id: string | number } {
  if (typeof message !== "object" || message === null || !("id" in message)) {
    return false;
  }
  return typeof message.id === "string" || typeof message.id === "number";
}

/**
 * Returns true strictly on 401 Unauthorized authentication failures.
 * Scope/permission errors (403) do NOT trigger a process exit.
 */
export function isUnauthorizedError(error: unknown): boolean {
  if (error instanceof StreamableHTTPError && error.code === 401) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("HTTP 401") ||
    message.includes("Error POSTing to endpoint: Unauthorized") ||
    message.includes("401 Unauthorized")
  );
}

/**
 * Translates low-level HTTP / network / Cloudflare errors into clear diagnostics.
 */
export function formatTransportErrorMessage(
  error: unknown,
  config: Pick<RunConfig, "environmentLabel" | "targetUrl">,
): string {
  const statusCode = error instanceof StreamableHTTPError ? error.code : undefined;
  const rawMessage = error instanceof Error ? error.message : String(error);
  const lowerMessage = rawMessage.toLowerCase();

  if (isUnauthorizedError(error)) {
    return `Authentication failed (401 Unauthorized). Verify AUTHORIZATION Bearer token for ${config.targetUrl}.`;
  }

  if (
    lowerMessage.includes("cloudflareaccess.com") ||
    lowerMessage.includes("unexpected content type: text/html") ||
    (lowerMessage.includes("redirect") && lowerMessage.includes("302"))
  ) {
    return (
      `Blocked by Cloudflare Zero Trust Access on ${config.targetUrl}. ` +
      "Provide CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET (or use an SSH tunnel)."
    );
  }

  if (
    statusCode === 530 ||
    lowerMessage.includes(" 530") ||
    lowerMessage.includes("error 1033") ||
    lowerMessage.includes("argo tunnel")
  ) {
    return (
      `Cloudflare Tunnel for ${config.targetUrl} appears offline (HTTP 530/1033). ` +
      "Start cloudflared for local.blackout-machines.com or connect directly to http://127.0.0.1:8010/mcp."
    );
  }

  if (
    statusCode === 502 ||
    lowerMessage.includes("econnrefused") ||
    lowerMessage.includes("bad gateway")
  ) {
    return `Backend origin unreachable for ${config.targetUrl} (502 / ECONNREFUSED). Ensure bm_platform is running.`;
  }

  return `Blackout Machines MCP error (${config.environmentLabel}): ${rawMessage}`;
}

/**
 * Starts the bidirectional Streamable HTTP <-> Stdio MCP proxy until EOF or signal.
 */
export async function runMcpProxy(config: RunConfig): Promise<void> {
  const endpointUrl = new URL(config.targetUrl);
  const streamableTransport = new StreamableHTTPClientTransport(endpointUrl, {
    requestInit: {
      headers: buildRequestHeaders(config),
    },
  });
  const stdioTransport = new StdioServerTransport();

  let shuttingDown = false;
  const shutdown = (exitCode: number): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    void Promise.allSettled([stdioTransport.close(), streamableTransport.close()]).finally(() => {
      process.exit(exitCode);
    });
  };

  process.stdin.on("end", () => {
    console.error("Stdin stream ended by IDE process. Exiting.");
    shutdown(0);
  });
  process.stdin.on("close", () => {
    console.error("Stdin stream closed. Exiting.");
    shutdown(0);
  });

  const handleClientMessage = async (message: JSONRPCMessage): Promise<void> => {
    try {
      await streamableTransport.send(message);
    } catch (err: unknown) {
      const formatted = formatTransportErrorMessage(err, config);
      console.error("Failed to send MCP request:", formatted);
      if (isUnauthorizedError(err)) {
        shutdown(1);
        return;
      }
      if (isRequestWithMessageId(message)) {
        const errorResponse = createJsonRpcErrorResponse(message.id, formatted);
        await stdioTransport.send(errorResponse).catch((sendErr: unknown) => {
          console.error("Failed to deliver JSON-RPC error to stdio:", sendErr);
        });
      }
    }
  };

  stdioTransport.onmessage = (message: JSONRPCMessage) => {
    void handleClientMessage(message);
  };

  streamableTransport.onmessage = (message: JSONRPCMessage) => {
    void stdioTransport.send(message).catch((err: unknown) => {
      console.error("Failed to send MCP response to stdio:", err);
    });
  };

  streamableTransport.onerror = (error: Error) => {
    const formatted = formatTransportErrorMessage(error, config);
    if (config.debug || isUnauthorizedError(error)) {
      console.error("Streamable HTTP transport error:", formatted);
    }
    if (isUnauthorizedError(error)) {
      shutdown(1);
    }
  };

  stdioTransport.onerror = (error: Error) => {
    console.error("Stdio transport error:", error.message);
  };

  streamableTransport.onclose = () => {
    console.error("Streamable HTTP connection closed by backend.");
    shutdown(0);
  };

  stdioTransport.onclose = () => {
    console.error("Stdio connection closed by IDE.");
    shutdown(0);
  };

  process.on("SIGINT", () => {
    shutdown(0);
  });
  process.on("SIGTERM", () => {
    shutdown(0);
  });

  await streamableTransport.start();
  await stdioTransport.start();

  const cfAccessStatus = config.cfAccessClientId ? "enabled" : "off";
  console.error(
    `Connected to [${config.environmentLabel}] ${config.targetUrl} ` +
      `(Auth: ${maskSecret(config.authToken)}, CF-Access: ${cfAccessStatus})`,
  );
}
