import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	type AgentState,
	APP_REQUIRED,
	type Ask,
	type ClientMessage,
	type ConnectorDraft,
	type ConnectorInfo,
	type Features,
	isAppCommand,
	isPinCommand,
	isThinkingLevel,
	type MessageQueue,
	type ModelGroup,
	type ModelRef,
	PIN_REQUIRED,
	parseClientMessage,
	parseQueue,
	type RoleRoute,
	type ServerPayload,
	type VoiceCapability,
} from "@nexo-dot/protocol";
import { APPROVAL_WAIT_MS, type AppApproval, type AppLink } from "./app-channel.ts";
import { SUBSCRIPTION_PROVIDERS } from "./apps-service.ts";
import type { AuthManager } from "./auth.ts";
import type { ConnectorManager, ConnectorRefusal } from "./connectors.ts";
import {
	archiveConversation,
	CONTINUE_PROMPT,
	conversationIdOf,
	discardedEntryIds,
	HistoryOmissions,
	type HistoryPage,
	listConversations,
	pageHistory,
	resolveConversation,
} from "./conversations.ts";
import { directAccess, type EngineAccess } from "./engine-access.ts";
import { DRAFT_STATUS_KEY } from "./extensions/approval-guard.ts";
import { caraDeEstado, type MascotaSink } from "./mascota.ts";
import { isAccountFailure, ModelHealth } from "./model-health.ts";
// NEXO: mostrar en el chat las órdenes hechas sin IA — ver docs/cambios-sobre-gentle-dot.md
import { mensajesDeOrden } from "./orden-en-chat.ts";
// NEXO: fin
import { describeTool, textOf } from "./presentation.ts";
import {
	LiveModelSwitch,
	ProfileError,
	type ProfileStore,
	type SwitchOutcome,
	splitModel,
	toModelChoices,
	toModelOptions,
} from "./profiles.ts";
import { DEFAULT_ROTATION, type RotationLimits, SessionRotator } from "./rotation.ts";
import type { AgentRecord, AgentSupervisor, RpcResponse, SupervisorEvent } from "./supervisor.ts";
import { ToolModels, withTools } from "./tool-models.ts";
import { composePrompt, type StoredFile, splitAttachments, type UploadStore } from "./uploads.ts";
import type { VoiceService } from "./voice.ts";
import type { PinGate } from "./web-pin.ts";
import { isBlockedInput, presentText, shouldShowToast } from "./white-label.ts";

export interface BridgeClient {
	send(payload: ServerPayload): void;
}

export interface BridgeOptions {
	dataDir: string;
	/** The Mascota (S6): gets Dot's notices and face changes. Without it nothing is sent. */
	mascota?: MascotaSink;
	log?: (line: string) => void;
	auth?: AuthManager;
	profiles?: ProfileStore;
	connectors?: ConnectorManager;
	/** The tools of a connector's server with their own `readOnlyHint`, for the app's read-tools picker. */
	inspectTools?: (id: string, signal: AbortSignal) => Promise<{ name: string; readOnlyHint: boolean }[]>;
	/** Speech to text and text to speech with an OpenAI API key (S30.2). */
	voice?: VoiceService;
	/** Files the user uploaded for their messages (S31). */
	uploads?: UploadStore;
	/**
	 * The desktop app that launched the daemon, over its private channel (S25.1): the only source of
	 * connector changes and the only place approvals are answered. Without it they fail closed.
	 */
	app?: AppLink;
	/**
	 * A server without the desktop app (S25.8): the web page makes connector changes and allows
	 * sending actions with this PIN instead. Never set together with `app`.
	 */
	pin?: PinGate;
	/** How long a PIN approval waits for an answer. Default 130 s, like the app's. */
	approvalWaitMs?: number;
	/**
	 * How the engine's session and upload files are read and written; in server mode as the engine's
	 * user (S25.8, B1), since the engine can plant links there. Default: as the daemon is.
	 */
	engineAccess?: EngineAccess;
	/** How long switching conversations waits for a running answer to stop. Default 10 s. */
	stopTimeoutMs?: number;
	/** Optional parts of the app; by default one continuous chat. */
	features?: Features;
	/** When the open session is replaced by a fresh one (docs/design.md §7). */
	rotation?: RotationLimits;
	/** How many messages `history` and each `get_earlier` page carry. Default 100. */
	historyPage?: number;
}

type ProfileCommand = Extract<
	ClientMessage,
	{
		type:
			| "profile_save"
			| "profile_rename"
			| "profile_duplicate"
			| "profile_delete"
			| "profile_apply"
			| "profile_import"
			| "profile_save_current";
	}
>;

const DIALOG_METHODS = new Set(["select", "confirm", "input", "editor"]);
const WAITING_IN_APP = "Waiting for your answer in the Nexo Dot app.";
const DECLINED = { code: "declined", message: "Nothing was changed." } as const;

/**
 * An open dialog; `options` keeps the agent's original option strings for the answer. An `app` ask
 * only shows that the desktop app is asking; windows cannot answer it.
 */
type PendingAsk = {
	ask: Ask;
	options?: string[];
	timer?: NodeJS.Timeout;
};
type ConversationChange = {
	result: Promise<boolean>;
	pending: boolean;
	waitingSends?: Promise<unknown>;
};

type PromptAttempt = {
	accepted: Promise<RpcResponse>;
	awaitingAcceptance: boolean;
	controller: AbortController;
	retry: boolean;
	history?: { file: string; offset: number };
	discarded: string[];
	turn: "opening" | "answering" | "queued";
	cancellation?: Promise<boolean>;
};
const REMEMBERED_REQUEST_IDS = 500;
const ANSWER_FAILED = "Something went wrong while answering. Please try again.";
const MASCOTA_ANSWER_MS = 1100;
const HISTORY_PAGE = 100;

/**
 * Translates between protocol v1 clients and the supervised agent: it keeps
 * the derived agent state, the pending asks, and the streaming message ids,
 * and broadcasts every agent event to all connected clients.
 */
/** What the engine says when its session transport helper fails to start (gentle-pi). */
const ENGINE_TRANSPORT_NOTICE = "Session transport startup failed";

/** Whether an engine notice is that transport diagnostic (kept in the log, never shown). */
export function isEngineTransportNotice(message: string): boolean {
	return message.startsWith(ENGINE_TRANSPORT_NOTICE);
}

export class DotBridge {
	private readonly clients = new Set<BridgeClient>();
	/** Each window's id, for the app's commands on its behalf. */
	private readonly clientIds = new Map<string, BridgeClient>();
	private readonly asks = new Map<string, PendingAsk>();
	/** The answer each open PIN approval waits for, by request id (S25.8). */
	private readonly pinWaiters = new Map<string, (allowed: boolean) => void>();
	/** Connector changes a window confirmed with the PIN: their own confirmation is not asked again. */
	private readonly pinConfirmed = new WeakSet<ClientMessage>();
	/** Told to every window that connects during this run (a connectors file set aside at start). */
	private readonly notices: ServerPayload[] = [];
	private readonly runningTools = new Set<string>();
	private readonly seenRequestIds: string[] = [];
	private readonly sessionDir: string;
	private readonly supervisor: AgentSupervisor;
	private readonly options: BridgeOptions;
	private state: AgentState = "starting";
	private mascotaResultado: "habla" | "cancelado" | undefined;
	private mascotaReposo: ReturnType<typeof setTimeout> | undefined;
	private interrupted = false;
	private nextMessage = 0;
	private assistantId: string | undefined;
	private restartPending = false;
	private restarting = false;
	private restartAgain = false;
	/** The running answer is being stopped on purpose, so its end is not an error. */
	private stopRequested = false;
	/** The last message sent while idle, kept to ask it again of another model if this one fails. */
	private lastPrompt: Record<string, unknown> | undefined;
	/** Models that failed the current message ("provider/id"). */
	private readonly failedModels = new Set<string>();
	/** Free OpenRouter models that use tools: the only OpenRouter ones the chat falls back to (L24). */
	readonly toolModels: ToolModels;
	/** The answer that failed and has not been replaced yet; its partial text stays on screen. */
	private failedAnswer: { messageId: string; text: string; reason?: string } | undefined;
	/** The next text replaces the partial one instead of adding to it. */
	private replacePartial = false;
	private ranTools = false;
	private readonly modelHealth: ModelHealth;
	/** An idle prompt sent to the engine, which may not have acknowledged it yet. */
	private startingPrompt: PromptAttempt | undefined;
	/** The opening turn of the run created by an idle prompt, kept through settlement for history. */
	private promptRun: PromptAttempt | undefined;
	/** A stop requested before acceptance also covers a reply that finishes before abort arrives. */
	private cancelledPrompt: PromptAttempt | undefined;
	/** Keep the last result so a send preparing its prompt can detect a change that already finished. */
	private conversationChange: ConversationChange | undefined;
	private readonly historyOmissions: HistoryOmissions;
	/** Messages waiting for the agent, as shown to the user. */
	private queue: MessageQueue = { steering: [], followUp: [] };
	/** Messages on their way to the agent; the session is never rotated under them. */
	private sending = 0;
	/** A run settled while a message was still on its way; check for rotation once it arrived. */
	private rotationDeferred = false;
	private readonly features: Features;
	private readonly rotator: SessionRotator;
	private readonly liveSwitch: LiveModelSwitch;

	constructor(supervisor: AgentSupervisor, options: BridgeOptions) {
		this.supervisor = supervisor;
		this.options = options;
		this.liveSwitch = new LiveModelSwitch(supervisor, (line) => this.log(line));
		this.sessionDir = join(options.dataDir, "sessions");
		this.historyOmissions = new HistoryOmissions(join(options.dataDir, "history-omissions.json"), (line) =>
			this.log(line),
		);
		this.modelHealth = new ModelHealth(join(options.dataDir, "model-health.json"));
		this.toolModels = new ToolModels(options.dataDir);
		this.features = options.features ?? { conversations: false };
		this.rotator = new SessionRotator(supervisor, {
			limits: options.rotation ?? DEFAULT_ROTATION,
			canRotate: () =>
				supervisor.state === "ready" && !supervisor.busy && this.asks.size === 0 && this.sending === 0,
			...(options.engineAccess ? { access: options.engineAccess } : {}),
			log: (line) => this.log(line),
		});
		supervisor.onEvent((event) => this.onAgentEvent(event));
		if (options.auth) options.auth.onCredentialsChanged = () => this.afterCredentialsChange();
		if (options.connectors) {
			options.connectors.onChanged = (restart) => this.afterConnectorsChange(restart);
			options.connectors.onBlocked = () => this.connectorChangeBlocked();
			options.connectors.onSetAside = (notice) => this.connectorsSetAside(notice);
			options.connectors.imagesSupported = () => supervisor.modelImages;
		}
		this.state = this.deriveState();
	}

	get agentState(): AgentState {
		return this.state;
	}

	/**
	 * Asks the user in the desktop app's native dialog (S25.3); windows only see that it waits there.
	 * Resolves true only when the user allows it; declining, no answer, `signal`, or the app quitting
	 * resolve false. Rejects when there is no app to ask (fail closed).
	 */
	askInApp(request: AppApproval, signal?: AbortSignal): Promise<boolean> {
		const app = this.options.app;
		if (!app?.connected && this.options.pin) return this.askWithPin(request, signal);
		if (!app?.connected) return Promise.reject(new Error(APP_REQUIRED));
		const requestId = `app-${randomUUID()}`;
		const ask: Ask = {
			requestId,
			method: "app",
			title: presentText(request.title ?? `Allow ${request.connector} to ${request.action}?`),
			message: WAITING_IN_APP,
		};
		this.asks.set(requestId, { ask });
		this.broadcast({ type: "ask", ask });
		this.refreshState();
		return app.approve(request, signal).finally(() => this.resolveAsk(requestId));
	}

	/**
	 * On a server (S25.8): every window shows the approval with its full preview, and it is allowed
	 * only with the PIN (`pin_approve`). Declining, no answer in time, `signal`, or the run ending
	 * resolve false.
	 */
	private askWithPin(request: AppApproval, signal?: AbortSignal): Promise<boolean> {
		if (signal?.aborted) return Promise.resolve(false);
		const requestId = `pin-${randomUUID()}`;
		const preview = request.preview.map(
			({ name, value }) => `${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
		);
		const ask: Ask = {
			requestId,
			method: "pin",
			title: presentText(request.title ?? `Allow ${request.connector} to ${request.action}?`),
			message: presentText(
				[
					request.summary ?? `The assistant wants to ${request.action} in ${request.connector}.`,
					...preview,
				].join("\n\n"),
			),
		};
		return new Promise<boolean>((resolve) => {
			const timer = setTimeout(
				() => this.resolveAsk(requestId),
				this.options.approvalWaitMs ?? APPROVAL_WAIT_MS,
			);
			this.pinWaiters.set(requestId, resolve);
			signal?.addEventListener("abort", () => this.resolveAsk(requestId), { once: true });
			this.asks.set(requestId, { ask, timer });
			this.broadcast({ type: "ask", ask });
			this.refreshState();
		});
	}

	/** A window's PIN message on a server (S25.8); without server mode they open nothing. */
	private async pinMessage(
		client: BridgeClient,
		message: Extract<ClientMessage, { type: "pin_set" | "pin_command" | "pin_approve" }>,
	): Promise<void> {
		const pin = this.options.pin;
		if (!pin || this.options.app?.connected) {
			this.deliver(client, { type: "error", code: "app_required", message: APP_REQUIRED });
			return;
		}
		if (message.type === "pin_set") {
			const outcome = await pin.set(message.pin);
			if (outcome.ok) this.broadcast({ type: "pin_status", pin: pin.status() });
			else this.deliver(client, { type: "error", code: outcome.code, message: outcome.message });
			return;
		}
		if (message.type === "pin_approve" && this.asks.get(message.requestId)?.ask.method !== "pin") {
			this.deliver(client, {
				type: "error",
				code: "ask_not_found",
				message: "That question is no longer open.",
			});
			return;
		}
		const outcome = await pin.verify(message.pin);
		if (!outcome.ok) {
			this.deliver(client, { type: "error", code: outcome.code, message: outcome.message });
			if (outcome.code === "pin_locked") this.broadcast({ type: "pin_status", pin: pin.status() });
			return;
		}
		if (message.type === "pin_approve") {
			const waiter = this.pinWaiters.get(message.requestId);
			this.pinWaiters.delete(message.requestId);
			waiter?.(true);
			this.resolveAsk(message.requestId);
			return;
		}
		if (!isPinCommand(message.command)) return;
		this.pinConfirmed.add(message.command);
		await this.run(client, message.command);
	}

	attach(client: BridgeClient): () => void {
		this.clients.add(client);
		const clientId = randomBytes(18).toString("base64url");
		this.clientIds.set(clientId, client);
		this.deliver(client, {
			type: "ready",
			agentState: this.state,
			clientId,
			...this.conversationRef(),
			...(this.supervisor.model ? { model: this.supervisor.model } : {}),
			features: this.features,
			...(this.options.voice ? { voice: this.options.voice.capability() } : {}),
			...(this.options.pin && !this.options.app?.connected ? { pin: this.options.pin.status() } : {}),
		});
		if (this.queued()) this.deliver(client, { type: "queue", ...this.queue });
		for (const { ask } of this.asks.values()) this.deliver(client, { type: "ask", ask });
		for (const draft of this.options.connectors?.drafts() ?? [])
			this.deliver(client, { type: "connector_draft", draft });
		if (this.interrupted) this.deliver(client, { type: "interrupted" });
		for (const notice of this.notices) this.deliver(client, notice);
		return () => {
			this.clients.delete(client);
			this.clientIds.delete(clientId);
			this.options.auth?.cancelOwnedBy(client);
			this.options.connectors?.cancelOwnedBy(client);
		};
	}

	/** A window's message. Connector changes come only from the desktop app (S25.2). */
	async handle(client: BridgeClient, message: ClientMessage): Promise<void> {
		if (message.type === "pin_set" || message.type === "pin_command" || message.type === "pin_approve") {
			await this.pinMessage(client, message);
			return;
		}
		if (isAppCommand(message)) {
			// On a server the PIN stands in for the app (S25.8); the computer helper is the desktop's only.
			if (this.options.pin && !this.options.app?.connected && isPinCommand(message))
				this.deliver(client, { type: "error", code: "pin_required", message: PIN_REQUIRED });
			else this.deliver(client, { type: "error", code: "app_required", message: APP_REQUIRED });
			return;
		}
		await this.run(client, message);
	}

	/**
	 * A connector change from the desktop app's channel, on behalf of the window with `clientId`: its
	 * sign-in steps and refusals go to that window. Throws when there is no such window or it is not
	 * an app command.
	 */
	async handleFromApp(clientId: string, raw: unknown): Promise<void> {
		const client = this.clientIds.get(clientId);
		if (!client) throw new Error("That window is not connected to the assistant any more.");
		const message = parseClientMessage(JSON.stringify(raw ?? null));
		if (!message || !isAppCommand(message)) throw new Error("Only connector changes come from the app.");
		await this.run(client, message);
	}

	private async run(client: BridgeClient, message: ClientMessage): Promise<void> {
		try {
			await this.dispatch(client, message);
		} catch (error) {
			this.log(`command ${message.type} failed: ${(error as Error).message}`);
			if (this.supervisor.state !== "ready") {
				this.deliver(client, {
					type: "error",
					code: "agent_unavailable",
					message: "The assistant is restarting. Try again in a moment.",
				});
			} else if (message.type === "send" && !(await this.hasAccount())) {
				this.deliver(client, {
					type: "error",
					code: "no_account",
					message: "Connect an AI account first: open Accounts or type /login.",
				});
			} else {
				this.deliver(client, {
					type: "error",
					code: "command_failed",
					message: "That did not work. Please try again.",
				});
			}
		}
	}

	/** True when an account is connected, or when that cannot be told. */
	private async hasAccount(): Promise<boolean> {
		if (!this.options.auth) return true;
		return this.options.auth.hasAccount().catch(() => true);
	}

	private async dispatch(client: BridgeClient, message: ClientMessage): Promise<void> {
		switch (message.type) {
			case "hello":
				return;
			case "send":
				await this.sendMessage(client, message);
				return;
			case "steer":
				await this.supervisor.request({ type: "steer", message: message.text });
				return;
			case "abort":
				await this.stopAnswer();
				return;
			case "ui_response": {
				const pending = this.asks.get(message.requestId);
				if (!pending) {
					this.deliver(client, {
						type: "error",
						code: "ask_not_found",
						message: "That question is no longer open.",
					});
					return;
				}
				const { requestId } = message;
				if (pending.ask.method === "app") {
					this.deliver(client, { type: "error", code: "app_required", message: WAITING_IN_APP });
					return;
				}
				// Allowing needs the PIN (`pin_approve`); declining narrows nothing, so any window may.
				if (pending.ask.method === "pin") {
					if (message.confirmed === false || message.cancelled) this.resolveAsk(requestId);
					else this.deliver(client, { type: "error", code: "pin_required", message: PIN_REQUIRED });
					return;
				}
				const answer: Record<string, unknown> = {};
				if (message.cancelled) answer.cancelled = true;
				else if (message.confirmed !== undefined) answer.confirmed = message.confirmed;
				else if (message.value !== undefined) {
					// Options are shown rewritten; answer with the agent's original string.
					const index = pending.ask.options?.indexOf(message.value) ?? -1;
					answer.value = index >= 0 ? (pending.options?.[index] ?? message.value) : message.value;
				}
				this.supervisor.send({ type: "extension_ui_response", id: requestId, ...answer });
				this.resolveAsk(requestId);
				return;
			}
			case "new_conversation":
				if (!this.conversationsOn(client)) return;
				await this.changeConversation(async () => {
					await this.switchAfterStop({ type: "new_session" });
					this.afterConversationChange();
					return true;
				});
				return;
			case "list_conversations":
				this.deliver(client, this.conversationsPayload());
				return;
			case "open_conversation": {
				if (!this.conversationsOn(client)) return;
				await this.changeConversation(async () => {
					const path = this.engine(() => resolveConversation(this.sessionDir, message.conversationId));
					if (!path) {
						this.deliver(client, {
							type: "error",
							code: "conversation_not_found",
							message: "That conversation does not exist.",
						});
						return false;
					}
					await this.switchAfterStop({ type: "switch_session", sessionPath: path });
					const history = await this.currentHistory();
					if (!this.engine(() => resolveConversation(this.sessionDir, message.conversationId))) {
						throw new Error("The requested conversation disappeared during the switch");
					}
					this.afterConversationChange(history);
					return true;
				});
				return;
			}
			case "delete_conversation": {
				if (!this.conversationsOn(client)) return;
				const path = this.engine(() => resolveConversation(this.sessionDir, message.conversationId));
				if (!path) {
					this.deliver(client, {
						type: "error",
						code: "conversation_not_found",
						message: "That conversation does not exist.",
					});
					return;
				}
				// The open conversation is left first, so the engine never writes to a moved file.
				if (this.supervisor.sessionFile && resolve(this.supervisor.sessionFile) === resolve(path)) {
					await this.changeConversation(async () => {
						await this.switchAfterStop({ type: "new_session" });
						this.afterConversationChange();
						return true;
					});
				}
				this.engine(() => archiveConversation(this.sessionDir, path));
				this.broadcast(this.conversationsPayload());
				return;
			}
			case "auth_list":
				await this.sendProviders(client);
				return;
			case "auth_login": {
				const refused = this.requireAuth().start(client, message.providerId, message.method, (payload) =>
					this.deliver(client, payload),
				);
				if (refused) this.deliver(client, { type: "error", ...refused });
				return;
			}
			case "auth_reply":
				if (
					this.options.connectors?.owns(message.flowId)
						? !this.options.connectors.reply(client, message.flowId, message)
						: !this.requireAuth().reply(client, message.flowId, message)
				) {
					this.deliver(client, {
						type: "error",
						code: "auth_flow_not_found",
						message: "That sign-in is no longer active.",
					});
				}
				return;
			case "voice_transcribe":
			case "voice_speak": {
				const { requestId } = message;
				const voice = this.options.voice;
				if (!voice) {
					this.deliver(client, {
						type: "voice_unavailable",
						requestId,
						reason: "Voice is not available here.",
					});
					return;
				}
				if (message.type === "voice_transcribe") {
					const result = await voice.transcribe(message.mime, message.data);
					this.deliver(
						client,
						result.ok
							? { type: "voice_transcript", requestId, text: result.text }
							: { type: "voice_unavailable", requestId, reason: result.reason },
					);
					return;
				}
				const result = await voice.speak(message.text);
				this.deliver(
					client,
					result.ok
						? { type: "voice_speech", requestId, mime: result.mime, data: result.data }
						: { type: "voice_unavailable", requestId, reason: result.reason },
				);
				return;
			}
			case "auth_logout": {
				const refused = await this.requireAuth().logout(message.providerId);
				if (refused) this.deliver(client, { type: "error", ...refused });
				return;
			}
			case "profiles_list":
				await this.sendProfiles(client);
				return;
			case "models_list":
				this.deliver(client, await this.modelsPayload());
				this.renewFreeList();
				return;
			case "model_set":
				await this.setModel(client, message);
				return;
			case "connectors_list":
				this.deliver(client, { type: "connectors", connectors: this.requireConnectors().list() });
				return;
			case "apps_list":
				this.deliver(client, { type: "apps", apps: this.apps?.list() ?? [] });
				return;
			case "app_revoke":
				this.apps?.revoke(message.app);
				this.broadcast({ type: "apps", apps: this.apps?.list() ?? [] });
				return;
			case "connector_connect":
			case "connector_signin":
			case "connector_setup":
			case "connector_disconnect":
			case "connector_mode":
			case "connector_read_tools":
			case "connector_remove":
				await this.connectorCommand(client, message);
				return;
			case "connector_tools_inspect": {
				const { connectorId } = message;
				const inspect = this.options.inspectTools;
				const result = inspect
					? await inspect(connectorId, AbortSignal.timeout(30_000)).then(
							(tools) => ({ tools }),
							(error: Error) => ({ tools: [], error: error.message }),
						)
					: { tools: [], error: "Tools cannot be listed right now." };
				// Names and hints only; the app channel and the window are different clients.
				this.broadcast({ type: "connector_tools", connectorId, ...result });
				return;
			}
			case "connector_draft_reply": {
				const emit = (payload: ServerPayload) => this.deliver(client, payload);
				const { draftId, approve } = message;
				const draft = this.options.connectors?.drafts().find((d) => d.draftId === draftId);
				if (approve && draft && !(await this.confirmChange(client, draftApproval(draft), message))) return;
				const refused = this.requireConnectors().decideDraft(client, draftId, approve, emit);
				if (refused) this.deliver(client, { type: "error", ...refused });
				else this.broadcast({ type: "connector_draft_resolved", draftId, approved: approve });
				return;
			}
			case "connectors_scan":
				this.deliver(client, { type: "connector_imports", found: this.requireConnectors().scan() });
				return;
			case "computer_register":
				this.requireConnectors().registerComputer(client, { url: message.url, token: message.token });
				return;
			case "computer_unregister":
				this.requireConnectors().unregisterComputer(client);
				return;
			case "connector_import": {
				const connectors = this.requireConnectors();
				// The confirmed plan is what gets imported, whatever a later scan finds.
				const plan = connectors.importPlan(message.ids);
				if (
					plan.choices.length > 0 &&
					!(await this.confirmChange(client, importApproval(plan.choices), message))
				)
					return;
				this.deliver(client, {
					type: "connector_imported",
					names: await connectors.importServers(message.ids, plan.servers),
				});
				return;
			}
			case "profile_save":
			case "profile_rename":
			case "profile_duplicate":
			case "profile_delete":
			case "profile_apply":
			case "profile_import":
			case "profile_save_current":
				await this.profileCommand(client, message);
				return;
			case "get_history":
				// Windows ask for history as soon as they connect, often while the agent starts, and the
				// panel asks again when the `ready` event arrives (`packages/ui/src/client.ts`). Waiting
				// for readiness here turned a cold start — minutes of provisioning companion packages —
				// into "the agent did not start in time" (W33), so an agent that is not ready answers
				// from the conversation on disk and the refetch corrects it.
				this.deliver(client, {
					type: "history",
					...this.conversationRef(),
					...(this.supervisor.state === "ready" ? await this.currentHistory() : this.historyPage()),
				});
				return;
			case "get_earlier":
				this.deliver(client, {
					type: "earlier",
					before: message.before,
					...this.historyPage(message.before),
				});
				return;
		}
	}

	private async sendMessage(
		client: BridgeClient,
		message: Extract<ClientMessage, { type: "send" }>,
	): Promise<void> {
		if (isBlockedInput(message.text)) {
			this.deliver(client, { type: "error", code: "unsupported", message: "I can't run that command here." });
			return;
		}
		if (message.requestId && this.alreadySeen(message.requestId)) return;
		const files = message.attachments ? this.attachedFiles(client, message.attachments) : [];
		if (!files) return;

		let releaseSend!: () => void;
		const submitted = new Promise<void>((resolve) => {
			releaseSend = resolve;
		});
		const reserveSend = (change: ConversationChange) => {
			change.waitingSends = Promise.all([change.waitingSends, submitted]);
			return change;
		};
		const originalChange = this.conversationChange;
		let destination = originalChange?.pending ? reserveSend(originalChange) : undefined;
		try {
			// Slash commands are typed alone; a message with files always goes to the assistant.
			if (files.length === 0 && (await this.openScreen(client, message.text))) return;
			let preparedModel = false;
			let confirmed = false;
			let target: string | undefined;
			for (;;) {
				const change = this.conversationChange;
				if (!destination && change && change !== originalChange) destination = reserveSend(change);
				if (destination && !confirmed) {
					if (!(await destination.result)) {
						this.reportUnsentMessage(client);
						return;
					}
					confirmed = true;
					target = this.supervisor.sessionFile;
				}
				if (!preparedModel) {
					preparedModel = true;
					if (!this.supervisor.busy && !this.startingPrompt) {
						this.dropRetry();
						await this.leaveSetAsideModel();
						continue;
					}
				}
				const starting = this.startingPrompt;
				if (!starting || (this.supervisor.busy && !starting.cancellation)) break;
				if (starting.retry || starting.cancellation) {
					if (!(await this.cancelStartingPrompt(starting)))
						throw new Error("The previous answer is still stopping");
				} else {
					await starting.accepted.catch(() => {});
				}
			}
			if (destination && target !== this.supervisor.sessionFile) {
				this.reportUnsentMessage(client);
				return;
			}
			if (this.cancelledPrompt) throw new Error("The previous answer is still stopping");
			if (!this.supervisor.busy) this.dropRetry();
			this.interrupted = false;
			const busy = this.supervisor.busy;
			const prompt =
				files.length > 0
					? composePrompt(message.text, files, {
							images: this.supervisor.modelImages,
							// The stored file may have been swapped for a link since: read it as the engine.
							read: (path) => this.engine(() => readFileSync(path)),
						})
					: { message: message.text };
			if (!busy) {
				this.lastPrompt = prompt;
				this.failedModels.clear();
				this.ranTools = false;
			}
			this.sending += 1;
			try {
				const accepted = busy
					? this.supervisor.request({ type: "prompt", ...prompt, streamingBehavior: "steer" })
					: this.startPrompt({ type: "prompt", ...prompt });
				// A later switch can stop this answer as usual once the prompt is on its way.
				releaseSend();
				await accepted;
				if (message.attachments) this.options.uploads?.consume(message.attachments);
			} finally {
				this.sending -= 1;
				// The run may have settled before the answer to this prompt was handled.
				if (this.sending === 0 && this.rotationDeferred) {
					this.rotationDeferred = false;
					if (!this.supervisor.busy) this.rotateWhenIdle();
				}
			}
		} finally {
			releaseSend();
		}
	}

	private reportUnsentMessage(client: BridgeClient): void {
		this.deliver(client, {
			type: "error",
			code: "command_failed",
			message: "The conversation change failed. Your message was not sent.",
		});
	}

	/** `/login`, `/profiles`, and `/connectors` open their screen instead of reaching the assistant. */
	private async openScreen(client: BridgeClient, text: string): Promise<boolean> {
		if (/^\s*\/login\s*$/i.test(text)) {
			await this.sendProviders(client, true);
			return true;
		}
		if (/^\s*\/profiles\s*$/i.test(text)) {
			await this.sendProfiles(client, true);
			return true;
		}
		if (/^\s*\/connectors\s*$/i.test(text)) {
			this.deliver(client, { type: "connectors", connectors: this.requireConnectors().list(), open: true });
			return true;
		}
		return false;
	}

	/** The uploaded files a message sends; undefined (and an error for the window) when one is not available. */
	private attachedFiles(
		client: BridgeClient,
		refs: NonNullable<Extract<ClientMessage, { type: "send" }>["attachments"]>,
	): StoredFile[] | undefined {
		const found = this.options.uploads?.resolve(refs) ?? {
			ok: false as const,
			code: "attachment_not_found",
			message: "Files cannot be sent here.",
		};
		if (found.ok) return found.files;
		this.deliver(client, { type: "error", code: found.code, message: found.message });
		return undefined;
	}

	/** With the conversations list off there is one chat; starting or opening another is refused. */
	private conversationsOn(client: BridgeClient): boolean {
		if (this.features.conversations) return true;
		this.deliver(client, {
			type: "error",
			code: "conversations_off",
			message: "This assistant keeps one continuous chat.",
		});
		return false;
	}

	/** Changes run in order; a waiting send needs the result of the change as well as its completion. */
	private changeConversation(change: () => Promise<boolean>): Promise<boolean> {
		const previous = this.conversationChange;
		const run = Promise.resolve(previous?.result)
			.then(() => previous?.waitingSends)
			.then(change);
		const attempt: ConversationChange = {
			pending: true,
			result: run
				.catch(() => false)
				.finally(() => {
					attempt.pending = false;
				}),
		};
		this.conversationChange = attempt;
		return run;
	}

	/**
	 * The engine aborts a running answer when it switches sessions, and its end
	 * would land in the new conversation. Stop it first and wait (bounded) for
	 * the run to settle, then switch; that stop is intentional, not an error.
	 */
	private async switchAfterStop(
		command: { type: "new_session" } | { type: "switch_session"; sessionPath: string },
	): Promise<void> {
		const switchTo = async () => {
			const previous = this.supervisor.sessionFile;
			await this.supervisor.request(command);
			const current = this.supervisor.sessionFile;
			if (
				!current ||
				(command.type === "switch_session"
					? resolve(current) !== resolve(command.sessionPath)
					: current === previous)
			) {
				throw new Error("The agent did not open the requested conversation");
			}
		};
		const starting = this.startingPrompt;
		if (starting && (!this.supervisor.busy || starting.cancellation)) {
			let timer: NodeJS.Timeout | undefined;
			const deadline = new Promise<false>((resolve) => {
				timer = setTimeout(() => resolve(false), this.options.stopTimeoutMs ?? 10_000);
			});
			const stopped = await Promise.race([this.cancelStartingPrompt(starting), deadline]).finally(() =>
				clearTimeout(timer),
			);
			if (!stopped) {
				this.log("the running answer did not stop in time; switching anyway");
				if (starting.awaitingAcceptance) {
					// An engine still preparing the prompt may also block its own session switch.
					// Retire that process before opening the next conversation.
					starting.controller.abort();
					if (this.startingPrompt === starting) this.startingPrompt = undefined;
					if (this.cancelledPrompt === starting) this.closeCancelledTurn();
					try {
						await this.supervisor.restart();
					} catch (error) {
						if (this.supervisor.state !== "restarting") throw error;
						// No session command has been sent yet. Let the supervisor finish its respawn.
						await this.supervisor.waitForReady();
					}
				}
			}
			await switchTo();
			return;
		}
		this.dropRetry();
		if (!this.supervisor.busy) {
			await switchTo();
			return;
		}
		this.stopRequested = true;
		try {
			if (!(await this.abortAndWait())) this.log("the running answer did not stop in time; switching anyway");
			await switchTo();
		} finally {
			this.stopRequested = false;
		}
	}

	private async stopAnswer(): Promise<void> {
		const starting = this.startingPrompt;
		if (starting && (!this.supervisor.busy || starting.cancellation)) {
			await this.cancelStartingPrompt(starting);
			return;
		}
		if (this.supervisor.busy) this.stopRequested = true;
		else if (this.failedAnswer) this.mascotaResultado = "cancelado";
		this.dropRetry();
		await this.supervisor.request({ type: "abort" });
	}

	private async startPrompt(prompt: AgentRecord, retry = false): Promise<void> {
		const file = this.supervisor.sessionFile;
		const history = file
			? { file, offset: this.engine(() => statSync(file, { throwIfNoEntry: false })?.size ?? 0) }
			: undefined;
		const controller = new AbortController();
		const starting: PromptAttempt = {
			accepted: this.supervisor.request(prompt, controller.signal),
			awaitingAcceptance: true,
			controller,
			retry,
			discarded: [],
			turn: "opening",
			...(history ? { history } : {}),
		};
		this.startingPrompt = starting;
		this.promptRun = starting;
		this.refreshState();
		try {
			const response = await starting.accepted;
			// NEXO: mostrar en el chat las órdenes hechas sin IA — ver docs/cambios-sobre-gentle-dot.md
			if ((response.data as { disposition?: string } | undefined)?.disposition === "handled") {
				const orden = this.engine(() =>
					mensajesDeOrden(this.supervisor.sessionFile, history?.offset ?? 0, () => ++this.nextMessage),
				);
				for (const payload of orden) this.broadcast(payload);
				// The first message names a new conversation.
				if (orden.length > 0) this.broadcast(this.conversationsPayload());
			}
			// NEXO: fin
			if (
				(response.data as { disposition?: string } | undefined)?.disposition === "handled" &&
				this.promptRun === starting
			) {
				this.promptRun = undefined;
			}
		} catch (error) {
			if (this.promptRun === starting) this.promptRun = undefined;
			if (!controller.signal.aborted) throw error;
		} finally {
			starting.awaitingAcceptance = false;
			if (!starting.cancellation && this.startingPrompt === starting) {
				this.startingPrompt = undefined;
				this.refreshState();
			}
		}
	}

	private cancelStartingPrompt(starting: PromptAttempt): Promise<boolean> {
		if (starting.cancellation) return starting.cancellation;
		this.cancelledPrompt = starting;
		this.stopRequested = true;
		this.dropRetry();
		starting.cancellation = starting.accepted
			.then(
				() =>
					!starting.controller.signal.aborted && this.cancelledPrompt === starting && this.supervisor.busy
						? this.abortAndWait()
						: true,
				() => true,
			)
			.finally(() => {
				// A directly handled or rejected prompt has no agent_settled event.
				if (this.cancelledPrompt === starting && !this.supervisor.busy) {
					this.cancelledPrompt = undefined;
					this.stopRequested = false;
					if (this.failedAnswer) this.closeFailedAnswer({ stopped: true });
				}
				if (this.startingPrompt === starting) this.startingPrompt = undefined;
				this.refreshState();
			});
		return starting.cancellation;
	}

	private savePromptOmissions(): void {
		const prompt = this.promptRun;
		if (!prompt?.history || prompt.discarded.length === 0) return;
		const { file, offset } = prompt.history;
		try {
			const ids = this.engine(() => discardedEntryIds(file, offset, prompt.discarded));
			this.historyOmissions.add(file, ids);
		} catch (error) {
			this.log(`could not save stopped history: ${(error as Error).message}`);
		}
	}

	private discardingTurn(): boolean {
		const prompt = this.promptRun;
		return !!prompt && prompt === this.cancelledPrompt && prompt.turn !== "queued";
	}

	private closeCancelledTurn(): void {
		this.stopRequested = false;
		this.assistantId = undefined;
		this.mascotaResultado ??= "cancelado";
		this.closeFailedAnswer({ stopped: true });
	}

	private abortAndWait(): Promise<boolean> {
		const settled = this.nextSettle(this.options.stopTimeoutMs ?? 10_000);
		// Settlement and the timeout are independent of when the command is acknowledged.
		return Promise.race([settled, this.supervisor.request({ type: "abort" }).then(() => settled)]);
	}

	/** Resolves true when the run settles or the agent goes away, false after `timeoutMs`. */
	private nextSettle(timeoutMs: number): Promise<boolean> {
		return new Promise((resolve) => {
			const finish = (settled: boolean) => {
				clearTimeout(timer);
				off();
				resolve(settled);
			};
			const timer = setTimeout(() => finish(false), timeoutMs);
			const off = this.supervisor.onEvent((event) => {
				if (event.type === "agent_settled") finish(true);
				else if (event.type === "supervisor_state" && event.state !== "ready") finish(true);
			});
		});
	}

	private requireAuth(): AuthManager {
		if (!this.options.auth) throw new Error("sign-in is not available");
		return this.options.auth;
	}

	private async sendProviders(client: BridgeClient, open = false): Promise<void> {
		const providers = await this.requireAuth().providers();
		this.deliver(client, {
			type: "auth_providers",
			providers,
			...(open ? { open: true } : {}),
			...(await this.voiceCapability()),
		});
	}

	/** The voice capability, checked now, for the accounts list. */
	private async voiceCapability(): Promise<{ voice?: VoiceCapability }> {
		const voice = this.options.voice;
		return voice ? { voice: await voice.refresh() } : {};
	}

	/** Dot's service for other Nexo apps (desktop only), for listing and revoking them. */
	private apps?: { list(): string[]; revoke(app: string): boolean };
	useApps(apps: { list(): string[]; revoke(app: string): boolean }): void {
		this.apps = apps;
	}

	private requireConnectors(): ConnectorManager {
		if (!this.options.connectors) throw new Error("connectors are not available");
		return this.options.connectors;
	}

	/** Runs one connector change; a sign-in's steps go only to the window that started it. */
	private async connectorCommand(
		client: BridgeClient,
		message: Extract<ClientMessage, { connectorId: string }>,
	): Promise<void> {
		const connectors = this.requireConnectors();
		const emit = (payload: ServerPayload) => this.deliver(client, payload);
		const widening = wideningApproval(connectors.list(), message);
		if (widening && !(await this.confirmChange(client, widening, message))) return;
		let refused: ConnectorRefusal | undefined;
		switch (message.type) {
			case "connector_connect":
				refused = connectors.connect(client, message.connectorId, emit);
				break;
			case "connector_signin":
				refused = connectors.signIn(client, message.connectorId, emit);
				break;
			case "connector_setup":
				refused = connectors.setup(client, message.connectorId, emit);
				break;
			case "connector_disconnect":
				refused = connectors.disconnect(message.connectorId);
				break;
			case "connector_mode":
				refused = connectors.setMode(message.connectorId, message.mode);
				break;
			case "connector_read_tools":
				refused = connectors.setReadOnlyTools(message.connectorId, message.tools);
				break;
			case "connector_remove":
				refused = await connectors.remove(message.connectorId);
				break;
		}
		if (refused) this.deliver(client, { type: "error", ...refused });
	}

	/**
	 * A change that widens what the assistant can reach, confirmed in the app's native dialog even
	 * though the app sent it (S25.3). False, with a note for the window, when it was not allowed.
	 */
	private async confirmChange(
		client: BridgeClient,
		request: AppApproval,
		message: ClientMessage,
	): Promise<boolean> {
		// The PIN the user typed for this very change confirms it (S25.8).
		if (this.pinConfirmed.has(message)) return true;
		const allowed = await this.askInApp(request).catch(() => undefined);
		if (allowed === undefined) {
			this.deliver(client, { type: "error", code: "app_required", message: APP_REQUIRED });
			return false;
		}
		if (!allowed) this.deliver(client, { type: "error", ...DECLINED });
		return allowed;
	}

	/**
	 * A connector the assistant drafted with `propose_connector`. It reaches the daemon on the
	 * engine's own output, and every window shows it as a card; nothing changes until the user answers.
	 */
	private onConnectorDraft(text: unknown): void {
		const draft = typeof text === "string" ? this.options.connectors?.propose(text) : undefined;
		if (!draft) {
			this.log("ignored a malformed connector draft");
			return;
		}
		this.log(`the assistant drafted a connector: ${draft.name}`);
		this.broadcast({ type: "connector_draft", draft });
	}

	/**
	 * A `connectors.json` changed while the daemon was down was set aside (S25.6), usually before any
	 * window is open: every window of this run is told once, when it connects.
	 */
	private connectorsSetAside(message: string): void {
		const notice: ServerPayload = { type: "toast", level: "warning", message };
		this.notices.push(notice);
		this.broadcast(notice);
		this.broadcast({ type: "connectors", connectors: this.requireConnectors().list() });
	}

	/** The connector files were changed outside the Connectors screen and put back. */
	private connectorChangeBlocked(): void {
		this.broadcast({ type: "toast", level: "warning", message: "A change to your connectors was blocked." });
		this.broadcast({ type: "connectors", connectors: this.requireConnectors().list() });
	}

	/** Every window sees the new statuses; a new mcp.json needs an agent restart, once it is idle. */
	private afterConnectorsChange(restart: boolean): void {
		this.broadcast({ type: "connectors", connectors: this.requireConnectors().list() });
		if (!restart) return;
		if (this.supervisor.busy) this.restartPending = true;
		else this.restartAgent();
	}

	private requireProfiles(): ProfileStore {
		if (!this.options.profiles) throw new Error("profiles are not available");
		return this.options.profiles;
	}

	private async sendProfiles(client: BridgeClient, open = false): Promise<void> {
		try {
			this.deliver(client, { ...(await this.profilesPayload()), ...(open ? { open: true } : {}) });
		} catch (error) {
			if (!(error instanceof ProfileError)) throw error;
			this.deliver(client, { type: "error", code: error.code, message: error.message });
		}
	}

	private async profilesPayload(): Promise<Extract<ServerPayload, { type: "profiles" }>> {
		const store = this.requireProfiles();
		const { profiles, active } = store.list();
		const models = await this.supervisor.request({ type: "get_available_models" }).then(
			(response) => {
				const listed = new Set(this.listedModels(response.data).map((m) => `${m.provider}/${m.id}`));
				return toModelOptions(response.data).filter((m) => listed.has(`${m.provider}/${m.id}`));
			},
			() => [],
		);
		return {
			type: "profiles",
			profiles,
			...(active ? { active } : {}),
			roles: store.roles(),
			models,
			importable: store.importable(),
		};
	}

	/** Runs one profile change; every window gets the new list, errors go to the window that asked. */
	private async profileCommand(client: BridgeClient, message: ProfileCommand): Promise<void> {
		const store = this.requireProfiles();
		try {
			switch (message.type) {
				case "profile_save":
					await store.save(message.name, message.roles);
					// Editing the profile in use takes effect right away.
					if (store.list().active === message.name) await this.applyProfile(message.name);
					break;
				case "profile_rename":
					await store.rename(message.from, message.to);
					break;
				case "profile_duplicate":
					await store.duplicate(message.from, message.to);
					break;
				case "profile_delete":
					await store.remove(message.name);
					break;
				case "profile_apply":
					await this.applyProfile(message.name);
					break;
				case "profile_save_current":
					await store.saveCurrent(message.name, await this.runningRoute());
					break;
				case "profile_import": {
					const providers = await (this.options.auth?.providers() ?? Promise.resolve([])).catch(() => []);
					this.deliver(client, { type: "profiles_imported", ...(await store.import(providers)) });
					break;
				}
			}
		} catch (error) {
			if (!(error instanceof ProfileError)) throw error;
			this.deliver(client, { type: "error", code: error.code, message: error.message });
			return;
		}
		this.broadcast(await this.profilesPayload());
	}

	private async applyProfile(name: string): Promise<void> {
		const orchestrator = await this.requireProfiles().apply(name);
		if (orchestrator) this.reportSwitch(await this.liveSwitch.switchTo(orchestrator));
		// The chat's model picker follows the profile.
		this.broadcastModels();
	}

	/**
	 * The model picker's choice (S32): only a model of a connected account, and a thinking level
	 * it supports. It is saved like a profile's model and switched live; during a reply the switch
	 * waits for the next message instead of stopping the reply.
	 */
	private async setModel(client: BridgeClient, message: Extract<ClientMessage, { type: "model_set" }>) {
		const available = await this.supervisor.request({ type: "get_available_models" });
		const model = this.listedModels(available.data).find(
			(m) => m.provider === message.provider && m.id === message.id,
		);
		if (!model) {
			this.deliver(client, {
				type: "error",
				code: "model_unavailable",
				message: "That model is not available. Connect its account in Accounts first.",
			});
			return;
		}
		if (message.thinking && !model.thinkingLevels?.includes(message.thinking)) {
			this.deliver(client, {
				type: "error",
				code: "thinking_unavailable",
				message: "That model does not support that thinking level.",
			});
			return;
		}
		const route: RoleRoute = { model: `${model.provider}/${model.id}` };
		if (message.thinking) route.thinking = message.thinking;
		await this.options.profiles?.setDefaultModel(route);
		// Picked by hand: ask it again even if it failed lately.
		this.modelHealth.forget(`${model.provider}/${model.id}`);
		const outcome = await this.liveSwitch.switchTo(route);
		if (outcome === "failed") {
			this.deliver(client, {
				type: "error",
				code: "model_switch_failed",
				message: "That model could not be selected. Try another one.",
			});
		}
		if (outcome === "switched") this.afterModelSwitch();
		else this.broadcastModels();
	}

	/** The current model, the connected accounts' models by account, and the profiles as quick picks. */
	private async modelsPayload(): Promise<Extract<ServerPayload, { type: "models" }>> {
		const [available, running, accounts] = await Promise.all([
			this.supervisor.request({ type: "get_available_models" }),
			this.runningModel(),
			this.accountNames(),
		]);
		const choices = toModelChoices(available.data);
		const groups: ModelGroup[] = [];
		for (const model of this.listedModels(available.data)) {
			let group = groups.find((g) => g.provider === model.provider);
			if (!group) {
				const name = accounts.get(model.provider) ?? model.provider;
				group = { provider: model.provider, name, models: [] };
				groups.push(group);
			}
			const failedAt = this.modelHealth.failedAt(`${model.provider}/${model.id}`);
			group.models.push(failedAt ? { ...model, failedAt } : model);
		}
		const ref = (provider: string, id: string, thinking?: unknown): ModelRef => {
			const choice = choices.find((m) => m.provider === provider && m.id === id);
			const found: ModelRef = { provider, id, name: choice?.name ?? id };
			if (isThinkingLevel(thinking) && choice?.thinkingLevels) found.thinking = thinking;
			return found;
		};
		const waiting = this.liveSwitch.waiting;
		const target = waiting?.model ? splitModel(waiting.model) : undefined;
		const { profiles, active } = this.savedProfiles();
		return {
			type: "models",
			...(running ? { current: ref(running.provider, running.id, running.thinking) } : {}),
			...(target ? { next: ref(target.provider, target.modelId, waiting?.thinking) } : {}),
			groups,
			profiles: profiles.map(({ name, roles }) => ({ name, ...roles.orchestrator })),
			...(active ? { activeProfile: active } : {}),
		};
	}

	private savedProfiles(): ReturnType<ProfileStore["list"]> {
		try {
			return this.options.profiles?.list() ?? { profiles: [] };
		} catch {
			return { profiles: [] };
		}
	}

	/** Account names by provider id, as the Accounts screen shows them. */
	private async accountNames(): Promise<Map<string, string>> {
		const providers = await (this.options.auth?.providers() ?? Promise.resolve([])).catch(() => []);
		return new Map(providers.map((p) => [p.id, presentText(p.name)]));
	}

	private broadcastModels(): void {
		void this.modelsPayload()
			.then((payload) => this.broadcast(payload))
			.catch((error: Error) => this.log(`could not list models: ${error.message}`));
	}

	/** Each time the list is opened, ask OpenRouter again (not more than once a minute). */
	private renewFreeList(): void {
		// Tests must not reach the network.
		if (process.env.VITEST) return;
		void this.toolModels
			.refresh(60_000)
			.then((changed) => {
				if (changed) this.broadcastModels();
			})
			.catch((error: Error) => this.log(`could not renew the free models: ${error.message}`));
	}

	/** The models the lists offer: of OpenRouter and Hugging Face, only the free ones. */
	private listedModels(data: unknown): ReturnType<typeof toModelChoices> {
		const free = noPayPerUse(data);
		const live = this.toolModels.free();
		const tools = this.toolModels.known();
		return toModelChoices(data).flatMap((m) => {
			const key = `${m.provider}/${m.id}`;
			if (m.provider === "huggingface") return free.has(key) ? [m] : [];
			if (m.provider !== "openrouter") return [m];
			// The engine still lists models that stopped being free: OpenRouter's own list decides.
			if (!free.has(key) || (live && !live.has(key))) return [];
			return [tools ? { ...m, tools: tools.has(key) } : m];
		});
	}

	/** The models Dot may move on to by itself (L18, L24), best first. */
	private async fallbackModels(current?: string): Promise<ReturnType<typeof toModelChoices>> {
		const available = await this.supervisor.request({ type: "get_available_models" });
		const allowed = noPayPerUse(available.data);
		return withTools(
			this.modelHealth.order(toModelChoices(available.data), current),
			this.toolModels.known(),
		).filter((m) => allowed.has(`${m.provider}/${m.id}`));
	}

	/** A new message is not asked first to a model that failed lately (out of quota, down). */
	private async leaveSetAsideModel(): Promise<void> {
		try {
			const running = await this.runningModel();
			const key = running ? `${running.provider}/${running.id}` : undefined;
			if (!key || !(this.modelHealth.failedAt(key) || this.modelHealth.vetoed(key))) return;
			const next = (await this.fallbackModels(key)).find(
				(m) => !this.modelHealth.failedAt(`${m.provider}/${m.id}`),
			);
			if (!next) return;
			const outcome = await this.liveSwitch.switchTo({ model: `${next.provider}/${next.id}` });
			if (outcome !== "switched") return;
			this.broadcast({
				type: "toast",
				level: "info",
				message: `${running?.id} did not answer earlier; using ${next.name}.`,
			});
			this.afterModelSwitch();
		} catch (error) {
			this.log(`could not leave a set-aside model: ${(error as Error).message}`);
		}
	}

	/**
	 * The message is no longer asked of another model (Stop, a new message, another chat). While no
	 * run is on, nothing else will end the held answer, so it ends here.
	 */
	private dropRetry(): void {
		this.lastPrompt = undefined;
		if (!this.supervisor.busy && !this.cancelledPrompt && this.failedAnswer) {
			this.closeFailedAnswer({ stopped: true });
		}
	}

	/** Ends the failed answer: what it wrote stays, with the error or as stopped. */
	private closeFailedAnswer(end: { error: string } | { stopped: true }): void {
		const failed = this.failedAnswer;
		this.failedAnswer = undefined;
		this.replacePartial = false;
		this.broadcast({
			type: "message_done",
			messageId: failed?.messageId ?? `m${++this.nextMessage}`,
			text: failed?.text ?? "",
			...end,
		});
		this.refreshState();
	}

	/**
	 * The running model failed, before or during its answer: switch to the next model of a connected
	 * account that has not failed this message, and ask it again. Its answer replaces the partial one.
	 * Once every model has failed, the chat shows the error.
	 */
	private async retryWithNextModel(): Promise<void> {
		const prompt = this.lastPrompt;
		const failAll = () => {
			this.lastPrompt = undefined;
			this.closeFailedAnswer({ error: ANSWER_FAILED });
			this.refreshState();
		};
		try {
			const running = await this.runningModel();
			if (this.lastPrompt !== prompt) return;
			const runningKey = running ? `${running.provider}/${running.id}` : undefined;
			if (runningKey) {
				this.failedModels.add(runningKey);
				this.modelHealth.failed(runningKey);
				if (isAccountFailure(runningKey, this.failedAnswer?.reason ?? ""))
					this.modelHealth.accountFailed(runningKey);
			}
			const ordered = await this.fallbackModels(runningKey);
			if (this.lastPrompt !== prompt) return;
			const next = ordered.find((m) => {
				const key = `${m.provider}/${m.id}`;
				return !this.failedModels.has(key) && !this.modelHealth.accountAside(key);
			});
			if (!prompt || !next) return failAll();
			this.broadcast({
				type: "toast",
				level: "info",
				message: `${running ? running.id : "The model"} ${this.failedAnswer?.text ? "did not finish" : "did not answer"}; trying ${next.name}.`,
			});
			const outcome = await this.liveSwitch.switchTo({ model: `${next.provider}/${next.id}` });
			if (outcome === "failed") {
				if (this.lastPrompt !== prompt) return;
				this.failedModels.add(`${next.provider}/${next.id}`);
				return this.retryWithNextModel();
			}
			this.afterModelSwitch();
			if (this.lastPrompt !== prompt) return;
			await this.startPrompt(
				{
					type: "prompt",
					...(this.ranTools ? { message: CONTINUE_PROMPT } : prompt),
				},
				true,
			);
		} catch (error) {
			this.log(`could not retry with another model: ${(error as Error).message}`);
			if (this.lastPrompt === prompt) failAll();
		}
	}

	/** A new running model: the picker, and the connectors' image note (S24.5), follow it. */
	private afterModelSwitch(): void {
		this.broadcastModels();
		const connectors = this.options.connectors;
		if (connectors) this.broadcast({ type: "connectors", connectors: connectors.list() });
	}

	private reportSwitch(outcome: SwitchOutcome): void {
		if (outcome !== "failed") return;
		this.broadcast({
			type: "toast",
			level: "warning",
			message:
				"Profile applied. The main assistant keeps its current model until that model's account is connected.",
		});
	}

	/** The main assistant's model and thinking level in the running conversation. */
	private async runningRoute(): Promise<RoleRoute | undefined> {
		const running = await this.runningModel();
		if (!running) return undefined;
		const route: RoleRoute = { model: `${running.provider}/${running.id}` };
		if (isThinkingLevel(running.thinking)) route.thinking = running.thinking;
		return route;
	}

	/** The provider of the chat's current model (L26: private app readings need a subscription). */
	async currentProvider(): Promise<string | undefined> {
		return (await this.runningModel())?.provider;
	}

	private async runningModel(): Promise<{ provider: string; id: string; thinking?: unknown } | undefined> {
		const response = await this.supervisor.request({ type: "get_state" });
		const state = response.data as { model?: { provider?: unknown; id?: unknown }; thinkingLevel?: unknown };
		if (typeof state?.model?.provider !== "string" || typeof state.model.id !== "string") return undefined;
		return { provider: state.model.provider, id: state.model.id, thinking: state.thinkingLevel };
	}

	/** New credentials: refresh every window, and restart the agent once it is idle so it sees new models. */
	private afterCredentialsChange(): void {
		void this.requireAuth()
			.providers()
			.then(async (providers) =>
				this.broadcast({ type: "auth_providers", providers, ...(await this.voiceCapability()) }),
			)
			.catch((error: Error) => this.log(`could not list providers: ${error.message}`));
		if (this.supervisor.busy) {
			this.restartPending = true;
			return;
		}
		this.restartAgent();
	}

	/** Restarts the engine; changes that arrive during a restart get one more, so the last one is read. */
	private restartAgent(): void {
		this.restartPending = false;
		if (this.restarting) {
			this.restartAgain = true;
			return;
		}
		this.restarting = true;
		this.supervisor
			.restart()
			.catch((error: Error) => this.log(`agent restart failed: ${error.message}`))
			.finally(() => {
				this.restarting = false;
				if (!this.restartAgain) return;
				this.restartAgain = false;
				this.restartAgent();
			});
	}

	/** A profile applied while the assistant was busy switches the model now. */
	private settleModelSwitch(): void {
		void this.liveSwitch.settle().then((outcome) => {
			this.reportSwitch(outcome);
			if (outcome === "switched") this.afterModelSwitch();
		});
	}

	private afterConversationChange(page: HistoryPage = { messages: [], hasEarlier: false }): void {
		this.interrupted = false;
		this.assistantId = undefined;
		this.broadcast({ type: "history", ...this.conversationRef(), ...page });
		this.broadcast(this.conversationsPayload());
	}

	/** After a run settles, replace an oversized session; every window gets the same chat, now marked earlier. */
	private rotateWhenIdle(): void {
		if (this.conversationChange?.pending) return;
		void this.changeConversation(async () => {
			if (await this.rotator.maybeRotate()) {
				this.broadcast({ type: "history", ...this.conversationRef(), ...(await this.currentHistory()) });
			}
			return true;
		}).catch((error: Error) => this.log(`could not refresh the rotated conversation: ${error.message}`));
	}

	/**
	 * History replaces what a window shows, so it must not be older than the
	 * messages already sent: read it again when one arrived while loading.
	 */
	private async currentHistory(): Promise<HistoryPage> {
		for (let attempt = 0; ; attempt++) {
			const seen = this.nextMessage;
			// The engine writes a message to its session file right after announcing it;
			// one round trip makes sure everything announced so far is on disk.
			await this.supervisor.request({ type: "get_state" });
			const page = this.historyPage();
			if (this.nextMessage === seen || attempt >= 2) return page;
		}
	}

	private historyPage(before?: string): HistoryPage {
		// Reconnecting windows can read messages already on disk before agent_settled arrives.
		this.savePromptOmissions();
		return this.engine(() =>
			pageHistory(this.chain(), this.pageSize(), before, this.historyOmissions.entries),
		);
	}

	/** The open chat's session files, oldest first. */
	private chain(): string[] {
		const file = this.supervisor.sessionFile;
		return file ? [...this.supervisor.previousSessions, file] : [];
	}

	private pageSize(): number {
		return this.options.historyPage ?? HISTORY_PAGE;
	}

	private conversationsPayload(): ServerPayload {
		return {
			type: "conversations",
			conversations: this.engine(() => listConversations(this.sessionDir)),
			...this.activeRef(),
		};
	}

	private conversationRef(): { conversationId?: string } {
		const file = this.supervisor.sessionFile;
		return file ? { conversationId: conversationIdOf(this.sessionDir, file) } : {};
	}

	private activeRef(): { activeId?: string } {
		const ref = this.conversationRef();
		return ref.conversationId ? { activeId: ref.conversationId } : {};
	}

	private onAgentEvent(event: SupervisorEvent): void {
		switch (event.type) {
			case "supervisor_state":
				if (event.state !== "ready") {
					this.mascotaResultado = undefined;
					this.stopRequested = false;
					this.savePromptOmissions();
					this.promptRun = undefined;
					this.cancelledPrompt = undefined;
					this.clearRun();
					this.clearQueue();
				} else {
					this.settleModelSwitch();
					// The engine knows its model only once it is ready; windows that connected
					// earlier (for example while it restarted) would show none until they asked.
					this.broadcastModels();
				}
				break;
			case "interrupted":
				this.interrupted = true;
				this.broadcast({ type: "interrupted" });
				break;
			case "message_start":
				this.onMessageStart(event);
				break;
			case "message_update":
				this.onMessageUpdate(event);
				break;
			case "message_end":
				this.onMessageEnd(event);
				break;
			case "tool_execution_start":
			case "tool_execution_end":
				this.onTool(event);
				break;
			case "queue_update":
				this.onQueueUpdate(event);
				break;
			case "agent_settled": {
				// The run may have changed the connector files.
				this.options.connectors?.enforce();
				this.runningTools.clear();
				this.assistantId = undefined;
				this.savePromptOmissions();
				if (this.discardingTurn()) this.closeCancelledTurn();
				this.promptRun = undefined;
				this.cancelledPrompt = undefined;
				// Anything still queued will not be taken by this run.
				const leftQueued = this.queued();
				this.clearQueue();
				// The title of a new conversation comes from its first message.
				this.broadcast(this.conversationsPayload());
				if (this.stopRequested) this.mascotaResultado ??= "cancelado";
				if (this.failedAnswer) {
					if (!this.stopRequested && this.lastPrompt && !leftQueued) {
						this.stopRequested = false;
						void this.retryWithNextModel();
						break;
					}
					this.closeFailedAnswer(this.stopRequested ? { stopped: true } : { error: ANSWER_FAILED });
				}
				this.stopRequested = false;
				if (this.mascotaResultado) this.refreshState();
				this.settleModelSwitch();
				if (this.restartPending) this.restartAgent();
				else if (this.sending > 0) this.rotationDeferred = true;
				else this.rotateWhenIdle();
				break;
			}
			case "extension_ui_request":
				this.onUiRequest(event);
				break;
		}
		this.refreshState();
	}

	/** The engine sends both complete queues on every change. */
	private onQueueUpdate(event: AgentRecord): void {
		const queue = parseQueue(event);
		if (!queue) return;
		const shown = (text: string) => presentText(queuedText(text));
		this.queue = { steering: queue.steering.map(shown), followUp: queue.followUp.map(shown) };
		this.broadcast({ type: "queue", ...this.queue });
	}

	private queued(): boolean {
		return this.queue.steering.length > 0 || this.queue.followUp.length > 0;
	}

	private clearQueue(): void {
		if (!this.queued()) return;
		this.queue = { steering: [], followUp: [] };
		this.broadcast({ type: "queue", ...this.queue });
	}

	private onMessageStart(event: AgentRecord): void {
		const message = event.message as { role?: string } | undefined;
		if (message?.role === "user") {
			const prompt = this.promptRun;
			if (prompt?.turn === "opening") {
				prompt.turn = "answering";
				// Pi may expand a template or transform the text through an input hook.
				if (prompt.retry) return;
			} else if (prompt?.turn === "answering") {
				// The engine is taking a queued message in the same run.
				prompt.turn = "queued";
				if (prompt === this.cancelledPrompt) this.closeCancelledTurn();
			}
			this.mascotaResultado = undefined;
			const rawText = textOf(message);
			// A queued message was taken instead of a retry: the failed answer ends before it.
			if (this.failedAnswer) this.closeFailedAnswer({ error: ANSWER_FAILED });
			const { text, attachments } = splitAttachments(rawText);
			this.broadcast({
				type: "user_message",
				messageId: `u${++this.nextMessage}`,
				text,
				...(attachments.length > 0 ? { attachments } : {}),
			});
		}
		if (message?.role === "assistant" && !this.discardingTurn()) {
			this.mascotaResultado = undefined;
			// An answer asked again takes the place of the failed one.
			this.replacePartial = !!this.failedAnswer?.text;
			this.assistantId = this.failedAnswer?.messageId ?? `m${++this.nextMessage}`;
		}
	}

	private onMessageUpdate(event: AgentRecord): void {
		if (this.discardingTurn()) return;
		const update = event.assistantMessageEvent as { type?: string; delta?: unknown } | undefined;
		if (update?.type !== "text_delta" || typeof update.delta !== "string") return;
		this.assistantId ??= `m${++this.nextMessage}`;
		const restart = this.replacePartial ? { restart: true as const } : {};
		this.replacePartial = false;
		this.broadcast({
			type: "message_delta",
			messageId: this.assistantId,
			delta: update.delta,
			...restart,
		});
	}

	private onMessageEnd(event: AgentRecord): void {
		const message = event.message as
			| { role?: string; stopReason?: string; errorMessage?: string }
			| undefined;
		const prompt = this.promptRun;
		if (message?.role === "user" && prompt?.retry && prompt.turn === "answering") {
			prompt.discarded.push(JSON.stringify(message));
			return;
		}
		if (prompt && message?.role === "assistant" && this.discardingTurn()) {
			prompt.discarded.push(JSON.stringify(message));
			return;
		}
		if (message?.role !== "assistant") return;
		const messageId = this.assistantId ?? `m${++this.nextMessage}`;
		const text = presentText(textOf(message));
		// The engine ends a stopped answer as "aborted", or as an error when a session switch tore it down.
		if (message.stopReason === "aborted" || (message.stopReason === "error" && this.stopRequested)) {
			this.mascotaResultado = "cancelado";
			const partial = text || this.failedAnswer?.text || "";
			this.failedAnswer = undefined;
			this.broadcast({ type: "message_done", messageId, text: partial, stopped: true });
		} else if (message.stopReason === "error") {
			this.mascotaResultado = undefined;
			this.log(`assistant error: ${message.errorMessage ?? "unknown"}`);
			// Hold the error: the engine may retry, or the next model takes over once the run settles.
			if (this.lastPrompt) {
				this.failedAnswer = {
					messageId,
					text: text || this.failedAnswer?.text || "",
					...(message.errorMessage ? { reason: message.errorMessage } : {}),
				};
				return;
			}
			this.failedAnswer = undefined;
			this.broadcast({ type: "message_done", messageId, text, error: ANSWER_FAILED });
		} else {
			if (text.trim() && message.stopReason !== "toolUse") this.mascotaResultado = "habla";
			this.failedAnswer = undefined;
			this.broadcast({ type: "message_done", messageId, text });
			void this.runningModel()
				.then((running) => {
					if (running) this.modelHealth.answered(`${running.provider}/${running.id}`);
				})
				.catch(() => {});
		}
	}

	private onTool(event: AgentRecord): void {
		if (this.discardingTurn()) return;
		const id = String(event.toolCallId ?? "");
		const started = event.type === "tool_execution_start";
		if (started) this.ranTools = true;
		if (started) this.runningTools.add(id);
		else this.runningTools.delete(id);
		const status = started ? "running" : event.isError ? "failed" : "done";
		// Start and end of one tool call must land on the same message.
		this.assistantId ??= `m${++this.nextMessage}`;
		this.broadcast({
			type: "activity",
			messageId: this.assistantId,
			activity: { id, ...describeTool(String(event.toolName ?? ""), event.args, status), status },
		});
	}

	private onUiRequest(event: AgentRecord): void {
		const method = String(event.method ?? "");
		const requestId = String(event.id ?? "");
		if (method === "notify") {
			// The engine's session-presence helper lost a race with its own scratch folder; it retries
			// by itself and the user can do nothing about it, so it goes to the log, not the screen.
			if (isEngineTransportNotice(String(event.message ?? ""))) {
				this.log(`engine notice: ${String(event.message)}`);
				return;
			}
			const level =
				event.notifyType === "error" ? "error" : event.notifyType === "warning" ? "warning" : "info";
			if (shouldShowToast(level))
				this.broadcast({ type: "toast", level, message: presentText(String(event.message ?? "")) });
			return;
		}
		if (method === "setStatus" && event.statusKey === DRAFT_STATUS_KEY) {
			this.onConnectorDraft(event.statusText);
			return;
		}
		if (!DIALOG_METHODS.has(method) || !requestId) return;
		const ask: Ask = {
			requestId,
			method: method as Ask["method"],
			title: presentText(String(event.title ?? "")),
		};
		const entry: PendingAsk = { ask };
		if (typeof event.message === "string") ask.message = presentText(event.message);
		if (Array.isArray(event.options)) {
			entry.options = event.options.map(String);
			ask.options = entry.options.map(presentText);
		}
		if (typeof event.placeholder === "string") ask.placeholder = presentText(event.placeholder);
		if (typeof event.prefill === "string") ask.prefill = event.prefill;
		if (typeof event.timeout === "number" && event.timeout > 0) {
			ask.timeoutMs = event.timeout;
			// Pi resolves the dialog by itself when it times out; drop it here too.
			entry.timer = setTimeout(() => this.resolveAsk(requestId), event.timeout);
		}
		this.asks.set(requestId, entry);
		this.broadcast({ type: "ask", ask });
	}

	private resolveAsk(requestId: string): void {
		const entry = this.asks.get(requestId);
		if (!entry) return;
		clearTimeout(entry.timer);
		this.asks.delete(requestId);
		// A PIN approval still waiting is refused: declined, timed out, or the run ended.
		this.pinWaiters.get(requestId)?.(false);
		this.pinWaiters.delete(requestId);
		this.broadcast({ type: "ask_resolved", requestId });
		this.refreshState();
	}

	private clearRun(): void {
		for (const requestId of [...this.asks.keys()]) this.resolveAsk(requestId);
		this.runningTools.clear();
		if (this.failedAnswer) {
			this.lastPrompt = undefined;
			this.closeFailedAnswer({ error: ANSWER_FAILED });
		}
		this.assistantId = undefined;
	}

	private deriveState(): AgentState {
		switch (this.supervisor.state) {
			case "starting":
				return "starting";
			case "restarting":
				return "restarting";
			case "stopped":
				// Before the engine was asked to start (the daemon waits for the connectors key), it is starting.
				return this.supervisor.launched ? "error" : "starting";
		}
		if (this.asks.size > 0) return "needs_you";
		// Between the failed run and the next model's: still answering, so Stop stays on screen.
		if (!this.supervisor.busy) {
			return this.startingPrompt || (this.failedAnswer && this.lastPrompt) ? "thinking" : "idle";
		}
		return this.runningTools.size > 0 ? "working" : "thinking";
	}

	private refreshState(): void {
		const next = this.deriveState();
		if (next === this.state) return;
		this.state = next;
		this.broadcast({ type: "agent_state", state: next });
		this.refreshMascota(next);
	}

	private refreshMascota(next: AgentState): void {
		clearTimeout(this.mascotaReposo);
		this.mascotaReposo = undefined;
		const cara = caraDeEstado(next);
		if (next === "idle") {
			const resultado = this.mascotaResultado;
			this.mascotaResultado = undefined;
			if (resultado) this.toMascota((m) => m.cara(resultado));
			if (resultado === "habla" && this.options.mascota) {
				this.mascotaReposo = setTimeout(() => {
					this.mascotaReposo = undefined;
					this.toMascota((m) => m.cara("contento"));
				}, MASCOTA_ANSWER_MS).unref();
				return;
			}
		}
		if (cara) this.toMascota((m) => m.cara(cara));
	}

	private alreadySeen(requestId: string): boolean {
		if (this.seenRequestIds.includes(requestId)) return true;
		this.seenRequestIds.push(requestId);
		if (this.seenRequestIds.length > REMEMBERED_REQUEST_IDS) this.seenRequestIds.shift();
		return false;
	}

	private toMascota(send: (m: MascotaSink) => void): void {
		try {
			if (this.options.mascota) send(this.options.mascota);
		} catch {}
	}

	private broadcast(payload: ServerPayload): void {
		if (payload.type === "toast" && payload.level !== "info") {
			const { level, message } = payload;
			this.toMascota((m) => m.aviso(message, level === "error" ? "neutro" : "sorpresa"));
		}
		for (const client of this.clients) this.deliver(client, payload);
	}

	private deliver(client: BridgeClient, payload: ServerPayload): void {
		client.send(payload);
	}

	/** Runs `fn` on the engine's files as the engine's user (server mode). */
	private engine<T>(fn: () => T): T {
		return (this.options.engineAccess ?? directAccess)(fn);
	}

	private log(line: string): void {
		this.options.log?.(line);
	}
}

/** A queued message as the user wrote it; files show by name. */
function queuedText(message: string): string {
	const { text, attachments } = splitAttachments(message);
	if (attachments.length === 0) return text;
	const names = `📎 ${attachments.map((a) => a.name).join(", ")}`;
	return text ? `${text}\n${names}` : names;
}

/**
 * The native confirmation for a connector change that widens access, or undefined when it narrows
 * or keeps it (read only, disconnecting, removing, signing in again) or the connector is unknown.
 */
function wideningApproval(
	list: ConnectorInfo[],
	message: Extract<ClientMessage, { connectorId: string }>,
): AppApproval | undefined {
	const info = list.find((c) => c.id === message.connectorId && !c.builtin);
	if (!info) return undefined;
	const name = info.name;
	if (message.type === "connector_mode") {
		if (message.mode !== "read_write" || info.mode === "read_write") return undefined;
		return {
			connector: name,
			action: "read and send",
			title: `Let ${name} read and send?`,
			summary: `The assistant will be able to send, post, and change things in ${name}. It still asks you before each sending action.`,
			preview: [{ name: "Sends", value: info.sends }],
		};
	}
	if ((message.type === "connector_connect" || message.type === "connector_setup") && !info.enabled) {
		return {
			connector: name,
			action: "connect",
			title: `Connect ${name}?`,
			summary: `The assistant will be able to read ${name}. It starts read only.`,
			preview: [{ name: "Reads", value: info.reads }],
		};
	}
	return undefined;
}

/** Approving a connector the assistant drafted: everything that will run or be reached. */
function draftApproval(draft: ConnectorDraft): AppApproval {
	const preview: AppApproval["preview"] = [
		draft.transport === "http"
			? { name: "Address", value: draft.url ?? "" }
			: { name: "Runs on this computer", value: [draft.command, ...(draft.args ?? [])].join(" ") },
		{ name: "Secrets it needs", value: draft.envNames.length > 0 ? draft.envNames.join(", ") : "None" },
	];
	if (draft.description) preview.unshift({ name: "What it does", value: draft.description });
	return {
		connector: draft.name,
		action: "be added",
		title: `Add ${draft.name}?`,
		summary: "The assistant drafted this connector. It starts read only, with all of its tools hidden.",
		preview,
	};
}

/** Importing servers from the user's other apps: each one by name and what it runs. */
function importApproval(chosen: { name: string; summary?: string }[]): AppApproval {
	const count = chosen.length;
	return {
		connector: count === 1 ? (chosen[0]?.name ?? "1 server") : `${count} servers`,
		action: "be imported",
		title: `Import ${count} server${count === 1 ? "" : "s"}?`,
		summary: "They start read only, with all of their tools hidden.",
		preview: chosen.map((c) => ({ name: c.name, value: c.summary ?? "" })),
	};
}

/**
 * L18: when a model does not answer, Dot only moves on to a free model or to a subscription, never to a
 * pay-per-use API, whose credit it would spend without asking. A model with no known price is not free.
 */
function noPayPerUse(data: unknown): Set<string> {
	const isRecord = (value: unknown): value is Record<string, unknown> =>
		typeof value === "object" && value !== null && !Array.isArray(value);
	const models = isRecord(data) && Array.isArray(data.models) ? data.models : [];
	const allowed = new Set<string>();
	for (const raw of models) {
		if (!isRecord(raw) || typeof raw.provider !== "string" || typeof raw.id !== "string") continue;
		const cost = isRecord(raw.cost) ? raw.cost : undefined;
		const free = cost !== undefined && cost.input === 0 && cost.output === 0;
		if (free || SUBSCRIPTION_PROVIDERS.has(raw.provider)) allowed.add(`${raw.provider}/${raw.id}`);
	}
	return allowed;
}
