import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { DevJournal } from "../src/components/DevJournal.tsx";

it("abre solo la entrada elegida mediante el lector local y muestra el Markdown como texto", async () => {
	const user = userEvent.setup();
	const local = {
		listar: vi.fn().mockResolvedValue([
			{ proyecto: "alfa", fecha: "2026-12-16" },
			{ proyecto: "beta", fecha: "2026-12-17" },
		]),
		abrir: vi.fn().mockResolvedValue('# beta · 2026-12-17\n<img src="https://example.invalid">'),
	};
	const { container } = render(<DevJournal local={local} />);
	const dialog = container.querySelector("dialog");
	if (!dialog) throw new Error("Falta el diálogo del diario");
	Object.defineProperty(dialog, "showModal", { value: () => dialog.setAttribute("open", "") });
	await user.click(screen.getByRole("button", { name: "Abrir diario" }));
	const diario = screen.getByRole("dialog");
	const proyecto = within(diario).getByLabelText("Proyecto");
	await screen.findByRole("option", { name: "beta" });
	await user.selectOptions(proyecto, "beta");
	await user.click(within(diario).getByRole("button", { name: "Abrir Markdown local" }));
	const markdown = await screen.findByLabelText("Entrada Markdown local");
	expect(local.abrir).toHaveBeenCalledExactlyOnceWith("beta", "2026-12-17");
	expect(markdown.textContent).toContain("<img");
	expect(markdown.querySelector("img")).toBeNull();
});
