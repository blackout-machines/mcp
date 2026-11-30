/**
 * Configuration, environment preset resolution, and security validation
 * for the Blackout Machines MCP proxy CLI.
 */

export type EnvironmentPreset = "local" | "stage" | "prod";
export type EnvironmentLabel = EnvironmentPreset | "custom";

export const ENVIRONMENT_URLS: Readonly<Record<EnvironmentPreset, string>> = {
  local: "http://127.0.0.1:8010/mcp",
  stage: "https://stage.blackout-machines.com/mcp",
  prod: "https://blackout-machines.com/mcp",
};

function resolveLocalPresetUrl(env: NodeJS.ProcessEnv): string {
  const portRaw = env.BM_LOCAL_PORT?.trim();
  if (!portRaw) {
    return ENVIRONMENT_URLS.local;
  }
  if (!/^\d+$/.test(portRaw)) {
    throw new Error(`Invalid BM_LOCAL_PORT '${portRaw}'. Expected a TCP port between 1 and 65535.`);
  }
  const portNum = Number(portRaw);
  if (portNum < 1 || portNum > 65535) {
    throw new Error(`Invalid BM_LOCAL_PORT '${portRaw}'. Expected a TCP port between 1 and 65535.`);
  }
  return `http://127.0.0.1:${String(portNum)}/mcp`;
}

export interface RunConfig {
  readonly action: "run";
  readonly environmentLabel: EnvironmentLabel;
  readonly targetUrl: string;
  readonly authToken: string;
  readonly cfAccessClientId?: string;
  readonly cfAccessClientSecret?: string;
  readonly debug: boolean;
}

export type ConfigResult =
  | { readonly action: "help" }
  | { readonly action: "version" }
  | RunConfig;

interface CloudflareAccessCredentials {
  readonly cfAccessClientId?: string;
  readonly cfAccessClientSecret?: string;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Type guard verifying whether a string is one of the 3 built-in environments.
 */
export function isEnvironmentPreset(value: string): value is EnvironmentPreset {
  return value === "local" || value === "stage" || value === "prod";
}

function assertNoControlChars(value: string, label: string): void {
  for (let idx = 0; idx < value.length; idx += 1) {
    const code = value.charCodeAt(idx);
    if (code < 32 || code === 127) {
      throw new Error(`${label} must not contain control or newline characters.`);
    }
  }
}

/**
 * Validates target MCP endpoint URL, enforcing HTTPS for all remote hosts.
 */
export function validateTargetUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid target MCP URL: ${rawUrl}`);
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    throw new Error(`Target MCP URL must include a valid host: ${rawUrl}`);
  }
  if (protocol === "https:") {
    return parsed.toString();
  }
  if (protocol === "http:") {
    if (!LOOPBACK_HOSTS.has(hostname)) {
      throw new Error(
        "Insecure http:// URL is only allowed for loopback hosts (localhost, 127.0.0.1, ::1). Use https:// for remote endpoints.",
      );
    }
    return parsed.toString();
  }
  throw new Error(`Unsupported MCP URL protocol '${parsed.protocol}'. Use https://.`);
}

function validateAuthorizationHeader(rawAuth: string | undefined): string {
  const trimmed = rawAuth?.trim() ?? "";
  if (!trimmed) {
    throw new Error(
      "Missing AUTHORIZATION environment variable.\n" +
        "Provide your Blackout Machines MCP token via AUTHORIZATION='Bearer <token>'.",
    );
  }
  assertNoControlChars(trimmed, "AUTHORIZATION");
  const tokenPart = /^bearer\s+(\S+)$/i.exec(trimmed)?.[1];
  if (!tokenPart) {
    throw new Error(
      "AUTHORIZATION must use the Bearer scheme without spaces inside the token: 'Bearer <token>'.",
    );
  }
  return `Bearer ${tokenPart}`;
}

function parseCloudflareAccessHeaders(env: NodeJS.ProcessEnv): CloudflareAccessCredentials {
  const clientId = env.CF_ACCESS_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.CF_ACCESS_CLIENT_SECRET?.trim() ?? "";
  if (!clientId && !clientSecret) {
    return {};
  }
  if (!clientId || !clientSecret) {
    throw new Error(
      "Both CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET must be provided together.",
    );
  }
  assertNoControlChars(clientId, "CF_ACCESS_CLIENT_ID");
  assertNoControlChars(clientSecret, "CF_ACCESS_CLIENT_SECRET");
  return { cfAccessClientId: clientId, cfAccessClientSecret: clientSecret };
}

function inferEnvironmentLabel(targetUrl: string): EnvironmentLabel {
  for (const preset of ["local", "stage", "prod"] as const) {
    if (ENVIRONMENT_URLS[preset] === targetUrl) {
      return preset;
    }
  }
  return "custom";
}

function resolveTarget(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): { readonly environmentLabel: EnvironmentLabel; readonly targetUrl: string } {
  let envFlag: string | undefined;
  let positional: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (token === undefined) {
      continue;
    }
    if (token === "--env") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("Flag '--env' requires an environment name: local, stage, or prod.");
      }
      envFlag = next;
      i += 1;
    } else if (token.startsWith("--env=")) {
      envFlag = token.slice("--env=".length);
    } else if (!token.startsWith("-") && positional === undefined) {
      positional = token;
    }
  }

  const presetCandidate = envFlag ?? positional;
  if (presetCandidate !== undefined) {
    const normalized = presetCandidate.trim().toLowerCase();
    if (isEnvironmentPreset(normalized)) {
      const url = normalized === "local" ? resolveLocalPresetUrl(env) : ENVIRONMENT_URLS[normalized];
      return { environmentLabel: normalized, targetUrl: url };
    }
    if (envFlag !== undefined) {
      throw new Error(`Unsupported environment '${envFlag}'. Use local, stage, or prod.`);
    }
    const validatedUrl = validateTargetUrl(presetCandidate);
    return { environmentLabel: inferEnvironmentLabel(validatedUrl), targetUrl: validatedUrl };
  }

  const envUrl = env.BM_MCP_URL?.trim();
  if (envUrl) {
    const validatedUrl = validateTargetUrl(envUrl);
    return { environmentLabel: inferEnvironmentLabel(validatedUrl), targetUrl: validatedUrl };
  }

  const envPreset = env.BM_MCP_ENV?.trim().toLowerCase();
  if (envPreset) {
    if (!isEnvironmentPreset(envPreset)) {
      throw new Error(`Unsupported BM_MCP_ENV '${envPreset}'. Use local, stage, or prod.`);
    }
    const url = envPreset === "local" ? resolveLocalPresetUrl(env) : ENVIRONMENT_URLS[envPreset];
    return { environmentLabel: envPreset, targetUrl: url };
  }

  throw new Error(
    "Missing target environment or MCP endpoint URL.\n" +
      "Usage: npx -y @blackout-machines/mcp-client <local|stage|prod|endpoint_url>\n" +
      "Try 'blackout-machines-mcp --help' for more options.",
  );
}

/** Masks sensitive bearer tokens before printing diagnostics to stderr. */
export function maskSecret(value: string): string {
  return value.length <= 14 ? "***" : `${value.slice(0, 14)}...`;
}

/** Builds outbound HTTP headers for StreamableHTTPClientTransport requests. */
export function buildRequestHeaders(
  config: Pick<RunConfig, "authToken" | "cfAccessClientId" | "cfAccessClientSecret">,
): Record<string, string> {
  const headers: Record<string, string> = { Authorization: config.authToken };
  if (config.cfAccessClientId && config.cfAccessClientSecret) {
    headers["CF-Access-Client-Id"] = config.cfAccessClientId;
    headers["CF-Access-Client-Secret"] = config.cfAccessClientSecret;
  }
  return headers;
}

/** Parses CLI flags, target environment/URL, and security credentials from argv and env. */
export function parseConfig(argv: readonly string[], env: NodeJS.ProcessEnv): ConfigResult {
  const args = argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    return { action: "help" };
  }
  if (args.includes("--version") || args.includes("-v")) {
    return { action: "version" };
  }

  const target = resolveTarget(args, env);
  const authToken = validateAuthorizationHeader(env.AUTHORIZATION);
  const cfAccess = parseCloudflareAccessHeaders(env);
  const debugRaw = env.DEBUG?.trim().toLowerCase();
  const debug = debugRaw === "1" || debugRaw === "true";

  return {
    action: "run",
    environmentLabel: target.environmentLabel,
    targetUrl: target.targetUrl,
    authToken,
    ...cfAccess,
    debug,
  };
}
