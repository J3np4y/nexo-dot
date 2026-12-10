import { invoke, isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

/** Fills the display's work area with the panel, or restores it (S26.2); resolves with the result. */
function setPanelFullscreen(on: boolean): Promise<boolean> {
	if (!isTauri()) return Promise.resolve(false);
	return invoke<boolean>("set_panel_fullscreen", { on });
}

/** What the panel header offers about its own window (S26), in the desktop panel only. */
export interface PanelWindowControls {
	fullscreen: boolean;
	setFullscreen: (on: boolean) => void;
}

/**
 * The panel's full-screen state. The app does the window work; this follows the state each command returns. `fullscreenNow` is read by key handlers.
 */
export function usePanelWindow(enabled: boolean) {
	const [fullscreen, setFull] = useState(false);
	const fullscreenNow = useRef(false);

	const setFullscreen = useCallback((on: boolean) => {
		setPanelFullscreen(on).then(
			(result) => {
				fullscreenNow.current = result;
				setFull(result);
			},
			() => {},
		);
	}, []);

	const controls: PanelWindowControls = { fullscreen, setFullscreen };
	return { controls, fullscreenNow };
}
