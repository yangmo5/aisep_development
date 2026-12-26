const net = require('node:net')
const { appendFileSync } = require('node:fs')
const testPorts = new Set()

function endpoint(args) {
  const [first, host] = Array.isArray(args[0]) ? args[0] : args
  if (first && typeof first === 'object') return first
  return { port: first, host }
}

function deny(kind) {
  appendFileSync(process.env.AISEP_RECHECK_NETWORK_LOG, 'blocked ' + kind + '\n')
  throw new Error('Offline test guard blocked ' + kind)
}

const listen = net.Server.prototype.listen
net.Server.prototype.listen = function (...args) {
  const { host, port } = endpoint(args)
  if (host !== '127.0.0.1' || port !== 0) return deny('listener')
  this.prependOnceListener('listening', () => {
    const actual = this.address().port
    testPorts.add(actual)
    // Retain ports for in-flight keep-alive connection retries after server close.
  })
  return listen.apply(this, args)
}

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const { host, port, path } = endpoint(args)
  if (path || host !== '127.0.0.1' || !testPorts.has(Number(port))) return deny('connection')
  return connect.apply(this, args)
}

