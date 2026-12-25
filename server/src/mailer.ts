import nodemailer, { type Transporter } from 'nodemailer'

export interface Mail {
  to: string
  subject: string
  text: string
}

export interface Mailer {
  send: (mail: Mail) => Promise<void>
}

/** Test: simpan email di memori. */
export class MemoryMailer implements Mailer {
  readonly sent: Mail[] = []
  async send(mail: Mail): Promise<void> {
    this.sent.push(mail)
  }
}

/** Pengembangan tanpa SMTP: tulis ke log (isi berisi link verifikasi — jangan dipakai di produksi). */
export class LogMailer implements Mailer {
  constructor(private readonly log: (msg: string) => void) {}
  async send(mail: Mail): Promise<void> {
    this.log(`[mail] to=${mail.to} subject=${mail.subject}\n${mail.text}`)
  }
}

export class SmtpMailer implements Mailer {
  private readonly transport: Transporter
  constructor(
    url: string,
    private readonly from: string
  ) {
    this.transport = nodemailer.createTransport(url)
  }
  async send(mail: Mail): Promise<void> {
    await this.transport.sendMail({ from: this.from, ...mail })
  }
}
