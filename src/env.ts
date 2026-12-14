import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  DATA_DIR: {
    description: 'Directory for the SQLite database, media, backups and imports.',
    schema: (value) => (value && value.length > 0 ? value : '/data')
  }
});
