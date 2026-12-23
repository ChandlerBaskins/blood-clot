// Headless Node smoke test for the Blood Web counter wasm + JS runtime, with a tiny fake DOM.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { boot } from '../js/runtime.js'

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..')

class ClassList {
  constructor(node) { this.node = node; this.set = new Set() }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : !!force
    if (on) this.set.add(name); else this.set.delete(name)
    return on
  }
  contains(name) { return this.set.has(name) }
}

class FakeNode {
  constructor(tag, text = null) {
    if (text !== null) {
      this.nodeType = 3
      this.nodeValue = text
      this.tagName = '#text'
      return
    }
    this.nodeType = 1
    this.tagName = tag.toUpperCase()
    this.children = []
    this.attrs = new Map()
    this.listeners = new Map()
    this.classList = new ClassList(this)
  }
  setAttribute(name, value) {
    this.attrs.set(name, String(value))
    if (name === 'class') this.classList.set = new Set(String(value).split(/\s+/).filter(Boolean))
  }
  removeAttribute(name) {
    this.attrs.delete(name)
    if (name === 'class') this.classList.set = new Set()
  }
  hasAttribute(name) { return this.attrs.has(name) }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null }
  appendChild(child) {
    if (child.parent) {
      const idx = child.parent.children.indexOf(child)
      if (idx >= 0) child.parent.children.splice(idx, 1)
    }
    child.parent = this
    this.children.push(child)
    return child
  }
  replaceChildren(...nodes) {
    this.children = []
    for (const n of nodes) this.appendChild(n)
  }
  addEventListener(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, [])
    this.listeners.get(name).push(fn)
  }
  dispatch(name) {
    for (const fn of this.listeners.get(name) ?? []) fn({ type: name })
  }
  get textContent() {
    if (this.nodeType === 3) return this.nodeValue
    return this.children.map((c) => c.textContent).join('')
  }
  set textContent(value) {
    if (this.nodeType === 3) { this.nodeValue = String(value); return }
    const t = new FakeNode('#text', String(value))
    this.replaceChildren(t)
  }
}

const body = new FakeNode('body')
const host = new FakeNode('div')
host.setAttribute('id', 'app')
body.appendChild(host)

globalThis.document = {
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => new FakeNode('#text', text),
  querySelector: (sel) => (sel === '#app' ? host : null),
}

function walk(node, out = []) {
  out.push(node)
  for (const c of node.children ?? []) walk(c, out)
  return out
}
function find(pred) {
  const found = walk(host).find(pred)
  assert.ok(found, 'node not found')
  return found
}
const cls = (name) => (n) => n.nodeType === 1 && n.classList.contains(name)
const byClass = (name) => find(cls(name))
const button = (label) => find((n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === label)
const branch = (which) => find((n) => n.nodeType === 1 && n.getAttribute('data-wb-branch') === which)
const hint = () => {
  const visible = branch('then').hasAttribute('hidden') ? branch('else') : branch('then')
  return walk(visible).find((n) => n.nodeType === 1 && n.classList.contains('hint'))
}

const wasmBytes = fs.readFileSync(join(rootDir, 'dist/app.wasm'))
await boot({ wasmBytes, host })

// initial state: count 0, decrement disabled, no bump class, else branch visible
assert.equal(byClass('value').textContent, 'Count: 0')
assert.equal(byClass('value').classList.contains('bump'), false)
assert.equal(button('Decrement').hasAttribute('disabled'), true)
assert.equal(button('Decrement').getAttribute('disabled'), '')
assert.equal(branch('then').hasAttribute('hidden'), true)
assert.equal(branch('else').hasAttribute('hidden'), false)
assert.equal(hint().textContent, 'Press Increment to start.')
assert.equal(find((n) => n.getAttribute('data-host') === 'c0').tagName, 'SECTION')

// increment -> signal write -> only subscribed bindings rerun
button('Increment').dispatch('click')
assert.equal(byClass('value').textContent, 'Count: 1')
assert.equal(byClass('value').classList.contains('bump'), true)
assert.equal(button('Decrement').hasAttribute('disabled'), false)
assert.equal(branch('then').hasAttribute('hidden'), false)
assert.equal(branch('else').hasAttribute('hidden'), true)
assert.equal(hint().textContent, 'Nice — it moves!')

// decrement at the floor is clamped by the component, and disabled in the DOM
button('Decrement').dispatch('click')
assert.equal(byClass('value').textContent, 'Count: 0')
button('Decrement').dispatch('click')
assert.equal(byClass('value').textContent, 'Count: 0')

// multiple increments, then reset
button('Increment').dispatch('click')
button('Increment').dispatch('click')
button('Increment').dispatch('click')
assert.equal(byClass('value').textContent, 'Count: 3')
button('Reset').dispatch('click')
assert.equal(byClass('value').textContent, 'Count: 0')
assert.equal(byClass('value').classList.contains('bump'), false)
assert.equal(branch('then').hasAttribute('hidden'), true)
assert.equal(hint().textContent, 'Press Increment to start.')

console.log('smoke: ok (mount, signals, class/attr bindings, @if branches, events)')
