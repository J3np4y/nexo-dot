import "../menu-esc.ts";
import "../panel-ia/montar.tsx";
import type { ClientMessage } from "@nexo-dot/protocol";
import { useEffect, useState } from "react";
import type { DotState } from "../store.ts";
import type { PanelWindowControls } from "../usePanelWindow.ts";
import { PlusIcon, TrashIcon } from "./icons.tsx";
import type { Send } from "./types.ts";

const FOLDED_KEY = "nexo-dot.sidebar-folded";

interface ConversationSidebarProps {
	state: DotState;
	send: Send;
	ready: boolean;
	/** The chat's own switch: it asks before stopping a running answer. */
	switchTo: (message: Extract<ClientMessage, { type: "new_conversation" | "open_conversation" }>) => void;
	panelWindow?: PanelWindowControls;
}

/** The left column of the maximized window; the small panel keeps its drop-down list. */
export function ConversationSidebar({ panelWindow, ...props }: ConversationSidebarProps) {
	if (!panelWindow?.fullscreen || !props.state.features.conversations) return null;
	return <Sidebar {...props} />;
}

function Sidebar({ state, send, ready, switchTo }: Omit<ConversationSidebarProps, "panelWindow">) {
	const [folded, setFolded] = useState(() => localStorage.getItem(FOLDED_KEY) === "1");
	const { conversationId, agentState } = state;
	const connected = state.connection === "open";

	// A new chat gets its title and date once it is answered, so the list is asked for again then.
	// biome-ignore lint/correctness/useExhaustiveDependencies: refetch when the open chat or its turn changes
	useEffect(() => {
		if (connected) send({ type: "list_conversations" });
	}, [connected, conversationId, agentState === "idle", send]);

	const fold = () => {
		localStorage.setItem(FOLDED_KEY, folded ? "0" : "1");
		setFolded(!folded);
	};
	const foldLabel = folded ? "Mostrar la lista" : "Ocultar la lista";

	return (
		<aside className={`sidebar${folded ? " sidebar-folded" : ""}`} aria-label="Barra de conversaciones">
			<button
				type="button"
				className="sidebar-fold"
				aria-label={foldLabel}
				title={foldLabel}
				aria-expanded={!folded}
				onClick={fold}
			>
				{folded ? "»" : "«"}
			</button>
			<button
				type="button"
				className="sidebar-new"
				aria-label="Nueva conversación"
				title="Nueva conversación"
				disabled={!ready}
				onClick={() => switchTo({ type: "new_conversation" })}
			>
				<PlusIcon />
				{folded ? null : <span>Nueva conversación</span>}
			</button>
			{folded ? null : (
				<ul className="sidebar-list">
					{state.conversations.map(({ id, title, updatedAt }) => (
						<li key={id}>
							<button
								type="button"
								className="sidebar-entry"
								aria-current={id === conversationId ? "true" : undefined}
								onClick={() => {
									if (id !== conversationId) switchTo({ type: "open_conversation", conversationId: id });
								}}
							>
								<span>{title}</span>
								<time dateTime={updatedAt}>{new Date(updatedAt).toLocaleDateString()}</time>
							</button>
							<button
								type="button"
								className="sidebar-delete"
								aria-label={`Eliminar «${title}»`}
								title="Eliminar conversación"
								disabled={!ready}
								onClick={async () => {
									// The desktop app answers later: only an explicit yes deletes.
									const yes = await Promise.resolve(window.confirm(`¿Eliminar «${title}»?`)).catch(
										() => false,
									);
									if (yes === true) {
										send({ type: "delete_conversation", conversationId: id });
									}
								}}
							>
								<TrashIcon />
							</button>
						</li>
					))}
				</ul>
			)}
		</aside>
	);
}
