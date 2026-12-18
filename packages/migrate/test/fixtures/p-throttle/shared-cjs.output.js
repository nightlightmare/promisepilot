const { createLimiter } = require('promisepilot')

const throttle = createLimiter({ rate: { limit: 2, interval: 1000 } })

const getUser = throttle.wrap(async (id) => fetch(`/users/${id}`))
const getTeam = throttle.wrap(async (id) => fetch(`/teams/${id}`))

module.exports = { getUser, getTeam }
