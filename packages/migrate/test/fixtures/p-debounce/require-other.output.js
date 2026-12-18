// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
const promise = require('p-debounce').promise
// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
const { ...all } = require('p-debounce')
// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
const [first] = require('p-debounce')
// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
const { [Symbol.iterator]: iterator } = require('p-debounce')
// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
const { default: { promise: nested } } = require('p-debounce')
// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
const viaDefault = require('p-debounce').default.promise
let later
// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
later = require('p-debounce')
// TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
use(require('p-debounce'))

function inside() {
  // TODO(promisepilot-migrate): this require() is not converted: use a top-level `const x = require(…)` or destructure it
  const pDebounce = require('p-debounce')
  return pDebounce(async () => 1, 300)
}

module.exports = { promise, all, first, iterator, nested, viaDefault, later, inside }
