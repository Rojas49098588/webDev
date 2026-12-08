// Email stand-in. Before, messages are printed in the server's terminal
// window instead of being sent. Now, they are sent to a personal email address.
// Before deploying, replace send() with a real
// email service (for example nodemailer with a Gmail app password); nothing
// else needs to change.

// Note: below is for using Resend (for when we want to actually send to inboxes)
//import { Resend } from 'resend'
// import { config } from './config.js'
// const resend = new Resend(config.resendApiKey)
// const FROM_EMAIL = 'Smart Children <onboarding@resend.dev>'

import nodemailer from 'nodemailer'

const transporter = nodemailer.createTransport({
  host: '127.0.0.1',
  port: 1025,
  secure: false,
})

const FROM_EMAIL = 'Smart Children <noreply@smartchildren.local>'

async function send(to, subject, lines) {
  try {
    return await transporter.sendMail({
      from: FROM_EMAIL,
      to,
      subject,
      text: lines.join('\n'),
    })
  } catch (error) {
    console.error('Email delivery failed:', error)
    throw new Error('Unable to send email.')
  }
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