import { randomUUID } from "node:crypto";
import type { ReplyPayload } from "openclaw/plugin-sdk";
import { resolveDiscordAccount } from "openclaw/plugin-sdk/discord";
import type { OpenClawConfig } from "openclaw/plugin-sdk/core";
import type { OpenClawPluginApi, PluginCommandContext } from "openclaw/plugin-sdk/core";

type CodexCommandPluginConfig = {
  agentId?: unknown;
  mode?: unknown;
  thread?: unknown;
  cwd?: unknown;
  label?: unknown;
};

type DiscordChannelPayload = {
  type?: number;
  parent_id?: string | null;
};

type RoutePeer = {
  kind: "direct" | "group" | "channel";
  id: string;
};

type DiscordInvocationContext = {
  chatType: "direct" | "group" | "channel";
  from: string;
  to: string;
  originatingTo: string;
  routePeer?: RoutePeer;
  parentRoutePeer?: RoutePeer;
  messageThreadId?: string;
  threadParentId?: string;
};

const DEFAULT_AGENT_ID = "codex";
const DEFAULT_MODE = "persistent";
const DEFAULT_THREAD_MODE = "auto";
const DISCORD_PUBLIC_THREAD = 11;
const DISCORD_PRIVATE_THREAD = 12;
const DISCORD_ANNOUNCEMENT_THREAD = 10;

function asTrimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed || undefined;
}

function resolveAgentId(pluginConfig: CodexCommandPluginConfig | undefined): string {
  return asTrimmedString(pluginConfig?.agentId) ?? DEFAULT_AGENT_ID;
}

function resolveMode(pluginConfig: CodexCommandPluginConfig | undefined): "persistent" | "oneshot" {
  return pluginConfig?.mode === "oneshot" ? "oneshot" : "persistent";
}

function resolveThreadMode(
  pluginConfig: CodexCommandPluginConfig | undefined,
): "auto" | "here" | "off" {
  if (pluginConfig?.thread === "here" || pluginConfig?.thread === "off") {
    return pluginConfig.thread;
  }
  return DEFAULT_THREAD_MODE;
}

function isDiscordThreadType(channelType: number | undefined): boolean {
  return (
    channelType === DISCORD_ANNOUNCEMENT_THREAD ||
    channelType === DISCORD_PUBLIC_THREAD ||
    channelType === DISCORD_PRIVATE_THREAD
  );
}

async function fetchDiscordChannel(params: {
  token: string;
  channelId: string;
}): Promise<DiscordChannelPayload> {
  const response = await fetch(`https://discord.com/api/v10/channels/${params.channelId}`, {
    headers: {
      Authorization: `Bot ${params.token}`,
    },
  });
  if (!response.ok) {
    throw new Error(`Discord channel lookup failed (${response.status})`);
  }
  return (await response.json()) as DiscordChannelPayload;
}

function buildSpawnPrompt(params: {
  pluginConfig: CodexCommandPluginConfig | undefined;
  args?: string;
}): string {
  const tokens = [
    "/acp spawn",
    resolveAgentId(params.pluginConfig),
    "--mode",
    resolveMode(params.pluginConfig),
    "--thread",
    resolveThreadMode(params.pluginConfig),
  ];

  const cwd = asTrimmedString(params.pluginConfig?.cwd);
  if (cwd) {
    tokens.push("--cwd", cwd);
  }

  const label = asTrimmedString(params.pluginConfig?.label);
  if (label) {
    tokens.push("--label", label);
  }

  const extraArgs = asTrimmedString(params.args);
  return extraArgs ? `${tokens.join(" ")} ${extraArgs}` : tokens.join(" ");
}

async function resolveDiscordInvocationContext(params: {
  cfg: OpenClawConfig;
  ctx: PluginCommandContext;
}): Promise<DiscordInvocationContext> {
  const senderId = asTrimmedString(params.ctx.senderId);
  const channelId = asTrimmedString(params.ctx.channelId);
  const rawFrom = asTrimmedString(params.ctx.from);
  const rawTo = asTrimmedString(params.ctx.to);

  const fallbackTo = rawTo ?? (senderId ? `slash:${senderId}` : "slash:unknown");

  if (rawFrom?.startsWith("discord:group:") && channelId) {
    return {
      chatType: "group",
      from: rawFrom,
      to: fallbackTo,
      originatingTo: `channel:${channelId}`,
      routePeer: { kind: "group", id: channelId },
    };
  }

  if (rawFrom?.startsWith("discord:") && !rawFrom.startsWith("discord:channel:") && senderId) {
    return {
      chatType: "direct",
      from: rawFrom,
      to: fallbackTo,
      originatingTo: `user:${senderId}`,
      routePeer: { kind: "direct", id: senderId },
    };
  }

  if (!channelId) {
    return {
      chatType: "channel",
      from: rawFrom ?? `discord:channel:unknown`,
      to: fallbackTo,
      originatingTo: "channel:unknown",
    };
  }

  const account = resolveDiscordAccount({
    cfg: params.cfg,
    accountId: params.ctx.accountId,
  });

  if (account.token) {
    try {
      const channel = await fetchDiscordChannel({
        token: account.token,
        channelId,
      });
      const parentId = asTrimmedString(channel.parent_id);
      if (isDiscordThreadType(channel.type) && parentId) {
        return {
          chatType: "channel",
          from: rawFrom ?? `discord:channel:${channelId}`,
          to: fallbackTo,
          originatingTo: `channel:${channelId}`,
          routePeer: { kind: "channel", id: channelId },
          parentRoutePeer: { kind: "channel", id: parentId },
          messageThreadId: channelId,
          threadParentId: parentId,
        };
      }
    } catch {
      // Best effort. If lookup fails, fall back to treating the channel as a normal channel.
    }
  }

  return {
    chatType: "channel",
    from: rawFrom ?? `discord:channel:${channelId}`,
    to: fallbackTo,
    originatingTo: `channel:${channelId}`,
    routePeer: { kind: "channel", id: channelId },
  };
}

function pickReplyPayload(replies: ReplyPayload[]): ReplyPayload {
  return replies.at(-1) ?? { text: "⚠️ /codex completed without a reply payload." };
}

export default function register(api: OpenClawPluginApi) {
  api.registerCommand({
    name: "codex",
    description:
      "Spawn a persistent Codex ACP session and bind it to this Discord channel or thread.",
    acceptsArgs: true,
    handler: async (ctx) => {
      if (ctx.channel !== "discord") {
        return { text: "⚠️ /codex is currently implemented for Discord only." };
      }

      const cfg = api.runtime.config.loadConfig();
      const pluginConfig = (api.pluginConfig ?? {}) as CodexCommandPluginConfig;
      const invocation = await resolveDiscordInvocationContext({ cfg, ctx });
      const prompt = buildSpawnPrompt({
        pluginConfig,
        args: ctx.args,
      });
      const route = api.runtime.channel.routing.resolveAgentRoute({
        cfg,
        channel: "discord",
        accountId: ctx.accountId,
        peer: invocation.routePeer,
        parentPeer: invocation.parentRoutePeer,
      });

      const ctxPayload = api.runtime.channel.reply.finalizeInboundContext({
        Body: prompt,
        BodyForAgent: prompt,
        RawBody: prompt,
        CommandBody: prompt,
        From: invocation.from,
        To: invocation.to,
        SessionKey: route.sessionKey,
        CommandTargetSessionKey: route.sessionKey,
        AccountId: route.accountId,
        ChatType: invocation.chatType,
        ConversationLabel: invocation.routePeer?.id ?? route.sessionKey,
        SenderId: ctx.senderId,
        Provider: "discord" as const,
        Surface: "discord" as const,
        WasMentioned: true,
        MessageSid: `codex-command:${randomUUID()}`,
        Timestamp: Date.now(),
        CommandAuthorized: ctx.isAuthorizedSender,
        CommandSource: "native" as const,
        OriginatingChannel: "discord" as const,
        OriginatingTo: invocation.originatingTo,
        ...(invocation.messageThreadId ? { MessageThreadId: invocation.messageThreadId } : {}),
        ...(invocation.threadParentId ? { ThreadParentId: invocation.threadParentId } : {}),
      });

      const replies: ReplyPayload[] = [];
      const { dispatcher, replyOptions, markDispatchIdle } =
        api.runtime.channel.reply.createReplyDispatcherWithTyping({
          deliver: async (payload) => {
            replies.push(payload);
          },
        });

      try {
        await api.runtime.channel.reply.withReplyDispatcher({
          dispatcher,
          onSettled: () => {
            markDispatchIdle();
          },
          run: () =>
            api.runtime.channel.reply.dispatchReplyFromConfig({
              ctx: ctxPayload,
              cfg,
              dispatcher,
              replyOptions,
            }),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { text: `⚠️ /codex failed: ${message}` };
      }

      return pickReplyPayload(replies);
    },
  });
}
