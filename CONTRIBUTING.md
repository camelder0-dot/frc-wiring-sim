# Contributing

Thanks for helping. Corrections to specs are the most useful thing you can send,
so if a part's wire size, breaker, port layout or status light is wrong, please
open an issue or a pull request with a link to the manufacturer's docs.

## Running it

It's plain HTML, CSS and JavaScript with no build step and no dependencies.
Serve the folder with any static web server and open it:

```
python -m http.server 5173
```

Then go to http://localhost:5173. (Opening `index.html` straight from disk won't
work, because browsers block ES modules on `file://`.)

## Running the tests

```
node tests/check.test.mjs
```

This needs Node 18 or newer and nothing else. It checks every part definition,
runs the wiring checker on the example robot and on a few broken ones, and
throws a couple thousand random diagrams at the checker to make sure every
problem it reports has a fix and an explanation. Run it before you open a pull
request.

## How the code is laid out

| File | What it does |
| --- | --- |
| `js/parts.js` | The part catalog. Every part is data: ports, power, CAN, status lights, and an SVG drawing. **Start here to add a part.** |
| `js/checker.js` | The wiring check. Turns a diagram into a list of problems, which parts get power, and what each status light shows. **Start here to add a rule.** |
| `js/state.js` | The diagram in memory (`store.state`), undo/redo, selection, and saving to the browser's localStorage. |
| `js/editor.js` | The canvas: dragging parts, drawing wires, rotate/flip, zoom, PNG export. |
| `js/render.js` | Turns parts, wires and boxes into SVG. Also holds the canvas CSS, which is embedded in exported PNGs. |
| `js/ui.js` | The side panels: parts palette, inspector for the selected part or wire, and the problems list. |
| `js/guide.js` | The built-in wiring guide dialog. |
| `js/main.js` | Wires everything together: top bar buttons, My diagrams menu, share links. |
| `js/example.js` | Builds the example swerve robot. |
| `js/share.js` | Packs a diagram into a share link and back. |
| `js/dom.js` | `h()`, a tiny helper for building HTML elements. |

### How a change flows

All modules share one `store` object from `state.js`. Any change to the diagram
follows the same three steps:

1. `checkpoint()`: save an undo point.
2. Change `store.state` directly (move a part, add a wire, and so on).
3. `changed()`: save to localStorage and tell everyone. `main.js` listens, reruns
   `runCheck`, and redraws the canvas and panels.

The editor doesn't import the UI. Instead `main.js` passes it a `hooks` object
when it calls `initEditor` (`hint`, `toast`, `focusName`, `onZoom`) so the
canvas can show messages without depending on the panels.

## Adding a part

1. Open `js/parts.js`, find a similar part, and copy its `def({...})` block.
2. Give it a new `type`. **Never rename an existing `type` or port `id`.** They're
   saved in everyone's diagrams and share links, and renaming one makes those
   parts or wires disappear from old diagrams (the app warns when that happens).
3. Fill in the fields. Every field is described at the top of `parts.js`. The
   ones that matter most:
   - `ports`: one `P(id, label, kind, x, y, dir, {...})` per terminal or connector.
   - `power`: which ports are + and −, and the device's role.
   - `can`: if it's a CAN device, its two CAN ports and its family.
   - `leds` and `lights(ctx)`: where the status lights are and what they show.
4. Reload the page. If something is wrong, the browser console shows a
   `[parts.js]` error naming the part and field.
5. Run `node tests/check.test.mjs`.

## Adding a wiring rule

1. Find the check function in `js/checker.js` that fits (`checkDevicePower`,
   `checkCan`, `checkNetwork`, and so on), or add a new one and call it from
   `runCheck`.
2. Report the problem with
   `ctx.add('my-rule', 'error' | 'warn' | 'info', message, partIds, wireIds)`.
3. Add `'my-rule'` to `RULES` near the top of the file with a `fix` (what to do),
   a `why` (the reason, in plain words for a new student), and a `guide` section.
4. Run the tests. One of them fails if a rule has no `RULES` entry.

Rules should follow the current FRC game manual. Put the rule number or a link
in your pull request.

## Style

- Plain ES modules, no frameworks, no build step. Keep it that way so anyone can
  open the files and change them.
- Write messages for a student on their first robot: say what's wrong, then
  what to do.
- Comments explain *why*, especially for FRC rules and hardware facts.
