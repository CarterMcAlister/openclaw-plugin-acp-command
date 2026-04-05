# openclaw-plugin-acp-command

Adds a `/codex` slash command for OpenClaw. On Discord, it dispatches the equivalent of:

```text
/acp spawn codex --mode persistent --thread auto
```

This is useful when you want a short, deterministic command for starting persistent Codex ACP sessions in Discord channels or threads.

## Install

From a local checkout:

```bash
openclaw plugins install -l /absolute/path/to/openclaw-plugin-acp-command
openclaw plugins enable codex-command
```

Then restart the gateway.

## Config

Optional plugin config:

```json5
{
  "plugins": {
    "entries": {
      "codex-command": {
        "enabled": true,
        "config": {
          "agentId": "codex",
          "mode": "persistent",
          "thread": "auto",
          "cwd": "/home/dev/project",
          "label": "project-codex"
        }
      }
    }
  }
}
```

The command also accepts extra ACP spawn flags after `/codex`, and later flags override the plugin defaults.

Examples:

```text
/codex
/codex --cwd /workspace/repo
/codex --label wrangler --thread here
```

## Notes

- The plugin currently implements `/codex` for Discord only.
- When invoked inside a Discord thread, the plugin resolves the parent channel and preserves thread metadata so `--thread auto` behaves like the built-in ACP command.
- OpenClaw still needs ACP enabled and a compatible backend configured.
