# Claude RustudioToolbox

A single remote MCP server intended for Claude mobile. It combines Roblox Creator Store search with a guarded bridge to an existing RuStudio MCP endpoint.

## Tools

- `search_toolbox` — searches Creator Store assets by keyword and category.
- `call_instance_from_toolbox` — imports one user-selected and explicitly confirmed asset into `Workspace` through RuStudio. It is the only write action exposed by this server; the destination is fixed.

## Stack

- Cloudflare Workers + Agents SDK for a remote Streamable HTTP MCP endpoint.
- Roblox Creator Store Toolbox Service for asset search.
- Existing RuStudio MCP endpoint for importing.

## Important security notes

- Import is **disabled by default**. The Worker only registers `call_instance_from_toolbox` when `ENABLE_RUSTUDIO_IMPORT=true` **and** a separate `CLIENT_AUTH_TOKEN` secret of at least 32 characters is configured.
- When import is enabled, every non-root MCP request must include `Authorization: Bearer <CLIENT_AUTH_TOKEN>`. Requests without the correct token are rejected with HTTP 401. If the token is missing or too short, the endpoint fails closed with HTTP 503.
- `CLIENT_AUTH_TOKEN` is a client-to-Worker credential. `RUSTUDIO_MCP_BEARER_TOKEN` is a separate Worker-to-RuStudio credential. Never reuse or expose the upstream token as the client token.
- The import tool requires explicit confirmation and always targets `Workspace`.
- Store both authorization values as Worker secrets, never in this repository. Configure the MCP client to send the client token as an Authorization bearer header before enabling import.
- Never commit `.dev.vars`, tokens, passwords, or private tunnel details.
- The RuStudio bridge is a compatibility starter. It must be tested against the exact RuStudio MCP endpoint before relying on it; some servers require a different protocol version, authentication method, or session behavior.

## Local setup

1. Install Node.js and npm.
2. Run `npm install`.
3. Create a local `.dev.vars` file:
   ```dotenv
   ENABLE_RUSTUDIO_IMPORT=false
   # Only set after configuring the MCP client to send this bearer token:
   # CLIENT_AUTH_TOKEN=use-a-random-secret-at-least-32-characters-long
   # RUSTUDIO_MCP_URL=https://your-private-tunnel.example/mcp
   # RUSTUDIO_MCP_BEARER_TOKEN=...
   ```
4. Run `npm run dev`.
5. Connect an MCP client to the local `/mcp` endpoint.

## Deploy

This repository deploys a separate Worker named `rustudio-asset-import`. Do not use the existing `claude-rustudio-toolbox` Worker name, which belongs to the ChatGPT bridge.

Set secrets on `rustudio-asset-import` with Wrangler (do not put their values in source control):

```sh
npx wrangler secret put CLIENT_AUTH_TOKEN
npx wrangler secret put RUSTUDIO_MCP_URL
npx wrangler secret put RUSTUDIO_MCP_BEARER_TOKEN
```

Keep `ENABLE_RUSTUDIO_IMPORT=false` until the MCP client has been configured with the matching `Authorization: Bearer` header and the RuStudio bridge has been tested. Only then enable importing and deploy:

```sh
npm run deploy
```

Do not enable importing until the Worker is access-controlled and the RuStudio bridge has been tested.

## Creator Store API

Search uses `GET https://apis.roblox.com/toolbox-service/v2/assets:search` with `searchCategoryType`, `query`, `maxPageSize`, and optional `pageToken`.

Official references:
- [Roblox Creator Store queries](https://create.roblox.com/docs/projects/assets/api)
- [Toolbox Service OpenAPI definition](https://github.com/Roblox/creator-docs/blob/main/content/en-us/reference/cloud/toolbox-service/v1.json)
- [Cloudflare MCP transport](https://developers.cloudflare.com/agents/model-context-protocol/protocol/transport/)
