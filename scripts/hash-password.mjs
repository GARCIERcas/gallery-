import { hashPassword } from '../server/security.mjs'

if (process.stdin.isTTY) {
  console.error('Pipe the password from a hidden prompt into stdin. See the deployment guide.')
  process.exitCode = 1
} else {
  let password = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) {
    password += chunk
    if (password.length > 258) break
  }
  try {
    console.log(await hashPassword(password.replace(/\r?\n$/, '')))
  } catch {
    console.error('Cannot generate password hash. Use 16–256 characters.')
    process.exitCode = 1
  }
}
