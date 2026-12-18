const promise = require('p-debounce').promise
const { ...all } = require('p-debounce')
const [first] = require('p-debounce')
const { [Symbol.iterator]: iterator } = require('p-debounce')
const { default: { promise: nested } } = require('p-debounce')
const viaDefault = require('p-debounce').default.promise
let later
later = require('p-debounce')
use(require('p-debounce'))

function inside() {
  const pDebounce = require('p-debounce')
  return pDebounce(async () => 1, 300)
}

module.exports = { promise, all, first, iterator, nested, viaDefault, later, inside }
