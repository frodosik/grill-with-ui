# Resume (`/grill-with-ui resume`)

1. From the project root run `node $SKILL/server.mjs sessions` (one JSON line per unfinished
   session, newest first; `--all` adds finished ones).
2. One line → take it. Several → list them in the terminal (topic, intent, created,
   open/answered counts) and ask which. None → say so and stop.
3. Run `node $SKILL/server.mjs summary --session <session>` to load the grill instead of
   reading `state.json` (read a question's full entry only when an action needs a field the
   summary lacks). Run `node $SKILL/server.mjs pending --session <session>`: every printed line
   is a Send made while no agent listened. Apply them all in one turn, in order, per SKILL.md
   Handling a send, with ONE patch at the end whose `agent.handled` is the last seq.
4. Continue with Start steps 4–6, starting `serve` **without** `--open`: it retries its last
   port, so an open tab simply resumes; a closed one comes back via the printed URL. When
   `pack` is set, reread that pack before the next round.
