import type {
  OpenClawPluginApi,
  OpenClawPluginCommandDefinition,
  PluginCommandContext,
} from "openclaw/plugin-sdk/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveDiscordAccount: vi.fn(),
}));

vi.mock("openclaw/plugin-sdk/discord", () => ({
  resolveDiscordAccount: mocks.resolveDiscordAccount,
}));

import registerCodexCommand from "./index.js";

function createApi(params?: {
  pluginConfig?: Record<string, unknown>;
  cfg?: Record<string, unknown>;
  registerCommand?: (command: OpenClawPluginCommandDefinition) => void;
}) {
  const finalizeInboundContext = vi.fn((value) => value);
  const createReplyDispatcherWithTyping = vi.fn((options: { deliver: (payload: unknown) => Promise<void> }) => ({
    dispatcher: {
      marker: "dispatcher",
      __deliver: options.deliver,
    },
    replyOptions: { marker: "reply-options" },
    markDispatchIdle: vi.fn(),
  }));
  const dispatchReplyFromConfig = vi.fn(async (params: { dispatcher: { __deliver?: (payload: unknown) => Promise<void> } }) => {
    await params.dispatcher.__deliver?.({ text: "spawned" });
    return { queuedFinal: true, counts: { tool: 0, block: 0, final: 1 } };
  });
  const withReplyDispatcher = vi.fn(async (params: { run: () => Promise<unknown>; onSettled?: () => Promise<void> | void }) => {
    try {
      return await params.run();
    } finally {
      await params.onSettled?.();
    }
  });
  const resolveAgentRoute = vi.fn(() => ({
    agentId: "clide-dev",
    accountId: "clide",
    sessionKey: "agent:clide-dev:main",
  }));

  return {
    api: {
      id: "codex-command",
      name: "codex-command",
      source: "test",
      config: (params?.cfg ?? {}) as OpenClawPluginApi["config"],
      pluginConfig: params?.pluginConfig ?? {},
      runtime: {
        config: {
          loadConfig: () => params?.cfg ?? {},
          writeConfigFile: vi.fn(),
        },
        channel: {
          routing: {
            resolveAgentRoute,
          },
          reply: {
            finalizeInboundContext,
            createReplyDispatcherWithTyping,
            dispatchReplyFromConfig,
            withReplyDispatcher,
          },
        },
      } as unknown as OpenClawPluginApi["runtime"],
      logger: { info() {}, warn() {}, error() {} },
      registerTool() {},
      registerHook() {},
      registerHttpRoute() {},
      registerChannel() {},
      registerGatewayMethod() {},
      registerCli() {},
      registerCliBackend() {},
      registerService() {},
      registerSpeechProvider() {},
      registerMediaUnderstandingProvider() {},
      registerWorkflowProvider() {},
      registerAuthProvider() {},
      registerGatewayTransport() {},
      registerGatewayClientAdapter() {},
      registerPairingProvider() {},
      registerSkillSource() {},
      registerHookPack() {},
      registerInstallValidator() {},
      registerInteractiveHandler() {},
      registerProvider() {},
      registerContextEngine() {},
      registerCommand: params?.registerCommand ?? (() => {}),
      resolvePath: (input: string) => input,
      registrationMode: "immediate",
      on() {},
    } as unknown as OpenClawPluginApi,
    finalizeInboundContext,
    createReplyDispatcherWithTyping,
    dispatchReplyFromConfig,
    withReplyDispatcher,
    resolveAgentRoute,
  };
}

function createDiscordContext(params?: Partial<PluginCommandContext>): PluginCommandContext {
  return {
    senderId: "229368065542848512",
    channel: "discord",
    channelId: "1490000000000000000",
    isAuthorizedSender: true,
    commandBody: "/codex",
    config: {},
    from: "discord:channel:1490000000000000000",
    to: "slash:229368065542848512",
    accountId: "clide",
    requestConversationBinding: async () => ({ status: "error", message: "unsupported" }),
    detachConversationBinding: async () => ({ removed: false }),
    getCurrentConversationBinding: async () => null,
    ...params,
  };
}

describe("codex-command plugin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveDiscordAccount.mockReturnValue({ token: "discord-token" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ type: 0, parent_id: null }),
    }));
  });

  it("registers /codex and dispatches a synthetic /acp spawn prompt", async () => {
    let command: OpenClawPluginCommandDefinition | undefined;
    const harness = createApi({
      registerCommand: (next) => {
        command = next;
      },
    });

    registerCodexCommand(harness.api);
    const reply = await command?.handler(createDiscordContext());

    expect(command?.name).toBe("codex");
    expect(reply).toEqual({ text: "spawned" });

    expect(harness.resolveAgentRoute).toHaveBeenCalledWith({
      cfg: {},
      channel: "discord",
      accountId: "clide",
      peer: { kind: "channel", id: "1490000000000000000" },
      parentPeer: undefined,
    });

    expect(harness.finalizeInboundContext).toHaveBeenCalledWith(
      expect.objectContaining({
        Body: "/acp spawn codex --mode persistent --thread auto",
        CommandBody: "/acp spawn codex --mode persistent --thread auto",
        SessionKey: "agent:clide-dev:main",
        CommandTargetSessionKey: "agent:clide-dev:main",
      }),
    );
    expect(harness.withReplyDispatcher).toHaveBeenCalledTimes(1);
    expect(harness.dispatchReplyFromConfig).toHaveBeenCalledTimes(1);
  });

  it("resolves Discord threads and preserves parent + thread metadata", async () => {
    let command: OpenClawPluginCommandDefinition | undefined;
    const harness = createApi({
      registerCommand: (next) => {
        command = next;
      },
    });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ type: 11, parent_id: "1489464981459177574" }),
    }));

    registerCodexCommand(harness.api);
    await command?.handler(createDiscordContext());

    expect(harness.resolveAgentRoute).toHaveBeenCalledWith({
      cfg: {},
      channel: "discord",
      accountId: "clide",
      peer: { kind: "channel", id: "1490000000000000000" },
      parentPeer: { kind: "channel", id: "1489464981459177574" },
    });

    expect(harness.finalizeInboundContext).toHaveBeenCalledWith(
      expect.objectContaining({
        MessageThreadId: "1490000000000000000",
        ThreadParentId: "1489464981459177574",
        OriginatingTo: "channel:1490000000000000000",
      }),
    );
  });

  it("returns a clear message outside Discord", async () => {
    let command: OpenClawPluginCommandDefinition | undefined;
    const harness = createApi({
      registerCommand: (next) => {
        command = next;
      },
    });

    registerCodexCommand(harness.api);
    const reply = await command?.handler({
      channel: "telegram",
      isAuthorizedSender: true,
      commandBody: "/codex",
      config: {},
      requestConversationBinding: async () => ({ status: "error", message: "unsupported" }),
      detachConversationBinding: async () => ({ removed: false }),
      getCurrentConversationBinding: async () => null,
    });

    expect(reply).toEqual({ text: "⚠️ /codex is currently implemented for Discord only." });
    expect(harness.resolveAgentRoute).not.toHaveBeenCalled();
  });
});
