import nodemailer from 'nodemailer';

let transporter = null;

function getEmailTransporter() {
  if (transporter) return transporter;

  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (host && user && pass) {
    transporter = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user, pass },
    });
  }
  return transporter;
}

/**
 * Send email notification with optional PDF attachment
 */
export async function sendEmailNotification({ to, subject, html, text, attachments = [] }) {
  if (!to) return { success: false, message: 'Recipient email missing' };

  const mailer = getEmailTransporter();
  if (!mailer) {
    console.log(`[Notification MOCK EMAIL] To: ${to} | Subject: ${subject}`);
    return { success: true, mocked: true };
  }

  try {
    const info = await mailer.sendMail({
      from: `"Vishwakarma Engineer Workshop" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`,
      to,
      subject,
      text,
      html,
      attachments,
    });
    console.log(`[Email Sent] MessageId: ${info.messageId} to ${to}`);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(`[Email Failed] To: ${to} - Error:`, error.message);
    // Notification failure must not break order/invoice creation
    return { success: false, error: error.message };
  }
}

/**
 * WhatsApp Business Cloud API notification
 */
export async function sendWhatsAppNotification({ phone, templateName, components = [], directMessage = '' }) {
  if (!phone) return { success: false, message: 'Phone number missing' };

  const cleanPhone = String(phone).replace(/\D/g, '');
  const recipient = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;

  const token = process.env.WHATSAPP_CLOUD_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;

  if (token && phoneId) {
    try {
      const payload = templateName
        ? {
            messaging_product: 'whatsapp',
            to: recipient,
            type: 'template',
            template: {
              name: templateName,
              language: { code: 'en' },
              components,
            },
          }
        : {
            messaging_product: 'whatsapp',
            to: recipient,
            type: 'text',
            text: { body: directMessage },
          };

      const response = await fetch(`https://graph.facebook.com/v19.0/${phoneId}/messages`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const resData = await response.json();
      if (!response.ok) {
        console.error('[WhatsApp Cloud API Error]:', resData);
        return { success: false, error: resData };
      }
      return { success: true, data: resData };
    } catch (err) {
      console.error('[WhatsApp Cloud API Network Error]:', err.message);
      return { success: false, error: err.message };
    }
  }

  // Fallback log / WhatsApp Web link generator
  console.log(`[Notification MOCK WHATSAPP] To: +${recipient} | Message: ${directMessage || templateName}`);
  return {
    success: true,
    mocked: true,
    shareUrl: `https://wa.me/${recipient}?text=${encodeURIComponent(directMessage)}`,
  };
}

/**
 * Notify customer and admin upon invoice creation
 */
export async function notifyInvoiceGenerated(invoice) {
  try {
    const custEmail = invoice.customerDetails?.email;
    const custPhone = invoice.customerDetails?.phone;
    const invNumber = invoice.invoiceNumber;
    const total = Number(invoice.priceSummary?.grandTotal || 0).toLocaleString('en-IN');
    const orderId = String(invoice.order).slice(-6).toUpperCase();

    // 1. Email to Customer
    if (custEmail) {
      const emailHtml = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
          <h2 style="color: #0c2142;">Vishwakarma Engineer Workshop</h2>
          <p style="color: #b45309; font-weight: bold;">Tax Invoice #${invNumber}</p>
          <p>Dear ${invoice.customerDetails?.name || 'Customer'},</p>
          <p>Thank you for your order with Vishwakarma Engineer Workshop! Your official invoice has been generated for Order <b>#${orderId}</b>.</p>
          <div style="background: #f8fafc; padding: 15px; border-radius: 6px; margin: 15px 0;">
            <p style="margin: 4px 0;"><b>Invoice No:</b> ${invNumber}</p>
            <p style="margin: 4px 0;"><b>Invoice Date:</b> ${new Date(invoice.invoiceDate).toLocaleDateString('en-IN')}</p>
            <p style="margin: 4px 0;"><b>Total Amount:</b> ₹${total}</p>
            <p style="margin: 4px 0;"><b>Payment Status:</b> ${invoice.paymentDetails?.paymentStatus?.toUpperCase()}</p>
          </div>
          <p>You can view and download your complete PDF invoice anytime under <b>My Orders</b> on our website.</p>
          <p style="color: #64748b; font-size: 12px; margin-top: 25px;">Vishwakarma Engineer Workshop, Ganj Basoda, MP | Phone: +91 98260 12345</p>
        </div>
      `;

      await sendEmailNotification({
        to: custEmail,
        subject: `Invoice ${invNumber} for Order #${orderId} - Vishwakarma Engineer Workshop`,
        html: emailHtml,
      });
    }

    // 2. WhatsApp Notification
    if (custPhone) {
      const waMsg = `Hello ${invoice.customerDetails?.name || 'Customer'},\nYour invoice *#${invNumber}* for Order *#${orderId}* (Total: ₹${total}) has been generated at *Vishwakarma Engineer Workshop*.\nYou can view/download your PDF invoice in your account under My Orders.\nThank you!`;
      await sendWhatsAppNotification({
        phone: custPhone,
        directMessage: waMsg,
      });
    }

    // 3. Admin Notification
    const adminEmail = process.env.ADMIN_NOTIFICATION_EMAIL || process.env.SMTP_USER;
    if (adminEmail) {
      await sendEmailNotification({
        to: adminEmail,
        subject: `[New Invoice] ${invNumber} generated for Order #${orderId}`,
        html: `<p>A new invoice <b>${invNumber}</b> of amount <b>₹${total}</b> was generated for customer <b>${invoice.customerDetails?.name}</b> (${custPhone}).</p>`,
      });
    }
  } catch (err) {
    console.error('Invoice notification handler error:', err);
  }
}
