import { resend, EMAIL_FROM } from '../config/resend';
import logger from '../middleware/logger';
import { SANS, INK, MUTED, LINE, REPLY_TO } from './emailTheme';

// store copy of every paid order, sent to byzayelle@gmail.com
const STORE_EMAIL = REPLY_TO;

interface NewOrderItem {
  name: string;
  size: string;
  quantity: number;
  price: number;
  measurements: Record<string, number> | null;
}

interface NewOrderDetails {
  orderCode: string;
  placedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  addressLines: string[];
  items: NewOrderItem[];
  subtotal: number;
  shipping: number;
  total: number;
  currency: string;
}

function formatAmount(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency || 'USD',
  }).format(amount);
}

function formatMeasurements(m: Record<string, number> | null): string {
  if (!m) return '';
  return Object.entries(m)
    .map(([k, v]) => `${k[0].toUpperCase()}${k.slice(1)} ${v}"`)
    .join(' · ');
}

function buildHtml(o: NewOrderDetails): string {
  const td = `padding:8px 0; border-bottom:1px solid ${LINE}; font-family:${SANS}; font-size:13px; color:${INK}; vertical-align:top;`;
  const rows = o.items
    .map((item) => {
      const m = formatMeasurements(item.measurements);
      return `
        <tr>
          <td style="${td}">${item.name}<br><span style="color:${MUTED}; font-size:12px;">Size ${item.size} · Qty ${item.quantity}${m ? `<br>${m}` : ''}</span></td>
          <td style="${td} text-align:right;">${formatAmount(item.price, o.currency)}</td>
        </tr>`;
    })
    .join('');

  const line = (label: string, value: string) =>
    `<tr><td style="padding:3px 0; font-family:${SANS}; font-size:13px; color:${MUTED}; width:110px;">${label}</td><td style="padding:3px 0; font-family:${SANS}; font-size:13px; color:${INK};">${value}</td></tr>`;

  return `
<div style="font-family:${SANS}; max-width:560px; padding:16px;">
  <h2 style="font-size:18px; color:${INK}; margin:0 0 4px;">New order ${o.orderCode}</h2>
  <p style="font-size:13px; color:${MUTED}; margin:0 0 20px;">${o.placedAt}</p>

  <table role="presentation" cellpadding="0" cellspacing="0" style="margin-bottom:20px;">
    ${line('Name', o.customerName)}
    ${line('Email', o.customerEmail)}
    ${line('Phone', o.customerPhone)}
    ${line('Ship to', o.addressLines.join('<br>'))}
  </table>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    ${rows}
    <tr><td style="padding:8px 0 2px; font-size:13px; color:${MUTED};">Subtotal</td><td style="padding:8px 0 2px; text-align:right; font-size:13px;">${formatAmount(o.subtotal, o.currency)}</td></tr>
    <tr><td style="padding:2px 0; font-size:13px; color:${MUTED};">Shipping</td><td style="padding:2px 0; text-align:right; font-size:13px;">${formatAmount(o.shipping, o.currency)}</td></tr>
    <tr><td style="padding:6px 0; font-size:14px; font-weight:bold;">Total</td><td style="padding:6px 0; text-align:right; font-size:14px; font-weight:bold;">${formatAmount(o.total, o.currency)}</td></tr>
  </table>
</div>`;
}

function buildText(o: NewOrderDetails): string {
  const items = o.items
    .map((item) => {
      const m = formatMeasurements(item.measurements);
      return `${item.name} (Size ${item.size}) x${item.quantity}: ${formatAmount(item.price, o.currency)}${m ? `\n  ${m}` : ''}`;
    })
    .join('\n');

  return (
    `New order ${o.orderCode}\n${o.placedAt}\n\n` +
    `Name: ${o.customerName}\nEmail: ${o.customerEmail}\nPhone: ${o.customerPhone}\n` +
    `Ship to:\n${o.addressLines.join('\n')}\n\n${items}\n\n` +
    `Subtotal: ${formatAmount(o.subtotal, o.currency)}\n` +
    `Shipping: ${formatAmount(o.shipping, o.currency)}\n` +
    `Total: ${formatAmount(o.total, o.currency)}`
  );
}

// never throws, so an email failure can't fail the order
export const sendNewOrderEmail = async (order: NewOrderDetails) => {
  try {
    const { error } = await resend.emails.send({
      from: EMAIL_FROM,
      to: STORE_EMAIL,
      replyTo: order.customerEmail,
      subject: `New order ${order.orderCode} – ${formatAmount(order.total, order.currency)}`,
      text: buildText(order),
      html: buildHtml(order),
    });
    if (error) logger.error({ error }, 'Resend rejected new order email');
  } catch (err) {
    logger.error({ err }, 'Failed to send new order email');
  }
};
