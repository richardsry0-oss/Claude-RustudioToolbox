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

- Import is **disabled by default**. The Worker only registers `call_instance_from_toolbox` when `ENABLE_RUSTUDIO_IMPORT=true`. The tool requires a confirmed selection and always targets `Workspace`.
- Before enabling import on a public Worker, protect the Worker endpoint with an authentication layer that Claude supports. Do not leave an import-capable endpoint publicly accessible.
- Store any upstream RuStudio authorization value as a Worker secret, never in this repository.
- Never commit `.dev.vars`, tokens, passwords, or private tunnel details.
- The RuStudio bridge is a compatibility starter. It must be tested against the exact RuStudio MCP endpoint before relying on it; some servers require a different protocol version, authentication method, or session behavior.

## Local setup

1. Install Node.js and npm.
2. Run `npm install`.
3. Create a local `.dev.vars` file with:
   ```dotenv
   ENABLE_RUSTUDIO_IMPORT=false
   # Add only after confirming the endpoint and its authentication:
   # RUSTUDIO_MCP_URL=https://your-private-tunnel.example/mcp
   # RUSTUDIO_MCP_BEARER_TOKEN=...
   ```
4. Run `npm run dev`.
5. Connect an MCP client to the local `/mcp` endpoint.

## Deploy

Deploy with Wrangler after configuring Worker secrets and an authentication layer:

```sh
npm run deploy
```

Then connect Claude to the deployed `/mcp` URL. Do not enable importing until the Worker is access-controlled and the RuStudio bridge has been tested.

## Creator Store API

Search uses `GET https://apis.roblox.com/toolbox-service/v2/assets:search` with `searchCategoryType`, `query`, `maxPageSize`, and optional `pageToken`.

Official references:
- [Roblox Creator Store queries](https://create.roblox.com/docs/projects/assets/api)
- [Toolbox Service OpenAPI definition](https://github.com/Roblox/creator-docs/blob/main/content/en-us/reference/cloud/toolbox-service/v1.json)
- [Cloudflare MCP transport](https://developers.cloudflare.com/agents/model-context-protocol/protocol/transport/)
