// The short marks of the Telegram wallet bot's messages (no crypto: the pages use them too).
/** The wallet mark of the bot's messages: ·ABCD (the first 4 characters of the wallet id after `wal_`, upper case). */
export const walletTag = (walletId: string | undefined): string => (walletId ? `·${walletId.replace(/^wal_/, '').slice(0, 4).toUpperCase()}` : '');
/** The short request id of the bot's messages: #AbC12x (the first 6 characters of the envelope id after `env_`). */
export const shortEnvId = (envelopeId: string | undefined): string | undefined => (envelopeId && /^env_/.test(envelopeId) ? `#${envelopeId.slice(4, 10)}` : undefined);
