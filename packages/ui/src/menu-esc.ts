// Esc closes only what was opened last (U-D6): with the «More» menu open, the app's own handler
// would hide the whole panel. This runs first and closes just the menu. Kept in a file of its own so
// the original app's files stay as they are.
document.addEventListener(
	"keydown",
	(event) => {
		if (event.key !== "Escape") return;
		const button = document.querySelector<HTMLButtonElement>(".header-menu-open > button");
		if (!button) return;
		event.preventDefault();
		button.click();
		button.focus();
	},
	true,
);
