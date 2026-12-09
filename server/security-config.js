const key = process.env.BANPANI_ADMIN_KEY;
if (!key || key.length < 32 || /\s/.test(key)) {
  throw new Error('BANPANI_ADMIN_KEY must be a randomly generated secret of at least 32 characters without whitespace.');
}

export const ADMIN_KEY = key;
