const pThrottle = require('p-throttle')

const throttle = pThrottle({
  limit: 2,
  interval: 1000,
})

const getUser = throttle(async (id) => fetch(`/users/${id}`))
const getTeam = throttle(async (id) => fetch(`/teams/${id}`))

module.exports = { getUser, getTeam }
