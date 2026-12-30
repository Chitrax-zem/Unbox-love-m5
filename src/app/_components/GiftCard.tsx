import type { Gift } from '@/lib/shop/types';

export const wrapping = { standard: 'Standard packaging', ribbon: 'Ribbon wrap', kraft: 'Kraft paper wrap' } as const;

// Only the card contents belong on the recipient's insert.
export function GiftCard({ gift }: { gift: Pick<Gift, 'recipient' | 'sender' | 'message'> }) {
  return (
    <div dir="auto" style={{ background: 'linear-gradient(145deg, #fff1f4, white)', padding: '1.25rem',
      border: '4px double #d48aa1', borderRadius: 12, textAlign: 'center', color: '#772844',
      font: '1.12rem/1.5 Georgia, serif', overflowWrap: 'anywhere', maxWidth: '30rem', margin: '.75rem auto' }}>
      <div aria-hidden="true">— ♡ —</div>
      <strong>Dear {gift.recipient.trim() || '…'},</strong>
      <p style={{ whiteSpace: 'pre-wrap', margin: '.75rem 0', color: '#4a2330' }}>{gift.message.trim() || 'A little something just for you.'}</p>
      {gift.sender.trim() && <em>From {gift.sender.trim()}</em>}
      <div style={{ marginTop: '.7rem', font: '600 .65rem system-ui', textTransform: 'uppercase', letterSpacing: '.17em' }}>Unbox Love</div>
    </div>
  );
}
