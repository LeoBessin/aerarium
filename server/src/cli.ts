import 'dotenv/config'
import path from 'path'
import readline from 'readline'
import { hashPassword, passwordProblem } from './passwords.js'
import { resolveDataDir } from './paths.js'
import { SessionStore } from './sessions.js'
import { UserRegistry } from './users.js'

/**
 * Recovery from the command line, for when nobody can sign in as an admin
 * (forgotten password, lost phone and recovery codes). Works on the data folder
 * directly; the running server notices the change on its next request.
 *
 *   npm run users -- list
 *   npm run users -- reset-password <username>   (new password read from stdin)
 *   npm run users -- reset-totp <username>
 *   npm run users -- enable <username>
 *
 * In Docker, run it as the node user so the files keep their owner:
 *   docker compose exec -u node aerarium node dist-server/server/src/cli.js list
 */

const USAGE = `Usage:
  list                         list users
  reset-password <username>    set a new password (read from stdin); signs them out everywhere
  reset-totp <username>        remove their authenticator; they set up a new one at next sign-in
  enable <username>            enable a disabled user`

async function readPassword(): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: false })
  if (process.stdin.isTTY) process.stderr.write('New password (shown as you type; or pipe it in): ')
  for await (const line of rl) {
    rl.close()
    return line
  }
  return ''
}

async function main(): Promise<number> {
  const [command, username] = process.argv.slice(2)
  const dataDir = resolveDataDir()
  const registry = new UserRegistry(path.join(dataDir, 'users.json'))
  const sessions = new SessionStore(path.join(dataDir, 'sessions.json'))

  if (command === 'list') {
    if (!registry.exists()) {
      console.log(`No users yet in ${dataDir}: start the server once with AERARIUM_PASSWORD set.`)
      return 0
    }
    for (const u of registry.list()) {
      console.log(`${u.username.padEnd(32)} ${u.role.padEnd(7)} ${u.disabled ? 'disabled' : 'enabled '} ${u.totp ? '2FA on' : '2FA not set up'}`)
    }
    return 0
  }

  if (!['reset-password', 'reset-totp', 'enable'].includes(command) || !username) {
    console.error(USAGE)
    return 2
  }
  const user = registry.findByUsername(username)
  if (!user) {
    console.error(`No user "${username}" in ${dataDir}.`)
    return 1
  }

  if (command === 'reset-password') {
    const password = await readPassword()
    const problem = passwordProblem(password)
    if (problem) {
      console.error(problem)
      return 1
    }
    const passwordHash = await hashPassword(password)
    registry.update(user.id, u => { u.passwordHash = passwordHash; u.mustChangePassword = false; u.sessionVersion++ })
    sessions.revokeUser(user.id)
    console.log(`Password changed for ${user.username}; their sessions were ended.`)
  } else if (command === 'reset-totp') {
    registry.update(user.id, u => { u.totp = null; u.sessionVersion++ })
    sessions.revokeUser(user.id)
    console.log(`Two-factor authentication removed for ${user.username}; they'll set up a new authenticator at their next sign-in.`)
  } else {
    registry.update(user.id, u => { u.disabled = false })
    console.log(`${user.username} is enabled.`)
  }
  return 0
}

main().then(code => process.exit(code), e => {
  console.error((e as Error).message)
  process.exit(1)
})
