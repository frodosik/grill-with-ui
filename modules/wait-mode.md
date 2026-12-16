# Wait mode (no persistent Monitor)

Read at Start step 4 when your harness has no persistent Monitor, and follow it for every wait.
A running server or background shell does **not** wake a finished turn: keep this turn active
and come back to the loop after opening the page, after every send, and after every draw
completion or failure. A ready round or a ready visual is no reason to send a final response;
a timeout means wait again.

## Start the server

`node $SKILL/server.mjs serve --session <session> --detach --open` (macOS, Linux, Windows);
`--open` only on Start, never on Resume or with `--lan`. It backgrounds the server with output
in `<session>/serve.log`, prints the ready line with the URL once listening, and exits; if a
server for the session already runs it says `"already": true` instead of starting another.
Start `serve` only this way: a harness background task or a shell `&` can hold your turn so
`wait` never runs. Verify with `url` as in Start. If the harness kills detached children, keep
`serve` in a harness-managed running shell session that lets you keep calling tools, and verify
`url` again. A live page proves the server runs, **not** that you listen (the page's listener
warning: [README: Use](../README.md#use); heartbeat grace: `listenerOf` in `server.mjs`).

## The loop

1. On entry and on resume, run `node $SKILL/server.mjs pending --session <session>` and drain
   it as `resume.md` step 3 says: all printed sends in one turn, in order, one patch whose
   `agent.handled` is the last seq (never a patch and a round per queued send).
2. Run `node $SKILL/server.mjs wait --session <session> --after <agent.handled>`, using the last
   `handled` you acknowledged, not the last seq merely seen. It exits the moment a send lands
   (printing it); `--timeout` (default 480 s) only bounds idling before exit 3. A tool that
   returns a process or session ID is not an event subscription: keep that single wait alive
   and poll it with the harness's polling tool in steps of ≤ 60 s, so sends and draw
   completions are handled promptly. Run one waiter per session. Pass a short `--timeout` only
   when the harness cannot keep a yielded process between calls.
3. Exit 0 → handle the send, acknowledge it atomically, loop with the new `handled`. Exit 3 →
   wait again. Other failures → inspect and recover; if you cannot, report the inactive
   listener instead of exiting silently.
4. A draw completion → publish its version (`visualize.md`), then resume the active wait or
   start the next. Publishing a finished prototype is not finishing the grill.

The user never needs to type "continue" to deliver a browser Send. Leave the loop only under
SKILL.md's stop conditions. On Finish, once the doc and any final visual are saved, stop the
server by the verified `pid` in `<session>/server.json`.
