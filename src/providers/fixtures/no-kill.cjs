// Loaded into a launcher with NODE_OPTIONS: plays a computer that does not end a program when it is told
// to. FAKE_KILL=missing plays a Windows without taskkill; otherwise there is one, and it fails.
'use strict'
const processes = require('child_process')
const { spawn } = processes
const { kill } = process
const taskkill = process.env.FAKE_KILL === 'missing' ? 'no-such-program' : process.execPath
processes.spawn = (program, ...rest) => spawn(/taskkill/.test(program) ? taskkill : program, ...rest)
process.kill = (pid, signal) => {
  if (signal === 'SIGKILL') throw Object.assign(new Error('not permitted'), { code: 'EPERM' })
  return kill.call(process, pid, signal)
}
