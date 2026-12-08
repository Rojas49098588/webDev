// Email stand-in. For now, messages are printed in the server's terminal
// window instead of being sent. Before deploying, replace send() with a real
// email service (for example nodemailer with a Gmail app password); nothing
// else needs to change.

function send(to, subject, lines) {
  const bar = '-'.repeat(60)
  console.log(`\n${bar}\nEMAIL to ${to}\nSubject: ${subject}\n\n${lines.join('\n')}\n${bar}\n`)
}

export function sendSecurityCode(email, code) {
  send(email, 'Your Smart Children sign-in code', [
    `Your security code is ${code}.`,
    'It expires in 5 minutes. If you did not try to sign in, you can ignore this email.',
  ])
}

export function sendNewAccount(email, username, temporaryPassword) {
  send(email, 'Your Smart Children account', [
    'Your account request was approved.',
    `Username: ${username}`,
    `Temporary password: ${temporaryPassword}`,
    'You will be asked to choose a new password the first time you sign in.',
  ])
}
