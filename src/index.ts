#!/usr/bin/env node

/**
 * CLI entrypoint for the Blackout Machines MCP Streamable HTTP -> Stdio proxy.
 */

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ENVIRONMENT_URLS, parseConfig } from "./config.js";
import { runMcpProxy } from "./proxy.js";

export {
  ENVIRONMENT_URLS,
  buildRequestHeaders,
  isEnvironmentPreset,
  maskSecret,
  parseConfig,
  validateTargetUrl,
  type ConfigResult,
  type EnvironmentLabel,
  type EnvironmentPreset,
  type RunConfig,
} from "./config.js";
export {
  createJsonRpcErrorResponse,
  formatTransportErrorMessage,
  isRequestWithMessageId,
  isUnauthorizedError,
  runMcpProxy,
} from "./proxy.js";

interface PackageMetadata {
  readonly version?: string;
}

/**
 * Reads the package version from package.json adjacent to the compiled dist/ folder.
 */
export function getPackageVersion(): string {
  try {
    const pkgUrl = new URL("../package.json", import.meta.url);
    const content = readFileSync(pkgUrl, "utf-8");
    const parsed = JSON.parse(content) as PackageMetadata;
    return parsed.version ?? "0.1.0";
  } catch {
    return "0.1.0";
  }
}

function printHelp(): void {
  console.log(`
Blackout Machines MCP Client (Streamable HTTP to Stdio Proxy)

Usage:
  npx -y @blackout-machines/mcp-client <local|stage|prod|endpoint_url>
  blackout-machines-mcp <local|stage|prod|endpoint_url>

Environment Presets:
  local   ${ENVIRONMENT_URLS.local}
  stage   ${ENVIRONMENT_URLS.stage}
  prod    ${ENVIRONMENT_URLS.prod}

Options:
  --env <name>   Select environment preset explicitly (local, stage, prod)
  -h, --help     Show this help message and exit
  -v, --version  Show version number and exit

Environment Variables:
  AUTHORIZATION            Required Bearer token ("Bearer bm_mcp_...")
  CF_ACCESS_CLIENT_ID      Optional Cloudflare Zero Trust Service Token ID (for stage/local)
  CF_ACCESS_CLIENT_SECRET  Optional Cloudflare Zero Trust Service Token Secret
  BM_MCP_URL               Optional fallback MCP URL if no CLI target is passed
  BM_MCP_ENV               Optional fallback preset (local | stage | prod)
  DEBUG                    Set to "true" or "1" for verbose stderr diagnostics

Examples:
  AUTHORIZATION="Bearer bm_mcp_..." npx -y @blackout-machines/mcp-client local
  AUTHORIZATION="Bearer bm_mcp_..." CF_ACCESS_CLIENT_ID="..." CF_ACCESS_CLIENT_SECRET="..." npx -y @blackout-machines/mcp-client stage
  AUTHORIZATION="Bearer bm_mcp_..." npx -y @blackout-machines/mcp-client prod
  AUTHORIZATION="Bearer bm_mcp_..." npx -y @blackout-machines/mcp-client http://127.0.0.1:8010/mcp
`);
}

function isMainModule(): boolean {
  const invokedPath = process.argv[1];
  if (!invokedPath) {
    return false;
  }
  try {
    const currentFile = fileURLToPath(import.meta.url);
    const invokedFile = realpathSync(invokedPath);
    return currentFile === invokedFile;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  const config = parseConfig(process.argv, process.env);

  if (config.action === "help") {
    printHelp();
    process.exit(0);
  }

  if (config.action === "version") {
    console.log(getPackageVersion());
    process.exit(0);
  }

  await runMcpProxy(config);
}

if (isMainModule()) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exit(1);
  });
}
