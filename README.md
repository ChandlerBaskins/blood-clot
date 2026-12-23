# Blood Web — client-side wasm component spike

A working proof of an Angular-shaped component model written in **Blood**: components are a
Blood struct with **signals**, plus hand-written **HTML** and **CSS**. A small template compiler
turns the HTML into type-checked Blood bindings, which run as a `wasm32-unknown-unknown` module
behind a tiny JS DOM bridge.

The demo is a counter with increment / decrement / reset, a boolean `disabled` binding, a
toggled `bump` class, and an `@if/@else` block.

```
blood-web/
  counter/
    counter.html        template (user-authored)
    counter.css         styles (user-authored, scope-rewritten)
    counter.blood       Counter struct + Signal + methods
  web/
    signal.blood        Signal<T>: owned value, subscriptions, pending queue
    dom.blood           extern service Js (env.dom_*) + readable Dom wrappers
    signal_tests.blood  native Blood unit test for the signal
  gen/
    counter.gen.blood   generated, type-checked Blood (bindings, handlers, App, exports)
  tools/
    package.blood       nested Blood package manifest (blood_webc)
    webc.blood          template compiler + CSS scoper, written in Blood
    wasm-ld.sh          wasm-ld wrapper: --allow-undefined for host imports
  js/
    runtime.js          DOM bridge: node table, string ABI, events, mount
  tests/
    smoke.mjs           Node fake-DOM smoke test
    browser_smoke.html  real-Chromium interaction smoke test
  dist/
    app.wasm            built module (~37 KB)
    counter.css         scoped component CSS
  index.html            demo page
  build.sh              webc + blood build
```

## Run it

```sh
cd ~/working/blood-web
export PATH="$HOME/.blood/bin:$PATH"
./build.sh
python3 -m http.server 8765
# open http://127.0.0.1:8765/
```

Rebuild after editing `counter.html`, `counter.css`, or `counter.blood` with `./build.sh`.

## Test it

```sh
node tests/smoke.mjs                          # wasm + runtime against a fake DOM
blood test                                    # native signal unit test
blood lint

# real Chromium click test (server must be running)
chromium --headless=new --no-sandbox --disable-gpu \
  --virtual-time-budget=5000 \
  --dump-dom http://127.0.0.1:8765/tests/browser_smoke.html | grep result
```

## How the spike works

### User code

`counter/counter.blood` is ordinary Blood — no decorators or macros:

```blood
pub struct Counter {
    pub count: web.Signal<u64>,
}

pub fn Counter.increment(mut c: Counter) {
    let n: u64 = c.count.get()
    c.count.set(n + 1)
}
```

`counter/counter.html` uses Angular-style template syntax:

```html
<p class="value" [class.bump]="count.get() > 0">Count: {{ count.get() }}</p>
<button (click)="increment()">Increment</button>
<button (click)="decrement()" [disabled]="count.get() == 0">Decrement</button>
@if (count.get() > 0) {
  <p class="hint">Nice — it moves!</p>
} @else {
  <p class="hint">Press Increment to start.</p>
}
```

### Template compiler (`tools/webc.blood`)

`webc` parses the HTML, resolves bare component members (`count`, `increment`, …) to
`a.counter.<member>`, and emits `gen/counter.gen.blood`. The generated code is plain Blood, so
`blood check` type-checks template expressions too. The generated `App` is:

```blood
struct App {
    counter: counter.Counter,
    ui: Ui,              // DOM node handles for every dynamic slot
    dirty: Vec<u32>,
}
```

Every dynamic template slot has a static binding id and a generated top-level function:

```blood
priv fn run_bind_1(a: App) needs { web.Js } {
    web.Dom.set_text(a.ui.text_1, "Count: ${a.counter.count.get()}")
}
```

### Signals without stored closures

Blood closures are second-class and cannot live in structs, so no `effect(() => …)` closures are
stored. Instead:

- `Signal<T>` owns its value and keeps `subs: Vec<u32>` (binding ids) and `pending: Vec<u32>`.
- `mount` subscribes each binding to the signal fields its expression reads, e.g.
  `a.counter.count.subscribe(1u32)`.
- `Signal.set` ignores equal values; on a change it queues subscribed binding ids.
- An event (`web_event(handle, handler)`) runs the generated handler, then `flush` drains each
  signal's pending ids and calls only the generated binding functions that depend on it.
- Bindings write straight to the DOM. There is no virtual DOM; only affected slots update.

Example: clicking **Increment** calls `Counter.increment()`, which writes `count`. Bindings 0–3
(`class`, text, `disabled`, `@if`) rerun; nothing else does.

### DOM bridge and wasm ABI

- `web.Js` is an `extern service` mapping to JS `env.dom_*` imports. Strings cross as UTF-8
  `(ptr, len)` slices via temporary `Vec<u8>` copies (fine for a spike; a scratch buffer is the
  obvious next optimization).
- JS keeps a `nodes` array; DOM nodes cross as `u32` handles.
- The root `App` lives in `std.hot.box_new`; `web_mount() -> u64` returns its handle and
  `web_event(handle: u64, handler: u32)` borrows it with `std.hot.with_box_mut`.
- `@export("web_mount")` / `@export("web_event")` are the only exports needed by the host.
- Host imports need `--allow-undefined`; the manifest stays native-linkable by using
  `BLOOD_WASM_LD=tools/wasm-ld.sh` in `build.sh` instead of putting wasm-only `ld_flags` in
  `Ffi.common` (which would break `blood test`).

### CSS scoping

`webc` uses Angular's "emulated" strategy:

- every generated element gets `data-c="c0"`; the root also gets `data-host="c0"`;
- selectors are rewritten: `button:hover:not(:disabled)` → `button[data-c="c0"]:hover:not(:disabled)`,
  `.value.bump` → `.value.bump[data-c="c0"]`, `:host` → `[data-host="c0"]`;
- `@media` / `@supports` / `@layer` / `@container` blocks are rewritten recursively.

Output goes to `dist/counter.css` and is linked by `index.html`.

## Spike simplifications / not yet done

- One root component per template; no child components, inputs/outputs, or component-local state
  trees yet.
- No `@for` / keyed lists; `@if` currently builds both branches at mount and toggles a wrapper's
  `hidden` attribute instead of inserting/removing DOM nodes. (Nested `@if` works the same way.)
- `[attr]` bindings are boolean-presence only; `[class.name]` and `(click)` are supported. No
  `[(model)]`, no `$event`, no dynamic attribute strings.
- `webc` is a standalone Blood program (`tools/webc.blood`, nested package `blood_webc`); run
  it with `blood run tools/webc.blood -- <component> --scope c0 --gen-dir gen --css-out dist`
  (what `build.sh` does). Wiring a `webc dev` watch loop is the next toolchain step.
- Static text/CSS strings avoid `$`; Blood interpolation escaping (`$$`) is handled in generated
  code.
- CSP note: no inline handlers are generated; events attach with `addEventListener`.
