# @blackout-machines/mcp-client

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org)

Official [Model Context Protocol (MCP)](https://modelcontextprotocol.io) proxy client for **[Blackout Machines](https://blackout-machines.com)**.

Bridges desktop AI assistants and IDEs (**Antigravity IDE**, **Cursor**, **Claude Desktop**, **VS Code**) using **Stdio (JSON-RPC 2.0)** to the Blackout Machines Django MCP backend over stateless **Streamable HTTP** (`POST /mcp`).

Supports all three Blackout Machines environments out of the box:

| Environment | Preset | Endpoint | Security & Transport |
| :--- | :--- | :--- | :--- |
| **Local** | `local` | `http://127.0.0.1:8010/mcp` | Direct local Docker container `bm_platform_local` (`BM_LOCAL_PORT` override) |
| **Stage** | `stage` | `https://stage.blackout-machines.com/mcp` | HTTPS + Cloudflare Zero Trust Access (`CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET`) |
| **Prod** | `prod` | `https://blackout-machines.com/mcp` | HTTPS + Bearer token (`AUTHORIZATION`) |

---

## Quick Start (`npx`)

```bash
# Local (direct connection to bm_platform_local on 127.0.0.1:8010)
AUTHORIZATION="Bearer bm_mcp_LOCAL_TOKEN" npx -y @blackout-machines/mcp-client local

# Stage (with Cloudflare Zero Trust Service Token)
AUTHORIZATION="Bearer bm_mcp_STAGE_TOKEN" \
CF_ACCESS_CLIENT_ID="YOUR_CF_ID" \
CF_ACCESS_CLIENT_SECRET="YOUR_CF_SECRET" \
npx -y @blackout-machines/mcp-client stage

# Production
AUTHORIZATION="Bearer bm_mcp_YOUR_TOKEN" npx -y @blackout-machines/mcp-client prod
```

---

## IDE Configurations (All 3 Environments)

Add one or all environments to your IDE's MCP config:

- **Antigravity IDE:** `~/.gemini/config/mcp_config.json`
- **Cursor:** `.cursor/mcp.json`
- **Claude Desktop (macOS):** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Claude Desktop (Windows):** `%APPDATA%\Claude\claude_desktop_config.json`
- **VS Code:** `.vscode/mcp.json`

```json
{
  "mcpServers": {
    "blackout-machines-local": {
      "command": "npx",
      "args": ["-y", "@blackout-machines/mcp-client", "local"],
      "env": {
        "AUTHORIZATION": "Bearer bm_mcp_YOUR_LOCAL_TOKEN"
      }
    },
    "blackout-machines-stage": {
      "command": "npx",
      "args": ["-y", "@blackout-machines/mcp-client", "stage"],
      "env": {
        "AUTHORIZATION": "Bearer bm_mcp_YOUR_STAGE_TOKEN",
        "CF_ACCESS_CLIENT_ID": "YOUR_CF_ACCESS_CLIENT_ID",
        "CF_ACCESS_CLIENT_SECRET": "YOUR_CF_ACCESS_CLIENT_SECRET"
      }
    },
    "blackout-machines-prod": {
      "command": "npx",
      "args": ["-y", "@blackout-machines/mcp-client", "prod"],
      "env": {
        "AUTHORIZATION": "Bearer bm_mcp_YOUR_PROD_TOKEN"
      }
    }
  }
}
```

---

## CLI Options & Environment Variables

| Option / Flag | Description |
| :--- | :--- |
| `<local \| stage \| prod \| url>` | Built-in environment preset or explicit MCP endpoint URL |
| `--env <name>` | Explicitly choose `local`, `stage`, or `prod` |
| `-h`, `--help` | Show CLI usage information |
| `-v`, `--version` | Print package version |

| Variable | Required | Description |
| :--- | :--- | :--- |
| `AUTHORIZATION` | **Yes** | Bearer token bound to an active Django user (`Bearer bm_mcp_...`) |
| `CF_ACCESS_CLIENT_ID` | Conditional | Cloudflare Zero Trust Access Client ID (for `stage`, must pair with secret) |
| `CF_ACCESS_CLIENT_SECRET` | Conditional | Cloudflare Zero Trust Access Client Secret (for `stage`, must pair with ID) |
| `BM_LOCAL_PORT` | No | Local Django port override for the `local` preset (default: `8010`) |
| `BM_MCP_URL` | No | Fallback MCP endpoint URL when no CLI target is provided |
| `BM_MCP_ENV` | No | Fallback preset (`local`, `stage`, or `prod`) |
| `DEBUG` | No | Set to `"true"` or `"1"` for verbose diagnostics on `stderr` |

---

## Development

```bash
npm install
npm run lint
npm run typecheck
npm test
npm pack --dry-run
```

## License

[MIT](LICENSE) — Copyright (c) 2026 Ariadna Soft OOD (Blackout Machines).
