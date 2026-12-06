"""E-mail via SMTP: Gmail (App Password), Brevo, Resend (SMTP) ou servidor próprio."""
from __future__ import annotations

import smtplib
import ssl
from email.message import EmailMessage


class EmailSMTP:
    nome = "email"

    def __init__(self, host: str, port: int, user: str, password: str, remetente: str,
                 destinatarios: list[str], seguranca: str = "starttls"):
        self.host, self.port, self.user, self.password = host, port, user, password
        self.remetente, self.destinatarios, self.seguranca = remetente, destinatarios, seguranca

    def enviar(self, msg) -> None:
        m = EmailMessage()
        m["Subject"] = msg.assunto
        m["From"] = self.remetente
        m["To"] = ", ".join(self.destinatarios)
        m.set_content(msg.texto)
        m.add_alternative(msg.html, subtype="html")
        ctx = ssl.create_default_context()
        if self.seguranca == "ssl":
            servidor = smtplib.SMTP_SSL(self.host, self.port, context=ctx, timeout=30)
        else:
            servidor = smtplib.SMTP(self.host, self.port, timeout=30)
        with servidor as smtp:
            if self.seguranca == "starttls":
                smtp.starttls(context=ctx)
            if self.user:
                smtp.login(self.user, self.password)
            smtp.send_message(m)
