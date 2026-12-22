// Print a sign-in link on the server, for when email is not working yet.
//   bun scripts/login-link.ts you@example.com
import { createLoginLink } from "../src/modules/identity"

const link = await createLoginLink(process.argv[2] ?? "")
console.log(link ?? "That address is not allowed to sign in (check OWNER_EMAIL).")
process.exit(link ? 0 : 1)
