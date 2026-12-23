// Blood Web browser runtime (spike).
//
// Tiny host for the wasm module: maps `env.dom_*` imports to a node table over real DOM nodes,
// calls `web_mount()` once, and forwards DOM events to `web_event(appHandle, handlerId)`.
// Strings cross as UTF-8 (ptr, len); node handles are u32 indexes into `nodes`.

export async function boot({ wasmUrl, wasmBytes, host } = {}) {
  const hostEl = typeof host === 'string'
    ? document.querySelector(host)
    : (host ?? document.querySelector('#app'))
  if (!hostEl) throw new Error('Blood Web: missing mount host (#app)')

  let instance
  const nodes = [null]
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

  const text = (ptr, len) => {
    const bytes = new Uint8Array(instance.exports.memory.buffer, ptr >>> 0, len >>> 0)
    return decoder.decode(bytes)
  }
  const add = (node) => {
    nodes.push(node)
    return nodes.length - 1
  }
  const must = (id) => {
    const node = nodes[id]
    if (!node) throw new Error(`Blood Web: stale node handle ${id}`)
    return node
  }

  const env = {
    dom_create_element(tagPtr, tagLen) {
      return add(document.createElement(text(tagPtr, tagLen)))
    },
    dom_create_text(textPtr, textLen) {
      return add(document.createTextNode(text(textPtr, textLen)))
    },
    dom_append(parent, child) {
      must(parent).appendChild(must(child))
    },
    dom_set_text(node, textPtr, textLen) {
      const n = must(node)
      const value = text(textPtr, textLen)
      if (n.nodeType === 3) n.nodeValue = value
      else n.textContent = value
    },
    dom_set_attr(node, namePtr, nameLen, valuePtr, valueLen) {
      must(node).setAttribute(text(namePtr, nameLen), text(valuePtr, valueLen))
    },
    dom_remove_attr(node, namePtr, nameLen) {
      must(node).removeAttribute(text(namePtr, nameLen))
    },
    dom_toggle_class(node, namePtr, nameLen, on) {
      must(node).classList.toggle(text(namePtr, nameLen), on !== 0)
    },
    dom_on(appHandle, node, eventPtr, eventLen, handler) {
      const target = must(node)
      const eventName = text(eventPtr, eventLen)
      target.addEventListener(eventName, () => {
        try {
          instance.exports.web_event(appHandle, handler)
        } catch (err) {
          console.error(`Blood Web: event handler ${handler} trapped`, err)
        }
      })
    },
    dom_mount(root) {
      hostEl.replaceChildren(must(root))
    },
    dom_clear(node) {
      must(node).replaceChildren()
    },
  }

  const bytes = wasmBytes ?? new Uint8Array(await (await fetch(wasmUrl)).arrayBuffer())
  const { instance: inst } = await WebAssembly.instantiate(bytes, { env })
  instance = inst
  const e = instance.exports
  if (typeof e.__wasm_call_ctors === 'function') e.__wasm_call_ctors()
  if (typeof e.web_mount !== 'function') throw new Error('Blood Web: wasm module has no web_mount export')
  const app = e.web_mount()
  return { instance, app, nodes, host: hostEl }
}
