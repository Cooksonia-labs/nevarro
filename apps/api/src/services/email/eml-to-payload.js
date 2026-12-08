import { randomUUID } from 'node:crypto';
import { simpleParser } from 'mailparser';

/**
 * @param {import('mailparser').AddressObject | import('mailparser').AddressObject[] | undefined} addr
 * @returns {{ Email: string, Name: string }[]}
 */
function toFullAddresses(addr) {
  const objects = Array.isArray(addr) ? addr : addr ? [addr] : [];
  return objects.flatMap((obj) =>
    obj.value.map((entry) => ({ Email: entry.address ?? '', Name: entry.name ?? '' })),
  );
}

/**
 * Convert a raw .eml file into the JSON shape Postmark's inbound webhook
 * would deliver for the same message, so the local pipeline exercises the
 * exact production code path. Only the fields the pipeline reads are
 * populated.
 *
 * @param {string | Buffer} rawEml
 * @returns {Promise<Record<string, unknown>>}
 */
export async function emlToPostmarkPayload(rawEml) {
  const parsed = await simpleParser(rawEml);

  const fromFull = toFullAddresses(parsed.from)[0] ?? { Email: '', Name: '' };
  const toFull = toFullAddresses(parsed.to);
  const ccFull = toFullAddresses(parsed.cc);

  // headerLines preserves the original raw header lines (mailparser's
  // `headers` map post-processes some values, e.g. List-Unsubscribe).
  const headers = parsed.headerLines.map(({ line }) => {
    const colon = line.indexOf(':');
    return colon === -1
      ? { Name: line.trim(), Value: '' }
      : { Name: line.slice(0, colon).trim(), Value: line.slice(colon + 1).trim() };
  });

  return {
    MessageID: parsed.messageId ?? `dev-${randomUUID()}`,
    MessageStream: 'inbound',
    From: fromFull.Email,
    FromName: fromFull.Name,
    FromFull: fromFull,
    To: toFull.map((entry) => entry.Email).join(', '),
    ToFull: toFull,
    CcFull: ccFull,
    ReplyTo: toFullAddresses(parsed.replyTo)[0]?.Email ?? '',
    Subject: parsed.subject ?? '',
    Date: parsed.date ? parsed.date.toUTCString() : new Date().toUTCString(),
    TextBody: parsed.text ?? '',
    HtmlBody: typeof parsed.html === 'string' ? parsed.html : '',
    Headers: headers,
    Attachments: (parsed.attachments ?? []).map((attachment) => ({
      Name: attachment.filename ?? 'attachment',
      ContentType: attachment.contentType,
      ContentLength: attachment.size,
    })),
  };
}
