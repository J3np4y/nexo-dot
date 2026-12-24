// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import "../src/menu-esc.ts";

const press = () => {
	const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
	document.body.dispatchEvent(event);
	return event;
};

describe("Esc with the «More» menu", () => {
	it("closes only the menu", () => {
		document.body.innerHTML = '<div class="header-menu header-menu-open"><button></button></div>';
		const click = vi.fn();
		document.querySelector("button")?.addEventListener("click", click);
		expect(press().defaultPrevented).toBe(true);
		expect(click).toHaveBeenCalledOnce();
	});

	it("is left to the app when the menu is closed", () => {
		document.body.innerHTML = '<div class="header-menu"><button></button></div>';
		expect(press().defaultPrevented).toBe(false);
	});
});
