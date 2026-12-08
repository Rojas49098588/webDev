// Email stand-in. Before, messages are printed in the server's terminal
// window instead of being sent. Now, they are sent to a personal email address.
// Before deploying, replace send() with a real
// email service (for example nodemailer with a Gmail app password); nothing
// else needs to change.

import { Resend } from 'resend'
import { config } from './config.js'

const resend = new Resend(config.resendApiKey)
const FROM_EMAIL = 'Smart Children <onboarding@resend.dev>'

async function send(to, subject, lines) {
  const { data, error } = await resend.emails.send({
    from: FROM_EMAIL,
    to: [to],
    subject,
    text: lines.join('\n'),
  })

  if (error) {
    console.error('Email delivery failed:', error)
    throw new Error('Unable to send email.')
  }

  return data
}

export function sendSecurityCode(email, code) {
  return send(email, 'Your Smart Children sign-in code', [
    `Your security code is ${code}.`,
    'It expires in 5 minutes. If you did not try to sign in, you can ignore this email.',
  ])
}

export function sendNewAccount(email, username, temporaryPassword) {
  return send(email, 'Your Smart Children account', [
    'Your account request was approved.',
    `Username: ${username}`,
    `Temporary password: ${temporaryPassword}`,
    'You will be asked to choose a new password the first time you sign in.',
  ])
}
