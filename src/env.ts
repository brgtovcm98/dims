import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  DATA_DIR: {
    description: 'Directory for the SQLite database, media, backups and imports.',
    schema: (value) => (value && value.length > 0 ? value : '/data')
  },
  ADMIN_PASSWORD_HASH: {
    description: 'Precomputed argon2id PHC hash for the single web user (E 4절).',
    schema: (value) => value ?? ''
  }
});
