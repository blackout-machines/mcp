import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ENVIRONMENT_URLS,
  buildRequestHeaders,
  maskSecret,
  parseConfig,
} from "./config.js";

void describe("parseConfig", () => {
  void it("handles help and version CLI flags", () => {
    assert.deepEqual(parseConfig(["node", "index.js", "--help"], {}), { action: "help" });
    assert.deepEqual(parseConfig(["node", "index.js", "-h"], {}), { action: "help" });
    assert.deepEqual(parseConfig(["node", "index.js", "--version"], {}), { action: "version" });
    assert.deepEqual(parseConfig(["node", "index.js", "-v"], {}), { action: "version" });
  });

  void it("resolves built-in local, stage, and prod presets", () => {
    const authEnv = { AUTHORIZATION: "Bearer bm_mcp_test_token" };

    const localCfg = parseConfig(["node", "index.js", "local"], authEnv);
    assert.equal(localCfg.action, "run");
    assert.equal(localCfg.environmentLabel, "local");
    assert.equal(localCfg.targetUrl, ENVIRONMENT_URLS.local);

    const stageCfg = parseConfig(["node", "index.js", "--env", "stage"], authEnv);
    assert.equal(stageCfg.action, "run");
    assert.equal(stageCfg.environmentLabel, "stage");
    assert.equal(stageCfg.targetUrl, ENVIRONMENT_URLS.stage);

    const prodCfg = parseConfig(["node", "index.js", "--env=prod"], authEnv);
    assert.equal(prodCfg.action, "run");
    assert.equal(prodCfg.environmentLabel, "prod");
    assert.equal(prodCfg.targetUrl, ENVIRONMENT_URLS.prod);
  });

  void it("resolves BM_MCP_ENV and BM_MCP_URL fallbacks and loopback URLs", () => {
    const envPresetCfg = parseConfig(["node", "index.js"], {
      BM_MCP_ENV: "prod",
      AUTHORIZATION: "bearer bm_mcp_123",
      DEBUG: "true",
    });
    assert.equal(envPresetCfg.action, "run");
    assert.equal(envPresetCfg.environmentLabel, "prod");
    assert.equal(envPresetCfg.authToken, "Bearer bm_mcp_123");
    assert.equal(envPresetCfg.debug, true);

    const envUrlCfg = parseConfig(["node", "index.js"], {
      BM_MCP_URL: "https://stage.blackout-machines.com/mcp",
      AUTHORIZATION: "Bearer bm_mcp_123",
    });
    assert.equal(envUrlCfg.action, "run");
    assert.equal(envUrlCfg.environmentLabel, "stage");

    const customLocalPortCfg = parseConfig(["node", "index.js", "local"], {
      BM_LOCAL_PORT: "9000",
      AUTHORIZATION: "Bearer bm_mcp_123",
    });
    assert.equal(customLocalPortCfg.action, "run");
    assert.equal(customLocalPortCfg.environmentLabel, "local");
    assert.equal(customLocalPortCfg.targetUrl, "http://127.0.0.1:9000/mcp");

    assert.throws(
      () =>
        parseConfig(["node", "index.js", "local"], {
          BM_LOCAL_PORT: "99999",
          AUTHORIZATION: "Bearer bm_mcp_123",
        }),
      /Invalid BM_LOCAL_PORT/,
    );

    for (const loopbackUrl of [
      "http://localhost:8010/mcp",
      "http://[::1]:8010/mcp",
    ]) {
      const cfg = parseConfig(["node", "index.js", loopbackUrl], {
        AUTHORIZATION: "Bearer bm_mcp_local",
      });
      assert.equal(cfg.action, "run");
      assert.equal(cfg.environmentLabel, "custom");
      assert.equal(cfg.targetUrl, loopbackUrl);
    }
  });

  void it("rejects insecure http:// on remote domains and invalid protocols", () => {
    const env = { AUTHORIZATION: "Bearer bm_mcp_secret" };

    for (const badUrl of [
      "http://blackout-machines.com/mcp",
      "http://stage.blackout-machines.com/mcp",
    ]) {
      assert.throws(() => parseConfig(["node", "index.js", badUrl], env), /Insecure http:\/\//);
    }

    assert.throws(
      () => parseConfig(["node", "index.js", "ftp://blackout-machines.com/mcp"], env),
      /Unsupported MCP URL protocol/,
    );
    assert.throws(
      () => parseConfig(["node", "index.js", "file:///etc/passwd"], env),
      /must include a valid host/,
    );
    assert.throws(
      () => parseConfig(["node", "index.js", "--env", "staging"], env),
      /Unsupported environment/,
    );
    assert.throws(() => parseConfig(["node", "index.js"], env), /Missing target environment/);
  });

  void it("validates AUTHORIZATION and Cloudflare Access header pairs", () => {
    assert.throws(
      () => parseConfig(["node", "index.js", "prod"], {}),
      /Missing AUTHORIZATION/,
    );
    assert.throws(
      () => parseConfig(["node", "index.js", "prod"], { AUTHORIZATION: "Basic abc" }),
      /Bearer scheme/,
    );
    assert.throws(
      () =>
        parseConfig(["node", "index.js", "prod"], {
          AUTHORIZATION: "Bearer bad\r\nX-Injected: 1",
        }),
      /control or newline characters/,
    );
    assert.throws(
      () =>
        parseConfig(["node", "index.js", "stage"], {
          AUTHORIZATION: "Bearer bm_mcp_stage",
          CF_ACCESS_CLIENT_ID: "only-id",
        }),
      /must be provided together/,
    );
    assert.throws(
      () =>
        parseConfig(["node", "index.js", "stage"], {
          AUTHORIZATION: "Bearer bm_mcp_stage",
          CF_ACCESS_CLIENT_ID: "valid-id",
          CF_ACCESS_CLIENT_SECRET: "bad\nsecret",
        }),
      /control or newline characters/,
    );

    const stageWithAccess = parseConfig(["node", "index.js", "stage"], {
      AUTHORIZATION: "Bearer bm_mcp_stage",
      CF_ACCESS_CLIENT_ID: "cf-id.access",
      CF_ACCESS_CLIENT_SECRET: "cf-secret-value",
    });
    assert.equal(stageWithAccess.action, "run");
    assert.deepEqual(buildRequestHeaders(stageWithAccess), {
      Authorization: "Bearer bm_mcp_stage",
      "CF-Access-Client-Id": "cf-id.access",
      "CF-Access-Client-Secret": "cf-secret-value",
    });
  });

  void it("masks short and long tokens safely", () => {
    assert.equal(maskSecret("short"), "***");
    assert.equal(maskSecret("Bearer bm_mcp_1234567890"), "Bearer bm_mcp_...");
  });
});
