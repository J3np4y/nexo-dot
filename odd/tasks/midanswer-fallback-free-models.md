# Mid-answer fallback and free-only model list
Branch `fix/midanswer-fallback-free-models`. Delivery: ask-on-risk. Tests: `pnpm test` (Vitest).

## Specs
- S1: an answer that fails after some text is asked again of the next model. The partial stays visible until the new model's first text replaces it (live and in history). If no model can take over, the partial stays with the error. If tools already ran, the next model is asked to continue, not to repeat.
- S2: an engine retry of the same model also replaces the partial instead of adding a second bubble or a second fallback.
- S3: a model set aside after failing (6 h, `modelHealth`) is not asked first for a new message. Picking it by hand clears the mark.
- S4: the model lists (chat picker, profiles) show OpenRouter models only when free and, once the list is known, able to use tools. Other providers are unchanged.

## Tasks
- T1 (S1-S3) inline
- T2 (S4) inline

## Log
- L1 (2026-12-13): «habria que controlar el fallo a mitad de respuesta. Aparte que en hay que filtrar y quedarnos con los free, ahora mismo en la lista de Dot salen todos creo»
- L2: T1 and T2 done. RED: 7 new tests failed; GREEN: 37/37 in the touched files, typecheck clean. Full suite: 25 failures, none new against main (26 there). Risk: item 4 (retry/stop async ordering). Decisions: partial replaced by the new answer (two appended answers would read duplicated); 6 h set-aside already existed, now also applied before a new message.
- L3: independent verifier (S1 FAIL): a new message or another chat while switching models re-sent the old prompt or left the partial streaming. Fixed by dropping the retry (`dropRetry`); tests added. Left: no Stop button during the switch; a queued message with an engine retry gets a second bubble. UI panel tests fail only under full-suite load (296/296 alone).
- L4 (2026-12-13): «Si filtralos, pero quiero que salgan los gratis, de openrouter tambien, no solo los que tienen herramientas. Se puede configurar para que actualize la lista cada vez que se abre? Por otro lado se puede clasificar de alguna forma el tipo de modelo que es cada uno, si tiene herramientas o no?» Changes S4: OpenRouter and Hugging Face show only free models, with or without tools, labelled "Tools"/"No tools"; fallback still needs tools. The free list is asked again at every start and when the picker opens; free chat models the engine lacks are registered in `agent/models.json` (never over a user's file).
- L5 (2026-12-17): the two leftovers of L3 are done: Stop stays on screen while the next model is being picked, and a queued message no longer splits an engine retry into a second bubble. Also: a Hugging Face 402 (account without credit) sets aside every Hugging Face model for 6 h, not one model per try; an OpenRouter 402 does not, since its free models still answer.
