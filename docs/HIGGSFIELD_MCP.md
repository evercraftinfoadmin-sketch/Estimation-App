# Higgsfield connection for Claude

Higgsfield (AI image and video generation) has an official MCP server:
`https://mcp.higgsfield.ai/mcp`. It signs in with your Higgsfield account (OAuth, no API key
in this repository). Generations use your Higgsfield credits; a paid Higgsfield plan is required.

This only connects Higgsfield to Claude. The Estimation app itself does not call Higgsfield.

## claude.ai, Claude Desktop and Claude Code on the web (recommended)

1. claude.ai → Settings → Connectors → **Add custom connector**.
2. Name: `Higgsfield`, URL: `https://mcp.higgsfield.ai/mcp`.
3. Click **Connect** and sign in to Higgsfield to authorize.
4. Turn the connector on in a chat (the tools menu) or in a new Claude Code session.

If it later says the token expired: Settings → Connectors → Higgsfield → Disconnect, then connect again.

## Claude Code in a terminal

`.mcp.json` at the repository root registers the server for this project. Open Claude Code in
the repository, approve the `higgsfield` server when asked, then run `/mcp` and choose
**Authenticate** for `higgsfield`. Without the project file:

```
claude mcp add --transport http higgsfield https://mcp.higgsfield.ai/mcp
```
